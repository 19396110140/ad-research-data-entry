// Cloudflare Pages Function: /api/images
// 负责病例影像附件的云端查询、上传（压缩后存 D1）、备注修改、删除

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function checkAccess(request, env) {
  if (String(env?.REQUIRE_AUTH || "").toLowerCase() !== "true") return null;
  const email = request.headers.get("Cf-Access-Authenticated-User-Email");
  return email ? null : jsonResp({ ok: false, error: "需要通过 Cloudflare Access 登录" }, 401);
}

function checkDb(env) {
  if (!env || !env.DB) {
    return jsonResp({ ok: false, error: "未检测到 D1 数据库绑定 DB" }, 500);
  }
  return null;
}

// GET /api/images?case_uid=xxx 或 /api/images?all=1
export async function onRequestGet({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const url = new URL(request.url);
    const caseUid = url.searchParams.get("case_uid");
    const fetchAll = url.searchParams.get("all") === "1";

    let results = [];
    if (fetchAll) {
      const res = await env.DB.prepare(
        "SELECT id, case_uid, category, img_date AS date, note, data_url AS dataUrl FROM case_images ORDER BY created_at DESC"
      ).all();
      results = res.results || [];
    } else if (caseUid) {
      const res = await env.DB.prepare(
        "SELECT id, case_uid, category, img_date AS date, note, data_url AS dataUrl FROM case_images WHERE case_uid = ? ORDER BY created_at DESC"
      ).bind(caseUid).all();
      results = res.results || [];
    } else {
      return jsonResp({ ok: false, error: "缺少 case_uid 参数" }, 400);
    }

    return jsonResp({ ok: true, images: results });
  } catch (e) {
    return jsonResp({ ok: false, error: "读取影像失败：" + (e.message || String(e)) }, 500);
  }
}

// POST /api/images -> 上传单张压缩后的影像
export async function onRequestPost({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const { id, case_uid, category, date, note, dataUrl } = await request.json();
    if (!id || !case_uid || !dataUrl) {
      return jsonResp({ ok: false, error: "缺少必要的影像参数" }, 400);
    }

    // D1 单行上限约 1MB，安全阈值设为 900KB
    if (dataUrl.length > 900 * 1024) {
      return jsonResp({ ok: false, error: "单张图片压缩后仍过大，请裁剪后重试" }, 413);
    }

    await env.DB.prepare(`
      INSERT INTO case_images (id, case_uid, category, img_date, note, data_url)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        img_date = excluded.img_date,
        note = excluded.note,
        data_url = excluded.data_url
    `).bind(
      id,
      case_uid,
      category || "MRI 影像/报告",
      date || "",
      note || "",
      dataUrl
    ).run();

    return jsonResp({ ok: true, id });
  } catch (e) {
    return jsonResp({ ok: false, error: "上传影像失败：" + (e.message || String(e)) }, 500);
  }
}

// PATCH /api/images -> 仅更新影像的分类、日期或备注（不重传图片本体）
export async function onRequestPatch({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const { id, category, date, note } = await request.json();
    if (!id) return jsonResp({ ok: false, error: "缺少影像 id" }, 400);

    await env.DB.prepare(
      "UPDATE case_images SET category = ?, img_date = ?, note = ? WHERE id = ?"
    ).bind(category || "MRI 影像/报告", date || "", note || "", id).run();

    return jsonResp({ ok: true });
  } catch (e) {
    return jsonResp({ ok: false, error: "更新影像备注失败：" + (e.message || String(e)) }, 500);
  }
}

// DELETE /api/images?id=xxx -> 删除单张影像
export async function onRequestDelete({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return jsonResp({ ok: false, error: "缺少影像 id" }, 400);

    await env.DB.prepare("DELETE FROM case_images WHERE id = ?").bind(id).run();
    return jsonResp({ ok: true });
  } catch (e) {
    return jsonResp({ ok: false, error: "删除影像失败：" + (e.message || String(e)) }, 500);
  }
}
