import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import worker from './worker.js';
import { exportWorkbook, importFile, importRecords, legacyRecords, parseWorkbook } from './spreadsheet.mjs';

const port = Number(process.env.PORT || 8796);
const host = process.env.HOST || '127.0.0.1';
const origin = new URL(process.env.AD_PUBLIC_ORIGIN || `http://127.0.0.1:${port}`);
const dbPath = resolve(process.env.AD_DATABASE || 'data/cases.sqlite');
await mkdir(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
db.exec(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));

const [command, ...args] = process.argv.slice(2);
if (command === 'import' && args.length) {
  for (const path of args) console.log(JSON.stringify(await importFile(db, path)));
  db.close();
} else if (command === 'backup' && args.length === 1) {
  const target = resolve(args[0]);
  const file = await import('node:fs/promises').then(fs => fs.open(target, 'wx'));
  await file.close();
  await backup(db, target);
  db.close();
} else if (command) {
  throw new Error('用法：node server.mjs import <Excel或JSON文件>… | node server.mjs backup <新文件>');
} else {
  start();
}

function prepared(sql, args = []) {
  const statement = db.prepare(sql);
  return {
    bind: (...values) => prepared(sql, values),
    first: () => statement.get(...args),
    all: () => ({ results: statement.all(...args) }),
    run: () => ({ meta: { changes: statement.run(...args).changes } }),
    execute: () => statement.columns().length ? { results: statement.all(...args) } : statement.run(...args),
  };
}

const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'application/javascript']], ['/fields.json', ['fields.json', 'application/json']],
]);
const bindings = {
  DB: {
    prepare: prepared,
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => statement.execute());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  },
  ASSETS: {
    async fetch(request) {
      const asset = assets.get(new URL(request.url).pathname);
      if (!asset) return new Response('Not found', { status: 404 });
      const [name, type] = asset;
      return new Response(await readFile(new URL(`./public/${name}`, import.meta.url)), {
        headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' },
      });
    },
  },
};

async function readBody(request, limit) {
  if (Number(request.headers['content-length']) > limit) throw new HttpError(413, '文件大小超过上传上限。');
  const chunks = [];
  let total = 0;
  // Keep the socket open on early exit so an oversized request receives its error response.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) throw new HttpError(413, '文件大小超过上传上限。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function handle(url, request) {
  if (url.pathname === '/api/export.xlsx' && request.method === 'GET') {
    const body = await exportWorkbook(db);
    const filename = encodeURIComponent('AD病例数据及影像.xlsx');
    return new Response(body, { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="AD-cases.xlsx"; filename*=UTF-8''${filename}`,
      'Cache-Control': 'no-store',
    } });
  }
  if (url.pathname === '/api/import' && request.method === 'POST') {
    const filename = decodeURIComponent(request.headers['x-filename'] || 'import.xlsx').split(/[\\/]/).pop();
    if (!/\.(xlsx|json)$/i.test(filename)) throw new HttpError(415, '请选择 .xlsx 或 .json 文件。');
    const data = await readBody(request, 24 * 1024 ** 2);
    let report;
    try {
      report = /\.json$/i.test(filename) ? legacyRecords(JSON.parse(data), filename) : await parseWorkbook(data, filename);
    } catch {
      throw new HttpError(400, '无法读取文件。请检查文件是否完整，格式是否正确。');
    }
    if (!report.sourceRows.length) throw new HttpError(400, '没有在文件中找到已填写的病例或历史行。');
    return Response.json(importRecords(db, report), { headers: { 'Cache-Control': 'no-store' } });
  }
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  return worker.fetch(new Request(url, {
    method: request.method, headers: request.headers, ...(hasBody && { body: await readBody(request, 12 * 1024 ** 2) }),
  }), bindings);
}

function start() {
  createServer(async (incoming, outgoing) => {
    outgoing.setHeader('X-Content-Type-Options', 'nosniff');
    outgoing.setHeader('Referrer-Policy', 'no-referrer');
    const allowedOrigin = new Set([origin.origin, `http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    const allowedHosts = new Set([...allowedOrigin].map(value => new URL(value).host));
    if (!allowedHosts.has(incoming.headers.host) || (incoming.headers.origin && !allowedOrigin.has(incoming.headers.origin)) ||
      !incoming.url.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(403).end();
      return;
    }
    try {
      const response = await handle(new URL(incoming.url, origin), incoming);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(incoming.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      if (!error.status) console.error(error.message);
      if (!outgoing.headersSent) outgoing.writeHead(error.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: error.status ? error.message : '服务器暂时无法完成操作。' }));
    }
  }).listen(port, host, () => console.log(`病例管理服务已启动。${origin.origin}`));
}
