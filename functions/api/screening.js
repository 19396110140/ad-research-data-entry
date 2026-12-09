const createTable = `CREATE TABLE IF NOT EXISTS pet_screening (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  caseNo TEXT NOT NULL,
  examDate TEXT NOT NULL,
  sex TEXT NOT NULL,
  age TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT ''
)`;

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestGet({ env }) {
  if (!env.DB) return reply({ ok: false, error: 'D1 未连接' }, 503);
  try {
    await env.DB.prepare(createTable).run();
    const { results } = await env.DB.prepare(`SELECT id, name, caseNo, examDate, sex, age, reason, version
      FROM pet_screening ORDER BY examDate DESC, id`).all();
    return reply({ ok: true, records: results });
  } catch {
    return reply({ ok: false, error: '读取云端排除名单失败' }, 500);
  }
}

const rosterFields = { id: 900, name: 200, caseNo: 200, examDate: 200, sex: 40, age: 40, reason: 2000 };
const validText = (value, limit) => typeof value === 'string' && value.length <= limit;
const validId = id => validText(id, rosterFields.id) && id.length > 0;

export async function onRequestPost({ env, request }) {
  if (!env.DB) return reply({ ok: false, error: 'D1 未连接' }, 503);
  let body;
  try { body = await request.json(); }
  catch { return reply({ ok: false, error: '请求格式无效' }, 400); }
  const { roster, edits } = body || {};
  if (!Array.isArray(roster) || !Array.isArray(edits) || roster.length + edits.length > 100 ||
      roster.some(row => !row || !validId(row.id) || (row.name === '' && row.caseNo === '') ||
        Object.entries(rosterFields).some(([field, limit]) => !validText(row[field], limit))) ||
      edits.some(row => !row || !validId(row.id) || !validText(row.reason, 2000) ||
        !validText(row.base, 60) || !validText(row.version, 60) || !row.version || row.version === row.base)) {
    return reply({ ok: false, error: '名单或备注格式无效' }, 400);
  }
  try {
    const insert = env.DB.prepare(`INSERT INTO pet_screening (id, name, caseNo, examDate, sex, age, reason)
      VALUES (?, ?, ?, ?, ?, ?, '') ON CONFLICT(id) DO NOTHING`);
    const update = env.DB.prepare(`UPDATE pet_screening SET reason = ?, version = ?
      WHERE id = ? AND (version = ? OR version = ?) RETURNING id`);
    await env.DB.prepare(createTable).run();
    const statements = [
      ...roster.map(row => insert.bind(row.id, row.name, row.caseNo, row.examDate, row.sex, row.age)),
      ...edits.map(row => update.bind(row.reason.trim(), row.version, row.id, row.base, row.version))
    ];
    const results = statements.length ? await env.DB.batch(statements) : [];
    const conflicts = edits.filter((row, index) => !results[roster.length + index].results?.length).map(row => row.id);
    return reply({ ok: true, conflicts });
  } catch {
    return reply({ ok: false, error: '保存排除名单或备注失败，请重试' }, 500);
  }
}
