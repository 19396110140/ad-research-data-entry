(() => {
  const queueKey = 'ad-edc-pet-screening-pending';
  const legacyKey = 'ad-edc-pet-screening-v2';
  const read = () => JSON.parse(localStorage.getItem(queueKey) || '{"roster":{},"edits":{}}');
  const write = queue => localStorage.setItem(queueKey, JSON.stringify(queue));
  let inFlight;

  function stageRoster(records) {
    const queue = read();
    for (const row of records) queue.roster[row.id] = row;
    write(queue);
  }

  function stageEdit(id, reason, base) {
    const queue = read();
    queue.edits[id] = { id, reason, base: queue.edits[id]?.base ?? base, version: crypto.randomUUID() };
    write(queue);
  }

  function migrate() {
    const raw = localStorage.getItem(legacyKey);
    if (!raw) return;
    const old = JSON.parse(raw);
    const queue = read();
    for (const row of old.records || []) {
      queue.roster[row.id] ??= row;
      const reason = old.notes?.[row.id];
      if (reason?.trim() && !queue.edits[row.id]) {
        queue.edits[row.id] = { id: row.id, reason, base: '', version: crypto.randomUUID() };
      }
    }
    write(queue);
    localStorage.removeItem(legacyKey);
  }

  async function request(body) {
    const response = await fetch('/api/screening', {
      cache: 'no-store',
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || '无法连接排除说明云端，请检查登录状态');
    return result;
  }

  async function flush() {
    migrate();
    const queued = read();
    const tasks = [
      ...Object.values(queued.roster).map(row => ({ type: 'roster', row })),
      ...Object.values(queued.edits).map(row => ({ type: 'edits', row }))
    ];
    let conflicts = 0;
    for (let start = 0; start < tasks.length; start += 40) {
      const chunk = tasks.slice(start, start + 40);
      const body = { roster: [], edits: [] };
      for (const { type, row } of chunk) body[type].push(type === 'roster' ? { ...row, reason: '' } : row);
      const result = await request(body);
      const rejected = new Set(result.conflicts);
      conflicts += rejected.size;
      const latest = read();
      for (const { type, row } of chunk) {
        if (rejected.has(row.id) && type === 'edits') continue;
        if (type === 'roster') {
          if (JSON.stringify(latest.roster[row.id]) === JSON.stringify(row)) delete latest.roster[row.id];
        } else if (latest.edits[row.id]?.version === row.version) {
          delete latest.edits[row.id];
        } else if (latest.edits[row.id]?.base === row.base) {
          latest.edits[row.id].base = row.version;
        }
      }
      write(latest);
    }
    return conflicts;
  }

  function rebaseEdit(id, base) {
    const queue = read();
    if (queue.edits[id]) queue.edits[id].base = base;
    write(queue);
  }

  function sync() {
    if (!inFlight) {
      const run = () => flush();
      inFlight = (navigator.locks ? navigator.locks.request(queueKey, run) : run())
        .finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  window.petScreening = { read, migrate, stageRoster, stageEdit, rebaseEdit, sync, load: () => request() };
})();
