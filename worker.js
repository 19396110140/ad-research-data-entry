export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/health') return await health(env);
      if (url.pathname.startsWith('/media/')) return await media(env, decodeURIComponent(url.pathname.slice(7)));
      if (url.pathname === '/api/cases' && request.method === 'GET') return await listCases(env);
      if (url.pathname === '/api/cases' && request.method === 'POST') return await saveCase(request, env);
      if (url.pathname.startsWith('/api/cases/') && request.method === 'PUT') return await saveCase(request, env, decodeURIComponent(url.pathname.slice(11)));
      if (url.pathname.startsWith('/api/cases/') && request.method === 'DELETE') return await deleteCase(env, decodeURIComponent(url.pathname.slice(11)));
      if (url.pathname === '/api/upload' && request.method === 'POST') return await upload(request, env);
      if (url.pathname.startsWith('/api/images/') && request.method === 'DELETE') return await deleteImage(env, decodeURIComponent(url.pathname.slice(11)));
      if (url.pathname === '/api/export.csv' && request.method === 'GET') return await exportCsv(env);
      if (url.pathname.startsWith('/api/')) return json({ error: '接口不存在' }, 404);
      const asset = env.ASSETS ? await env.ASSETS.fetch(request) : null;
      return asset || new Response('Missing ASSETS binding', { status: 500 });
    } catch (error) { return json({ error: error?.message || '服务器错误' }, 500); }
  }
};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json;charset=utf-8','cache-control':'no-store'}});
const requireDb=env=>{if(!env.DB)throw new Error('服务器尚未绑定 D1 数据库，请先完成 wrangler.toml 配置');return env.DB};
async function health(env){try{const db=requireDb(env);await db.prepare('SELECT 1 AS ok').first();const row=await db.prepare('SELECT COUNT(*) AS count FROM cases').first();return json({ok:true,database:true,caseCount:Number(row?.count||0),mode:'public-no-password'})}catch(e){return json({ok:false,database:false,error:e.message},503)}}
const safeJson=v=>{try{return JSON.parse(v||'{}')}catch{return {}}};
async function listCases(env) {
  const db = requireDb(env);
  const [cases, images] = await db.batch([
    db.prepare('SELECT * FROM cases ORDER BY updated_at DESC'),
    db.prepare('SELECT id,case_id,object_key,file_name,content_type,size,created_at FROM images ORDER BY created_at DESC'),
  ]);
  const grouped = new Map(cases.results.map(row => [row.id, []]));
  for (const image of images.results) {
    grouped.get(image.case_id)?.push({ ...image, url: `/media/${encodeURIComponent(image.object_key)}` });
  }
  return json(cases.results.map(row => ({
    ...safeJson(row.data_json), id: row.id, createdAt: row.created_at, updatedAt: row.updated_at, images: grouped.get(row.id),
  })));
}

async function saveCase(request, env, requestedId) {
  const db = requireDb(env);
  const data = await request.json();
  const id = requestedId ?? (String(data.id || '').trim() || crypto.randomUUID());
  const name = String(data.name || '').trim();
  if (!name) return json({ error: '请填写姓名' }, 400);
  const now = new Date().toISOString();
  const values = JSON.stringify({ ...data, id, name });
  if (requestedId !== undefined) {
    const version = request.headers.get('if-match');
    const result = await db.prepare(`UPDATE cases SET data_json=json_patch(CASE WHEN json_valid(data_json) THEN data_json ELSE '{}' END, ?),updated_at=?,updated_by=?
      WHERE id=? AND (? IS NULL OR updated_at=?)`).bind(values, now, 'website', id, version, version).run();
    if (!result.meta.changes) {
      if (await db.prepare('SELECT id FROM cases WHERE id=?').bind(id).first()) {
        return json({ error: '这份病例已在另一设备更新。请先复制本次填写内容，再刷新病例核对。' }, 409);
      }
      return json({ error: '此病例已不存在，请返回列表刷新。' }, 404);
    }
  } else {
    const result = await db.prepare('INSERT INTO cases(id,data_json,created_at,updated_at,updated_by) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id, values, now, now, 'website').run();
    if (!result.meta.changes) return json({ error: '这个研究编号已存在，请使用另一个编号。' }, 409);
  }
  return json({ ok: true, id, updatedAt: now });
}

async function deleteCase(env, id) {
  const db = requireDb(env);
  await db.batch([
    db.prepare('DELETE FROM images WHERE case_id=?').bind(id),
    db.prepare('DELETE FROM cases WHERE id=?').bind(id),
  ]);
  return json({ ok: true });
}

async function upload(req,env){const db=requireDb(env);const form=await req.formData();const file=form.get('file');const caseId=String(form.get('caseId')||'');if(!(file instanceof File)||!caseId)return json({error:'缺少病例编号或图片文件'},400);if(!['image/jpeg','image/png','image/gif','image/webp'].includes(file.type))return json({error:'只允许上传图片文件'},400);if(!await db.prepare('SELECT id FROM cases WHERE id=?').bind(caseId).first())return json({error:'病例尚未保存'},400);if(file.size>1350000)return json({error:'图片压缩后仍超过 1.35MB，请换一张或降低清晰度'},413);const imageId=crypto.randomUUID();const filename=file.name.replace(/[^\w.\-\u4e00-\u9fff]/g,'_').slice(-120);const key=`${caseId}/${imageId}-${filename}`;const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));const now=new Date().toISOString();await db.prepare('INSERT INTO images(id,case_id,object_key,file_name,content_type,size,data_base64,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?)').bind(imageId,caseId,key,file.name,file.type,file.size,btoa(binary),now,'website').run();return json({ok:true,image:{id:imageId,case_id:caseId,object_key:key,file_name:file.name,content_type:file.type,size:file.size,created_at:now,url:`/media/${encodeURIComponent(key)}`}})}
async function deleteImage(env,id){const db=requireDb(env);await db.prepare('DELETE FROM images WHERE id=?').bind(id).run();return json({ok:true})}
async function media(env,key){const db=requireDb(env);const row=await db.prepare('SELECT data_base64,content_type FROM images WHERE object_key=?').bind(key).first();if(!row?.data_base64)return new Response('Not found',{status:404});const raw=atob(row.data_base64);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return new Response(bytes,{headers:{'content-type':row.content_type||'application/octet-stream','cache-control':'private,no-store','x-content-type-options':'nosniff','content-security-policy':"sandbox; default-src 'none'"}})}
async function exportCsv(env){const rows=JSON.parse(await (await listCases(env)).text());const keys=[...new Set(rows.flatMap(r=>Object.keys(r).filter(k=>k!=='images')))];const esc=v=>{const text=String(v??'');const cell=typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(text)?"'"+text:text;return `"${cell.replace(/"/g,'""')}"`};const lines=[keys.map(esc).join(','),...rows.map(r=>keys.map(k=>esc(r[k])).join(','))];return new Response('\ufeff'+lines.join('\n'),{headers:{'content-type':'text/csv;charset=utf-8','content-disposition':`attachment; filename="AD-cases.csv"; filename*=UTF-8''${encodeURIComponent('AD病例数据.csv')}`,'cache-control':'no-store'}})}
