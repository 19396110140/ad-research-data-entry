const catalog = await fetch('/fields.json').then(response => {
  if (!response.ok) throw new Error('字段配置读取失败。');
  return response.json();
});
const selectedFields = new Set(catalog.flatMap(section => section.fields.map(field => field.key)));
const basicKeys = ['id','name','baseline','age','sex','apoe'];
const simpleFields = catalog[0].fields.filter(field => basicKeys.includes(field.key));
const addExternal = '<a class="button" href="#case/new?cohort=adni">新增 ADNI 访视</a>';


const app = document.querySelector('#app');
const notice = document.querySelector('#toast');
const state = { cases: [], status: 'loading', query: '', cohort: '', route: '', request: 0 };
const navigation = [['home', '工作台', '▦'], ['cases', '病例列表', '▤'], ['images', '影像资料', '▧'], ['manage', '数据管理', '⇩']];
const statusText = { loading: '正在连接', ready: '已连接', error: '连接失败' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false });
let toastTimer;

function escape(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
}

function date(value) {
  return value && !Number.isNaN(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—';
}

function caseLink(id) {
  return '#case/' + (id === 'new' ? '%6Eew' : encodeURIComponent(id));
}

function toast(message) {
  notice.textContent = message;
  notice.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => notice.classList.remove('visible'), 4200);
}

async function api(path, options) {
  const response = await fetch(path, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) throw new Error(result?.error || `请求失败（${response.status}）`);
  return result;
}

function shell(title, body) {
  document.title = `${title} · AD 病例数据管理`;
  app.innerHTML = `<div class="layout">
    <aside class="sidebar">
      <a class="brand" href="#home"><span class="brand-mark" aria-hidden="true">AD</span><span><strong>病例数据管理</strong><small>阿尔茨海默病研究</small></span></a>
      <nav aria-label="主导航">${navigation.map(([route, label, mark]) => {
        const active = state.route === route || (route === 'cases' && state.route.startsWith('case/'));
        return `<a href="#${route}" ${active ? 'aria-current="page"' : ''}><span aria-hidden="true">${mark}</span>${label}</a>`;
      }).join('')}</nav>
    </aside>
    <div class="workspace"><header class="topbar"><span>临床与生物学分期研究</span><span class="connection ${state.status}">${statusText[state.status]}</span></header>
    <main id="main-content" tabindex="-1" class="content">${body}</main></div>
  </div>`;
}

function intro(title, description, action = '') {
  return `<header class="intro"><div><h1>${title}</h1>${description ? `<p>${description}</p>` : ''}</div>${action}</header>`;
}

function empty(title, copy, action = '') {
  return `<div class="empty"><h2>${title}</h2><p>${copy}</p>${action}</div>`;
}

const addCase = '<a class="button primary" href="#case/new"><span aria-hidden="true">＋</span> 新增病例</a>';

function table(cases) {
  return `<p class="table-hint">横向滑动可查看全部字段</p><div class="table-wrap" tabindex="0" role="region" aria-label="病例表格"><table>
    <thead><tr>${['研究编号', '姓名', '年龄', '临床分期', '生物学分期', '影像', '更新时间'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${cases.map(item => `<tr><th scope="row"><a href="${caseLink(item.id)}">${escape(item.id)}</a></th>
      <td>${escape(item.name || '—')}</td><td>${escape(item.age === '' ? '—' : item.age ?? '—')}</td><td>${escape(item.clinicalFinal || '—')}</td><td>${escape(item.bioFinal || '—')}</td>
      <td>${item.images.length} 张</td><td>${date(item.updatedAt)}</td></tr>`).join('')}</tbody></table></div>`;
}

function dashboard() {
  const cases = state.cases;
  const countImages = cases.reduce((count, item) => count + item.images.length, 0);
  const completeStages = cases.filter(item => item.clinicalFinal && item.bioFinal).length;
  return `<section class="hero" aria-labelledby="hero-title"><div class="hero-content"><h1 id="hero-title">病例数据工作台</h1><p>录入病例、整理影像，查看团队最新更新的研究记录。</p>
    <div class="actions">${addCase}<a class="button hero-secondary" href="#cases">查看病例列表</a></div></div><div class="hero-art" aria-hidden="true"></div></section>
    <dl class="metrics">${[['病例总数', cases.length, '份'], ['分期已填写', completeStages, '份'], ['影像资料', countImages, '张']].map(([label, count, unit]) => `<div><dt>${label}</dt><dd>${count}<small>${unit}</small></dd></div>`).join('')}</dl>
    <section class="panel" aria-labelledby="recent-title"><header class="panel-heading"><h2 id="recent-title">最近更新的病例</h2><a href="#cases">全部病例 <span aria-hidden="true">→</span></a></header>
    ${cases.length ? table(cases.slice(0, 5)) : empty('还没有病例', '新建病例后，即可填写分期信息并添加影像。')}</section>`;
}

function caseList() {
  return `${intro('病例列表', '按研究编号或姓名查找病例，点击编号查看详情。', `<div class="actions">${addExternal}${addCase}</div>`)}
    <section class="panel"><div class="filters"><div><label for="case-search">搜索病例</label><input type="search" id="case-search" placeholder="研究编号或姓名" value="${escape(state.query)}"></div>
    <div class="cohort-filter"><label for="case-cohort">队列</label><select id="case-cohort"><option value="">全部</option><option value="local" ${state.cohort === 'local' ? 'selected' : ''}>本院</option><option value="adni" ${state.cohort === 'adni' ? 'selected' : ''}>ADNI</option></select></div>
    <span id="result-count" class="muted" role="status"></span></div><div id="case-results"></div></section>`;
}

function drawResults() {
  const query = state.query.trim().toLowerCase();
  const matches = state.cases.filter(item => (!state.cohort || (item.cohort || 'local') === state.cohort) && `${item.id} ${item.name || ''}`.toLowerCase().includes(query));
  document.querySelector('#result-count').textContent = `${matches.length} / ${state.cases.length} 份病例`;
  document.querySelector('#case-results').innerHTML = matches.length ? table(matches)
    : query || state.cohort ? empty('未找到匹配的病例', '请检查研究编号或姓名。', '<button type="button" class="button" id="clear-search">清除搜索</button>')
    : empty('还没有病例', '新增第一份病例，开始记录研究数据。', addCase);
  document.querySelector('#clear-search')?.addEventListener('click', () => {
    const search = document.querySelector('#case-search');
    search.value = state.query = '';
    document.querySelector('#case-cohort').value = state.cohort = '';
    drawResults();
    search.focus();
  });
}

function field(config, item, isNew) {
  const key = config.key;
  const isExternal = item.cohort === 'adni';
  const label = isExternal && key === 'name' ? '参与者编号（RID/PTID）' : config.label;
  const mandatory = key === 'name' || (isExternal && key === catalog.at(-1).fields[1].key);
  const id = `field-${key}`;
  const type = /日期$/.test(label) && (!item[key] || /^\d{4}-\d{2}-\d{2}$/.test(item[key])) ? 'date' : 'text';
  const readOnly = !isNew && (key === 'id' || (isExternal && mandatory));
  const options = key === 'sex' ? ['男', '女'] : /^(高血压|糖尿病|血脂异常|心血管病|脑血管病)$/.test(label) ? ['0', '1'] : [];
  const description = config.hint || config.format;
  const described = description ? ` aria-describedby="${id}-hint"` : '';
  const existing = String(item[key] ?? '');
  if (options.length && existing && !options.includes(existing)) options.push(existing);
  const input = options.length ? `<select id="${id}" name="${key}"${described}><option value="">请选择</option>${options.map(value => `<option value="${escape(value)}" ${value === existing ? 'selected' : ''}>${escape(value === '0' ? '0 · 否' : value === '1' ? '1 · 是' : value)}</option>`).join('')}</select>`
    : /备注|原文|摘要|说明/.test(label) ? `<textarea id="${id}" name="${key}" rows="3"${described}>${escape(existing)}</textarea>`
    : `<input id="${id}" name="${key}" type="${type}" value="${escape(existing)}"${described}${mandatory ? ' required' : ''}${readOnly ? ' readonly' : ''}${key === 'id' && isNew ? ' placeholder="留空自动生成"' : ''}>`;
  return `<div class="field"><label for="${id}">${escape(label)}${mandatory ? '（必填）' : ''}</label>${input}${description ? `<small id="${id}-hint" class="field-hint">${escape(description)}</small>` : ''}</div>`;
}

function formSections(item, isNew) {
  const external = item.cohort === 'adni';
  const sections = external ? catalog.slice(-1) : catalog.slice(0, -1);
  const all = sections.map(section => ({ ...section, fields: section.fields.filter(field => external || !['id','name'].includes(field.key)) }));
  if (!external) {
    all[0].fields = all[0].fields.filter(field => !basicKeys.includes(field.key));
    all.unshift({ title: '基本登记', fields: simpleFields });
  } else {
    const [subject, ...fields] = all[0].fields;
    all[0].fields = [{ ...subject, key: 'name' }, ...fields];
  }
  const legacy = Object.entries(item).filter(([key, value]) => !selectedFields.has(key) && !['id','name','cohort','images','updatedAt','createdAt'].includes(key) && value !== '' && value != null);
  return all.map(({ title, fields }, index) => `<details class="form-section" ${index === 0 ? 'open' : ''}>
    <summary>${escape(title)} <small>${fields.length} 项</small></summary><div class="field-grid">${fields.map(entry => field(entry, item, isNew)).join('')}</div></details>`).join('')
    + (legacy.length ? `<details class="form-section"><summary>历史补充字段 <small>${legacy.length} 项</small></summary><dl class="legacy-fields">${legacy.map(([key, value]) => `<div><dt>${escape(key)}</dt><dd>${escape(typeof value === 'object' ? JSON.stringify(value) : value)}</dd></div>`).join('')}</dl></details>` : '');
}

function photo(item, caseId) {
  const url = '/media/' + encodeURIComponent(item.object_key);
  return `<article class="photo"><a href="${url}" target="_blank" rel="noopener" aria-label="在新标签页查看 ${escape(item.file_name)}"><img src="${url}" alt="${escape(item.file_name)}" loading="lazy"></a>
    <footer><span title="${escape(item.file_name)}">${escape(item.file_name)}</span>${caseId === undefined ? `<button class="text-danger" type="button" data-remove-image="${escape(item.id)}" aria-label="删除影像 ${escape(item.file_name)}">删除</button>` : `<a href="${caseLink(caseId)}">查看病例</a>`}</footer></article>`;
}

function drawPhotos(item) {
  const photos = document.querySelector('#case-photos');
  photos.innerHTML = item.images.length ? item.images.map(image => photo(image)).join('') : '<p class="muted">还没有上传影像。</p>';
}

function detail(item, isNew) {
  return `<a class="back" href="#cases">← 返回病例列表</a>${intro(isNew ? '新增病例' : '病例详情', isNew ? '先填写病例信息，保存后即可上传影像。' : `研究编号 ${escape(item.id)}`)}
    <div class="detail-grid"><form id="case-form" class="panel form-panel">
    ${formSections(item, isNew)}
    <div class="form-actions"><button class="button primary" type="submit">保存病例</button>${isNew ? '' : '<button type="button" id="remove-case" class="text-danger">删除病例</button>'}</div></form>
    <section class="panel image-panel" aria-labelledby="image-heading"><h2 id="image-heading">病例影像</h2>${isNew ? '<p class="muted">保存病例后可上传影像。</p>' : `
    <p class="muted">点击缩略图可查看原图。</p><div class="actions"><label class="button file-button">选择图片<input type="file" id="file-input" accept="image/*" multiple></label>
    <label class="button file-button camera">拍照<input type="file" id="camera-input" accept="image/*" capture="environment"></label></div>
    <div class="photos" id="case-photos"></div>`}</section></div>`;
}

async function compress(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.83, 0.7, 0.55]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 1_350_000) return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    }
    throw new Error('图片压缩后仍过大，请选择尺寸更小的图片。');
  } finally {
    bitmap.close();
  }
}

function bindDetail(item, isNew) {
  const form = document.querySelector('#case-form');
  form.addEventListener('invalid', event => {
    const section = event.target.closest('details');
    if (section) section.open = true;
  }, true);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    const data = Object.fromEntries(new FormData(form));
    if (!isNew) for (const key of Object.keys(data)) {
      if (key !== 'name' && String(item[key] ?? '') === data[key]) delete data[key];
    }
    data.cohort = item.cohort || 'local';
    if (isNew && data.cohort === 'adni') data.id = `ADNI:${data.name.trim()}:${data[catalog.at(-1).fields[1].key].trim()}`;
    button.disabled = true;
    button.textContent = '正在保存…';
    try {
      const result = await api(isNew ? '/api/cases' : '/api/cases/' + encodeURIComponent(item.id), {
        method: isNew ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json', ...(!isNew && { 'If-Match': item.updatedAt }) }, body: JSON.stringify(data),
      });
      Object.assign(item, data, { updatedAt: result.updatedAt });
      toast('病例已保存');
      if (isNew && form.isConnected) location.hash = caseLink(result.id);
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = '保存病例';
    }
  });
  if (isNew) return;
  drawPhotos(item);
  document.querySelector('#remove-case').onclick = async () => {
    if (!confirm('确定删除此病例和关联影像？')) return;
    try {
      await api('/api/cases/' + encodeURIComponent(item.id), { method: 'DELETE' });
      toast('病例已删除');
      if (form.isConnected) location.hash = 'cases';
    } catch (error) { toast(error.message); }
  };
  const inputs = [...document.querySelectorAll('.file-button input')];
  for (const input of inputs) input.addEventListener('change', async () => {
    const files = Array.from(input.files);
    if (!files.length) return;
    inputs.forEach(control => { control.disabled = true; });
    const failures = [];
    toast(`正在上传 ${files.length} 张图片…`);
    try {
      for (const file of files) {
        try {
          const body = new FormData();
          body.append('caseId', item.id);
          body.append('file', await compress(file));
          const result = await api('/api/upload', { method: 'POST', body });
          item.images.unshift(result.image);
          if (form.isConnected) drawPhotos(item);
        } catch (error) { failures.push(`${file.name}（${error.message}）`); }
      }
      toast(`已保存 ${files.length - failures.length} 张影像${failures.length ? `。失败：${failures.join('、')}` : ''}`);
    } finally {
      input.value = '';
      inputs.forEach(control => { control.disabled = false; });
    }
  });
  document.querySelector('#case-photos').addEventListener('click', async event => {
    const button = event.target.closest('[data-remove-image]');
    if (!button || !confirm('确定删除这张影像？')) return;
    try {
      await api('/api/images/' + encodeURIComponent(button.dataset.removeImage), { method: 'DELETE' });
      item.images = item.images.filter(image => image.id !== button.dataset.removeImage);
      if (form.isConnected) drawPhotos(item);
      toast('影像已删除');
    } catch (error) { toast(error.message); }
  });
}

async function render({ background = false } = {}) {
  const request = ++state.request;
  state.route = location.hash.slice(1) || 'home';
  const isDetail = state.route.startsWith('case/');
  const isNew = ['case/new','case/new?cohort=adni'].includes(state.route);
  const title = navigation.find(([id]) => id === state.route)?.[1] ?? (isNew ? '新增病例' : '病例详情');
  if (!isDetail && !navigation.some(([id]) => id === state.route)) {
    history.replaceState(null, '', '#home');
    return render();
  }
  if (!background) {
    state.status = 'loading';
    shell(title, `${intro(title)}<div class="panel pending" role="status">正在读取病例数据…</div>`);
  }
  try {
    const cases = await api('/api/cases');
    if (!Array.isArray(cases)) throw new Error('服务器返回的数据格式有误。');
    if (request !== state.request) return;
    const next = cases.map(item => ({ ...item, images: item.images || [] }));
    if (background && state.status === 'ready' && JSON.stringify(next) === JSON.stringify(state.cases)) return;
    state.cases = next;
    state.status = 'ready';
    if (background && state.route === 'cases' && document.querySelector('#case-search')) {
      const results = document.querySelector('#case-results');
      if (results.contains(document.activeElement)) document.querySelector('#case-search').focus({ preventScroll: true });
      drawResults();
      return;
    }
  } catch (error) {
    if (request !== state.request) return;
    if (background) return;
    state.status = 'error';
    shell(title, `${intro(title)}<div class="panel">${empty('暂时无法读取病例', escape(error.message), '<button type="button" class="button primary" id="retry">重试连接</button>')}</div>`);
    document.querySelector('#retry').onclick = render;
    return;
  }
  if (state.route === 'home') shell(title, dashboard());
  if (state.route === 'cases') {
    shell(title, caseList());
    drawResults();
    document.querySelector('#case-search').oninput = event => { state.query = event.target.value; drawResults(); };
    document.querySelector('#case-cohort').onchange = event => { state.cohort = event.target.value; drawResults(); };
  }
  if (state.route === 'images') {
    const images = state.cases.flatMap(item => item.images.map(image => ({ image, caseId: item.id })));
    shell(title, `${intro('影像资料', `共 ${images.length} 张影像。点击缩略图查看原图。`)}${images.length
      ? `<div class="photos gallery">${images.map(({ image, caseId }) => photo(image, caseId)).join('')}</div>`
      : `<div class="panel">${empty('还没有影像资料', '打开一份已保存的病例即可上传影像。', '<a class="button" href="#cases">浏览病例</a>')}</div>`}`);
  }
  if (state.route === 'manage') {
    shell(title, `${intro('数据管理', '导入已有病例表，导出研究记录和影像。')}<div class="management">
      <section class="panel"><h2>导入旧数据</h2><p>支持原始 Excel 病例表及旧网页的 JSON 备份。已有病例只补充空字段，原表记录会留存供核对。</p>
        <form id="import-form"><label class="import-label" for="import-file">选择 Excel 或 JSON 文件</label><input class="import-input" type="file" id="import-file" accept=".xlsx,.json" required>
        <button type="submit" class="button primary">导入文件</button><p id="import-result" role="status"></p></form></section>
      <section class="panel"><h2>导出病例</h2><p>Excel 打开后首张「病例影像」工作表可直接查看嵌入图片。CSV 仅导出字段。</p><div class="actions"><a class="button primary" href="/api/export.xlsx" download>下载带图片的 Excel</a><a class="button" href="/api/export.csv" download>下载 CSV（仅数据）</a></div></section>
      <section class="panel"><h2>刷新数据</h2><p>读取其他设备已保存的最新病例和影像。目前共有 ${state.cases.length} 份病例。</p><button type="button" class="button" id="refresh">重新加载</button></section></div>`);
    document.querySelector('#refresh').onclick = render;
    document.querySelector('#import-form').onsubmit = async event => {
      event.preventDefault();
      const file = document.querySelector('#import-file').files[0];
      if (!file) return;
      const result = document.querySelector('#import-result');
      const button = event.submitter;
      result.textContent = '正在读取并核对病例…';
      button.disabled = true;
      try {
        const summary = await api('/api/import', { method: 'POST', headers: { 'X-Filename': encodeURIComponent(file.name) }, body: file });
        result.textContent = `新增 ${summary.created} 份，补充 ${summary.updated} 份，已有 ${summary.unchanged} 份，保存原始行 ${summary.rows} 条，导入影像 ${summary.images} 张。`;
        if (summary.conflicts) result.textContent += ` ${summary.conflicts} 个冲突字段保留原服务器值，可下载 Excel 核对。`;
        if (summary.unlinked || summary.unlinkedImages) result.textContent += ` 未能关联 ${summary.unlinked} 行、${summary.unlinkedImages} 张影像，请核对原文件。`;
      } catch (error) { result.textContent = error.message; }
      finally { button.disabled = false; }
    };
  }
  if (isDetail) {
    const id = new URLSearchParams('id=' + state.route.slice(5).replaceAll('+', '%2B')).get('id');
    const item = isNew ? { images: [], cohort: state.route.endsWith('cohort=adni') ? 'adni' : 'local' } : state.cases.find(entry => entry.id === id);
    if (item) {
      shell(title, detail(item, isNew));
      bindDetail(item, isNew);
    } else shell(title, `${intro(title)}<div class="panel">${empty('找不到这份病例', '返回病例列表可查看当前记录。', '<a class="button" href="#cases">返回病例列表</a>')}</div>`);
  }
}

document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#main-content')?.focus();
});
addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  render().then(() => document.querySelector('#main-content')?.focus({ preventScroll: true }));
});
function refreshSharedViews() {
  if (!document.hidden && state.status === 'ready' && ['home', 'cases', 'images'].includes(state.route)) {
    render({ background: true });
  }
}
addEventListener('focus', refreshSharedViews);
document.addEventListener('visibilitychange', refreshSharedViews);
setInterval(refreshSharedViews, 10000);
render();
