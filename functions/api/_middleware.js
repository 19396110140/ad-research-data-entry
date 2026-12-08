const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keySets = new Map();

function decodeBase64Url(value) {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
}

async function getKeys(issuer) {
  let cached = keySets.get(issuer);
  if (!cached || cached.expires <= Date.now()) {
    cached = { expires: Date.now() + 300_000 };
    cached.keys = (async () => {
      const response = await fetch(`${issuer}/cdn-cgi/access/certs`);
      if (!response.ok) throw new Error("Cloudflare Access signing keys unavailable");
      return (await response.json()).keys;
    })();
    keySets.set(issuer, cached);
    cached.keys.catch(() => {
      if (keySets.get(issuer) === cached) keySets.delete(issuer);
    });
  }
  return cached.keys;
}

async function verifyAccess(token, issuer, audience) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !/^[\w-]+$/.test(part))) return false;

  const [encodedHeader, encodedClaims, signature] = parts;
  const header = JSON.parse(decoder.decode(decodeBase64Url(encodedHeader)));
  const claims = JSON.parse(decoder.decode(decodeBase64Url(encodedClaims)));
  const now = Date.now() / 1000;
  if (header.alg !== "RS256" || typeof header.kid !== "string" ||
      claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(audience) ||
      !Number.isFinite(claims.exp) || claims.exp <= now ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
      typeof claims.email !== "string" || !claims.email) return false;

  const jwk = (await getKeys(issuer)).find(key => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) return false;
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
  return crypto.subtle.verify(
    algorithm, key, decodeBase64Url(signature), encoder.encode(`${encodedHeader}.${encodedClaims}`)
  );
}

function error(status, message) {
  return Response.json({ ok: false, error: message }, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

export async function onRequest({ request, env, next }) {
  if (env.REQUIRE_AUTH === "false" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname)) return next();

  const issuer = env.ACCESS_ISSUER;
  const audience = env.ACCESS_AUD;
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer ?? "") || !audience) {
    return error(503, "Cloudflare Access 认证尚未配置完成");
  }
  const origin = request.headers.get("Origin");
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && origin && origin !== new URL(request.url).origin) {
    return error(403, "不允许跨站修改病例或影像");
  }

  const cookie = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get("Cookie") || "");
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || cookie?.[1];
  try {
    if (token && await verifyAccess(token, issuer, audience)) return next();
  } catch (err) {
    console.warn("Cloudflare Access token validation failed", err.name);
  }
  return error(401, "需要通过 Cloudflare Access 登录");
}
