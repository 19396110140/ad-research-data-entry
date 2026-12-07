// Cloudflare Pages Function: /api/cases
// 负责病例数据的云端读取、保存（支持单条与批量）、删除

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
    return jsonResp(
      { ok: false, error: "未检测到 D1 数据库绑定，请在 Pages Settings -> Bindings 中添加名为 DB 的 D1 绑定并重新部署。" },
      500
    );
  }
  return null;
}

// GET /api/cases -> 获取全部本院与 ADNI 病例（附带每例图片数量，不含图片本体以保证秒开）
export async function onRequestGet({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const { results } = await env.DB.prepare(`
      SELECT c.uid, c.cohort, c.study_id, c.data, c.updated_at,
             (SELECT COUNT(*) FROM case_images i WHERE i.case_uid = c.uid) AS image_count
      FROM cases c
      ORDER BY c.updated_at DESC
    `).all();

    const hospital = [];
    const adni = [];

    for (const row of results || []) {
      let parsed = {};
      try {
        parsed = JSON.parse(row.data);
      } catch (_) {
        parsed = {};
      }
      parsed._uid = row.uid;
      parsed.isDemo = false;
      if (row.cohort === "adni") {
        adni.push(parsed);
      } else {
        parsed._imageCount = Number(row.image_count || 0);
        parsed._imagesLoaded = false;
        parsed.images = [];
        hospital.push(parsed);
      }
    }

    return jsonResp({ ok: true, hospital, adni });
  } catch (e) {
    return jsonResp({ ok: false, error: "读取数据库失败：" + (e.message || String(e)) }, 500);
  }
}

// POST /api/cases -> 新增或更新病例（支持单条 { record, cohort } 或批量 { batch: [...] }）
export async function onRequestPost({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const body = await request.json();
    const items = Array.isArray(body.batch)
      ? body.batch
      : body.record
      ? [{ record: body.record, cohort: body.cohort || "hospital" }]
      : [];

    if (items.length === 0) {
      return jsonResp({ ok: false, error: "缺少要保存的病例数据" }, 400);
    }

    const stmts = [];
    for (const item of items) {
      const rec = item.record;
      const cohort = item.cohort === "adni" ? "adni" : "hospital";
      if (!rec || !rec._uid) continue;

      // 剥离图片本体与临时状态字段，图片单独存在 case_images 表
      const clean = { ...rec };
      delete clean.images;
      delete clean._imagesLoaded;
      delete clean._imageCount;
      clean.isDemo = false;

      const studyId = cohort === "adni" ? String(clean.adni_id || "") : String(clean.study_id || "");
      stmts.push(
        env.DB.prepare(`
          INSERT INTO cases (uid, cohort, study_id, data, updated_at)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(uid) DO UPDATE SET
            cohort = excluded.cohort,
            study_id = excluded.study_id,
            data = excluded.data,
            updated_at = CURRENT_TIMESTAMP
        `).bind(rec._uid, cohort, studyId, JSON.stringify(clean))
      );
    }

    if (stmts.length > 0) {
      // D1 batch 分块提交，每批最多 40 条，防止大批量 Excel 导入超时
      const chunkSize = 40;
      for (let i = 0; i < stmts.length; i += chunkSize) {
        await env.DB.batch(stmts.slice(i, i + chunkSize));
      }
    }

    return jsonResp({ ok: true, saved: stmts.length });
  } catch (e) {
    return jsonResp({ ok: false, error: "保存病例失败：" + (e.message || String(e)) }, 500);
  }
}

// DELETE /api/cases?uid=xxx -> 删除指定病例及其全部关联影像
export async function onRequestDelete({ request, env }) {
  const access = checkAccess(request, env);
  if (access) return access;
  const err = checkDb(env);
  if (err) return err;

  try {
    const url = new URL(request.url);
    const uid = url.searchParams.get("uid");
    if (!uid) return jsonResp({ ok: false, error: "缺少 uid 参数" }, 400);

    await env.DB.batch([
      env.DB.prepare("DELETE FROM case_images WHERE case_uid = ?").bind(uid),
      env.DB.prepare("DELETE FROM cases WHERE uid = ?").bind(uid)
    ]);

    return jsonResp({ ok: true });
  } catch (e) {
    return jsonResp({ ok: false, error: "删除失败：" + (e.message || String(e)) }, 500);
  }
}
