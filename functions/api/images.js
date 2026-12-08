// Cloudflare Pages Function: /api/images
// D1 holds image metadata and the reference to the private R2 object.
import { imageObjectKey, removeStoredImages, storeImage } from "../image-storage.js";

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

function checkDb(env) {
  if (!env || !env.DB) {
    return jsonResp({ ok: false, error: "未检测到 D1 数据库绑定 DB" }, 500);
  }
  return null;
}

// GET /api/images?case_uid=xxx 或 /api/images?all=1
export async function onRequestGet({ request, env }) {
  const err = checkDb(env);
  if (err) return err;

  try {
    const url = new URL(request.url);
    const fileId = url.searchParams.get("file");
    if (fileId) {
      const row = await env.DB.prepare("SELECT data_url FROM case_images WHERE id = ?").bind(fileId).first();
      const key = imageObjectKey(row?.data_url);
      if (!key) return jsonResp({ ok: false, error: "未找到影像文件" }, 404);
      if (!env.IMAGES) return jsonResp({ ok: false, error: "缺少 R2 影像存储绑定" }, 503);
      const object = await env.IMAGES.get(key);
      if (!object) return jsonResp({ ok: false, error: "未找到影像文件" }, 404);
      const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      object.writeHttpMetadata(headers);
      return new Response(object.body, { headers });
    }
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

    const images = results.map(image => ({
      ...image,
      dataUrl: imageObjectKey(image.dataUrl) ? `/api/images?file=${encodeURIComponent(image.id)}` : image.dataUrl
    }));
    return jsonResp({ ok: true, images });
  } catch (e) {
    return jsonResp({ ok: false, error: "读取影像失败：" + (e.message || String(e)) }, 500);
  }
}

// POST /api/images -> 上传单张压缩后的影像
export async function onRequestPost({ request, env }) {
  const err = checkDb(env);
  if (err) return err;
  if (!env.IMAGES) return jsonResp({ ok: false, error: "缺少 R2 影像存储绑定" }, 503);

  try {
    const { id, case_uid, category, date, note, dataUrl } = await request.json();
    if (typeof id !== "string" || !id || typeof case_uid !== "string" || !case_uid || typeof dataUrl !== "string") {
      return jsonResp({ ok: false, error: "缺少必要的影像参数" }, 400);
    }

    if (dataUrl.length > 900 * 1024) {
      return jsonResp({ ok: false, error: "单张图片压缩后仍过大，请裁剪后重试" }, 413);
    }

    const reference = await storeImage(env.IMAGES, dataUrl);
    if (!reference) return jsonResp({ ok: false, error: "影像必须是 JPEG、PNG 或 WebP" }, 400);

    let result;
    try {
      result = await env.DB.prepare(`
        INSERT OR IGNORE INTO case_images (id, case_uid, category, img_date, note, data_url)
        SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM cases WHERE uid = ?)
      `).bind(id, case_uid, category || "MRI 影像/报告", date || "", note || "", reference, case_uid).run();
    } catch (error) {
      // A failed D1 response may be ambiguous. Check the reference before deleting the object.
      const row = await env.DB.prepare("SELECT data_url FROM case_images WHERE id = ?").bind(id).first();
      if (row?.data_url !== reference) await removeStoredImages(env.IMAGES, [{ data_url: reference }]);
      throw error;
    }
    if (!result.meta.changes) {
      await removeStoredImages(env.IMAGES, [{ data_url: reference }]);
      const existing = await env.DB.prepare("SELECT case_uid FROM case_images WHERE id = ?").bind(id).first();
      if (existing?.case_uid !== case_uid) return jsonResp({ ok: false, error: "病例不存在或影像编号冲突" }, 409);
    }
    return jsonResp({ ok: true, id });
  } catch (e) {
    return jsonResp({ ok: false, error: "上传影像失败：" + (e.message || String(e)) }, 500);
  }
}

// PATCH /api/images -> 仅更新影像的分类、日期或备注（不重传图片本体）
export async function onRequestPatch({ request, env }) {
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
  const err = checkDb(env);
  if (err) return err;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return jsonResp({ ok: false, error: "缺少影像 id" }, 400);

    const { results } = await env.DB.prepare("DELETE FROM case_images WHERE id = ? RETURNING data_url").bind(id).all();
    await removeStoredImages(env.IMAGES, results);
    return jsonResp({ ok: true });
  } catch (e) {
    return jsonResp({ ok: false, error: "删除影像失败：" + (e.message || String(e)) }, 500);
  }
}
