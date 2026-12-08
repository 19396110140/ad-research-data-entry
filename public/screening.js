'use strict';
const storageKey = 'ad-edc-pet-screening-v2';
const pageSize = 25;
const ui = Object.fromEntries(['file', 'search', 'filter', 'summary', 'message', 'rows', 'page', 'previous', 'next', 'export'].map(id => [id, document.getElementById(id)]));
let records = [];
let notes = {};
let page = 0;
let exporting = false;

function message(text, error = false) {
  ui.message.textContent = text;
  ui.message.dataset.error = String(error);
}

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
  records = saved.records || [];
  notes = saved.notes || {};
} catch {
  message('读取本地名单失败，请检查浏览器设置。', true);
}

function persist(text) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ records, notes }));
    message(text);
  } catch {
    message('浏览器未能保存本次更改。请先导出 Word，再关闭页面。', true);
  }
}

const reasonFor = record => notes[record.id] || '';
const excluded = record => Boolean(reasonFor(record).trim());
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();

function candidates() {
  const query = normalize(ui.search.value);
  return records.filter(record => (!ui.filter.checked || excluded(record)) &&
    (!query || [record.name, record.caseNo, record.examDate].some(value => normalize(value).includes(query))));
}

function updateSummary() {
  ui.summary.textContent = `PET 检查 ${records.length} 条 · 已填写排除原因 ${records.filter(excluded).length} 条`;
  ui.export.disabled = exporting || !candidates().length;
}

function cell(row, value) {
  const td = row.insertCell();
  td.textContent = value;
  return td;
}

function render() {
  updateSummary();
  const matching = candidates();
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  page = Math.max(0, Math.min(page, pages - 1));
  ui.rows.replaceChildren();
  for (const record of matching.slice(page * pageSize, (page + 1) * pageSize)) {
    const row = ui.rows.insertRow();
    row.dataset.id = record.id;
    const person = cell(row, record.name || '姓名缺失');
    const details = document.createElement('small');
    details.textContent = [record.caseNo && `病历号 ${record.caseNo}`, record.sex, record.age && `${record.age} 岁`].filter(Boolean).join(' · ');
    person.append(details);
    cell(row, record.examDate || '日期缺失');
    const area = document.createElement('textarea');
    area.value = reasonFor(record);
    area.maxLength = 2000;
    area.placeholder = '如非 AD、诊断不明确或资料不足';
    area.setAttribute('aria-label', `${record.name || record.caseNo} ${record.examDate} 排除说明`);
    const noteCell = cell(row, '');
    noteCell.className = 'why';
    noteCell.append(area);
  }
  if (!matching.length) cell(ui.rows.insertRow(), records.length ? '未找到符合条件的记录。' : '请先导入 PET 名单。').colSpan = 3;
  ui.page.textContent = matching.length ? `第 ${page + 1} / ${pages} 页 · ${matching.length} 条` : '0 条';
  ui.previous.disabled = page === 0;
  ui.next.disabled = page + 1 >= pages;
}

function examDate(cell, date1904) {
  if (typeof cell?.v === 'number') {
    const date = XLSX.SSF.parse_date_code(cell.v, { date1904 });
    if (date) {
      const pad = value => String(value).padStart(2, '0');
      const day = `${date.y}-${pad(date.m)}-${pad(date.d)}`;
      return date.H || date.M || date.S ? `${day} ${pad(date.H)}:${pad(date.M)}:${pad(date.S)}` : day;
    }
  }
  return String(cell?.v ?? '').trim().replace(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/, (_, year, month, day) =>
    `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
}

function readRoster(workbook) {
  const sheet = workbook.Sheets.Sheet1 || workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('工作表为空');
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const columns = {};
  for (let c = range.s.c; c <= range.e.c; c++) {
    const title = sheet[XLSX.utils.encode_cell({ r: range.s.r, c })]?.v;
    if (title) columns[String(title).trim()] = c;
  }
  if (!['姓名', '病历号', '检查时间'].every(title => Object.hasOwn(columns, title))) {
    throw new Error('请使用含「姓名」「病历号」「检查时间」三列的 PET 名单');
  }
  const list = [];
  const duplicates = new Map();
  const date1904 = workbook.Workbook?.WBProps?.date1904;
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const at = title => Object.hasOwn(columns, title) ? sheet[XLSX.utils.encode_cell({ r, c: columns[title] })] : undefined;
    const value = title => String(at(title)?.v ?? '').trim();
    const name = value('姓名');
    const numberCell = at('病历号');
    const caseNo = String((typeof numberCell?.v === 'number' ? numberCell.w : numberCell?.v) ?? numberCell?.v ?? '').trim();
    if (!name && !caseNo) continue;
    const date = examDate(at('检查时间'), date1904);
    const identity = JSON.stringify([normalize(caseNo || name), normalize(date)]);
    const duplicate = (duplicates.get(identity) || 0) + 1;
    duplicates.set(identity, duplicate);
    list.push({ id: JSON.stringify([identity, duplicate]), name, caseNo, examDate: date, sex: value('性别'), age: value('年龄') });
  }
  if (!list.length) throw new Error('名单没有可导入的记录');
  return list;
}

ui.file.addEventListener('change', async () => {
  const file = ui.file.files[0];
  if (!file) return;
  ui.file.disabled = true;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error('请选择不超过 10 MB 的 Excel 文件');
    const imported = readRoster(XLSX.read(await file.arrayBuffer(), { type: 'array' }));
    const merged = new Map(records.map(record => [record.id, record]));
    for (const record of imported) merged.set(record.id, record);
    records = [...merged.values()];
    ui.search.value = '';
    ui.filter.checked = false;
    page = 0;
    persist(`已读取 ${imported.length} 条检查记录并合并到本地名单。`);
    render();
  } catch (error) {
    message(`名单导入失败：${error.message}`, true);
  } finally {
    ui.file.value = '';
    ui.file.disabled = false;
  }
});

for (const [input, event] of [[ui.search, 'input'], [ui.filter, 'change']]) {
  input.addEventListener(event, () => { page = 0; render(); });
}
ui.previous.addEventListener('click', () => { page--; render(); });
ui.next.addEventListener('click', () => { page++; render(); });
ui.rows.addEventListener('input', event => {
  if (!event.target.matches('textarea')) return;
  const id = event.target.closest('tr').dataset.id;
  const value = event.target.value;
  if (value.trim()) notes[id] = value;
  else delete notes[id];
  persist('已保存到此浏览器。');
  updateSummary();
});
ui.rows.addEventListener('change', event => {
  if (ui.filter.checked && event.target.matches('textarea') && !event.target.value.trim()) render();
});
window.addEventListener('storage', event => {
  if (event.key !== storageKey || !event.newValue) return;
  const saved = JSON.parse(event.newValue);
  records = saved.records;
  notes = saved.notes;
  if (!ui.rows.contains(document.activeElement)) render();
});
ui.export.addEventListener('click', async () => {
  const matching = candidates();
  if (!matching.length) return;
  exporting = true;
  updateSummary();
  try {
    await window.downloadScreeningWord(matching.map(record => ({ ...record, reason: reasonFor(record) })));
    message(`已导出当前筛选的 ${matching.length} 条检查记录。`);
  } catch (error) {
    message(`Word 导出失败：${error.message}`, true);
  } finally {
    exporting = false;
    updateSummary();
  }
});
render();
