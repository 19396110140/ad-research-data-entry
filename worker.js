export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/" || url.pathname === "/index.html") return new Response(await env.ASSETS?.fetch(request) || "Missing ASSETS binding", {headers:{"content-type":"text/html;charset=utf-8"}});
      if (url.pathname.startsWith('/media/')) return media(request, env, decodeURIComponent(url.pathname.slice(7)));
      if (url.pathname === '/api/login' && request.method === 'POST') return login(request, env);
      const user = await auth(request, env); if (!user) return json({error:'未登录或登录已过期'},401);
      if (url.pathname === '/api/me') return json({user});
      if (url.pathname === '/api/cases' && request.method === 'GET') return listCases(env);
      if (url.pathname === '/api/cases' && request.method === 'POST') return saveCase(request, env, user);
      if (url.pathname.startsWith('/api/cases/') && request.method === 'PUT') return saveCase(request, env, user, decodeURIComponent(url.pathname.split('/')[3]));
      if (url.pathname.startsWith('/api/cases/') && request.method === 'DELETE') return deleteCase(env, decodeURIComponent(url.pathname.split('/')[3]));
      if (url.pathname === '/api/upload' && request.method === 'POST') return upload(request, env, user);
      if (url.pathname === '/api/export.csv' && request.method === 'GET') return exportCsv(env);
      return json({error:'未找到接口'},404);
    } catch (e) { return json({error:e.message || '服务器错误'},500); }
  }
};
const json=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{'content-type':'application/json;charset=utf-8','cache-control':'no-store'}});
async function login(req,env){const {username,password}=await req.json();if(!username||!password)return json({error:'请输入用户名和密码'},400);const expected=env.ADMIN_PASSWORD||'change-me';if(username!=='admin'||password!==expected)return json({error:'用户名或密码错误'},401);const token=await sign(`${username}.${Date.now()}`,env.SESSION_SECRET||expected);return json({token,user:{username}})}
async function sign(value,secret){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);const sig=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value));return btoa(String.fromCharCode(...new Uint8Array(sig)))+'.'+btoa(value)}
async function auth(req,env){const h=req.headers.get('authorization')||'';if(!h.startsWith('Bearer '))return null;const token=h.slice(7);const [sig,payload]=token.split('.');if(!sig||!payload)return null;const value=atob(payload);const expected=await sign(value,env.SESSION_SECRET||env.ADMIN_PASSWORD||'change-me');return expected.split('.')[0]===sig?{username:value.split('.')[0]}:null}
async function listCases(env){const rows=await env.DB.prepare('SELECT * FROM cases ORDER BY updated_at DESC').all();const ids=rows.results.map(r=>r.id);let imgs=[];if(ids.length) imgs=(await env.DB.prepare(`SELECT * FROM images WHERE case_id IN (${ids.map(()=>'?').join(',')}) ORDER BY created_at DESC`).bind(...ids).all()).results;const grouped=Object.fromEntries(ids.map(id=>[id,[]]));for(const i of imgs)grouped[i.case_id].push({...i,url:`/media/${encodeURIComponent(i.object_key)}`});return json(rows.results.map(r=>({...JSON.parse(r.data_json),id:r.id,updatedAt:r.updated_at,images:grouped[r.id]||[]})))}
async function saveCase(req,env,user,id){const data=await req.json();const caseId=id||data.id||crypto.randomUUID();const now=new Date().toISOString();const existing=await env.DB.prepare('SELECT id FROM cases WHERE id=?').bind(caseId).first();if(existing)await env.DB.prepare('UPDATE cases SET data_json=?,updated_at=?,updated_by=? WHERE id=?').bind(JSON.stringify({...data,id:caseId}),now,user.username,caseId).run();else await env.DB.prepare('INSERT INTO cases(id,data_json,created_at,updated_at,updated_by) VALUES(?,?,?,?,?)').bind(caseId,JSON.stringify({...data,id:caseId}),now,now,user.username).run();return json({ok:true,id:caseId,updatedAt:now})}
async function deleteCase(env,id){await env.DB.prepare('DELETE FROM cases WHERE id=?').bind(id).run();return json({ok:true})}
async function upload(req,env,user){const form=await req.formData();const file=form.get('file');const caseId=form.get('caseId');if(!(file instanceof File)||!caseId)return json({error:'缺少图片或病例编号'},400);const imageId=crypto.randomUUID();const key=`${caseId}/${imageId}-${file.name.replace(/[^\w.\-\u4e00-\u9fff]/g,'_')}`;await env.IMAGES.put(key,file.stream(),{httpMetadata:{contentType:file.type||'application/octet-stream'}});const now=new Date().toISOString();await env.DB.prepare('INSERT INTO images(id,case_id,object_key,file_name,content_type,size,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)').bind(imageId,caseId,key,file.name,file.type||'application/octet-stream',file.size,now,user.username).run();return json({ok:true,image:{id:imageId,case_id:caseId,object_key:key,file_name:file.name,content_type:file.type,size:file.size,created_at:now,url:`/media/${encodeURIComponent(key)}`}})}
async function media(req,env,key){const obj=await env.IMAGES.get(key);if(!obj)return new Response('Not found',{status:404});return new Response(obj.body,{headers:{'content-type':obj.httpMetadata?.contentType||'application/octet-stream','cache-control':'public,max-age=31536000,immutable'}})}
async function exportCsv(env){const data=await listCases(env);const rows=JSON.parse(await data.text());const keys=[...new Set(rows.flatMap(r=>Object.keys(r).filter(k=>k!=='images')))];const esc=x=>'"'+String(x??'').replace(/"/g,'""')+'"';const lines=[keys.map(esc).join(','),...rows.map(r=>keys.map(k=>esc(r[k])).join(','))];return new Response('\ufeff'+lines.join('\n'),{headers:{'content-type':'text/csv;charset=utf-8','content-disposition':'attachment; filename="AD病例数据.csv"'}})}
