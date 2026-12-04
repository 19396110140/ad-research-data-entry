import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import ExcelJS from 'exceljs';
import sharp from 'sharp';

const catalog = JSON.parse(await readFile(new URL('./public/fields.json', import.meta.url), 'utf8'));
const main = catalog[0].title;
const administrativeSheets = new Set(['使用说明', '变量字典', '字段评估', '缺失说明']);
const labelKey = new Map(catalog[0].fields.map(field => [field.label, field.key]));
for (const section of catalog.slice(1, 4)) for (const field of section.fields) {
  if (!labelKey.has(field.label)) labelKey.set(field.label, field.key);
}
const aliases = new Map([
  ['姓名', 'name'], ['研究编号', 'id'], ['年龄', 'age'], ['Aβ-PET结果', 'abetaResult'],
  ['临床分期', 'clinicalFinal'], ['生物学分期', 'bioFinal'],
]);
const ignored = label => /(?:MMSE|MoCA)[\s_-]*(?:版本|version)/i.test(label);
const present = value => value !== null && value !== undefined && value !== '';
const clean = value => String(value ?? '').trim();

function valueOf(cell) {
  const value = cell.value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value && typeof value === 'object') {
    if ('result' in value) return value.result instanceof Date ? value.result.toISOString().slice(0, 10) : value.result;
    if (value.richText) return value.richText.map(item => item.text).join('');
    if (value.error) return null;
    return value.text ?? null;
  }
  return value;
}

function normalizedId(value) {
  return clean(value);
}

function studyReference(cell) {
  return /'本院患者主表'!\$?A\$?(\d+)/.exec(cell.formula || '')?.[1];
}

export async function parseWorkbook(input, filename) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input);
  const cases = new Map();
  const sourceRows = [];
  const images = [];
  const byName = new Map();
  const byMainRow = new Map();
  const sheets = workbook.worksheets.filter(sheet => !administrativeSheets.has(sheet.name));
  sheets.sort((a, b) => Number(b.name === main) - Number(a.name === main));
  let unlinked = 0;
  let unlinkedImages = 0;
  for (const sheet of sheets) {
    const section = catalog.find(item => item.title === sheet.name);
    const labels = new Map();
    const caseByRow = new Map();
    sheet.getRow(1).eachCell((cell, index) => {
      const label = clean(valueOf(cell));
      if (label && !ignored(label)) labels.set(index, label);
    });
    const external = sheet.name.startsWith('ADNI');
    if (![...labels.values()].some(label => /研究编号|参与者编号|RID|姓名/.test(label))) continue;
    sheet.eachRow((row, number) => {
      if (number <= 1) return;
      const raw = Object.fromEntries([...labels].map(([index, label]) => [label, valueOf(row.getCell(index))]).filter(([, value]) => present(value)));
      // Template formulas in empty rows can have cached values. A data row needs at least one entered value.
      if (![...labels].some(([index]) => !row.getCell(index).formula && present(valueOf(row.getCell(index))))) return;
      const record = { ...raw };
      const name = clean(raw['姓名'] || raw['患者姓名']);
      const subject = normalizedId(raw['研究编号'] || raw['参与者编号（RID/PTID）'] || Object.entries(raw).find(([label]) => /^(RID|PTID)(\b|（)/.test(label))?.[1]);
      const visit = clean(Object.entries(raw).find(([label]) => /VISCODE|访视代码/.test(label))?.[1]);
      const ref = studyReference(row.getCell(1));
      const nameMatch = byName.get(name);
      const id = external ? (subject && `ADNI:${subject}${visit ? ':' + visit : ''}`)
        : subject || (ref && byMainRow.get(Number(ref))) || (nameMatch?.size === 1 ? [...nameMatch][0] : '');
      sourceRows.push({ filename, sheet: sheet.name, row: number, id: id || '', record });
      if (!id) { unlinked++; return; }
      caseByRow.set(number, id);
      if (sheet.name === main) {
        byMainRow.set(number, id);
        if (name) {
          if (!byName.has(name)) byName.set(name, new Set());
          byName.get(name).add(id);
        }
      }
      const entry = cases.get(id) ?? { id, name: name || (external ? subject : ''), cohort: external ? 'adni' : 'local', fields: {} };
      if (name && !entry.name) entry.name = name;
      for (const [label, value] of Object.entries(record)) {
        const key = section?.fields.find(field => field.label === label)?.key || aliases.get(label) || labelKey.get(label);
        if (key === 'id' || key === 'name') continue;
        entry.fields[key || `${sheet.name} · ${label}`] = value;
        if (['clinicalFinal', 'bioFinal', 'cdr', 'relation', 'mismatch'].includes(labelKey.get(label)) && !present(entry.fields[labelKey.get(label)])) {
          entry.fields[labelKey.get(label)] = value;
        }
      }
      cases.set(id, entry);
    });
    for (const image of sheet.getImages()) {
      const id = caseByRow.get(image.range.tl.nativeRow + 1);
      const data = workbook.getImage(image.imageId);
      if (!id || !data?.buffer || !['png', 'jpeg', 'jpg', 'gif'].includes(data.extension)) { unlinkedImages++; continue; }
      images.push({ id, name: `${sheet.name}-${image.range.tl.nativeRow + 1}-${image.imageId}.${data.extension}`, type: `image/${data.extension === 'jpg' ? 'jpeg' : data.extension}`, content: Buffer.from(data.buffer) });
    }
  }
  return { cases: [...cases.values()], sourceRows, images, unlinked, unlinkedImages };
}

function writeImage(db, caseId, image) {
  const digest = createHash('sha256').update(image.content).digest('hex');
  const id = `${caseId}/${digest}`;
  const result = db.prepare(`INSERT OR IGNORE INTO images(id,case_id,object_key,file_name,content_type,size,data_base64,created_at,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id, caseId, id, image.name, image.type, image.content.length, image.content.toString('base64'), new Date().toISOString(), 'import');
  return Number(result.changes);
}

export function importRecords(db, report) {
  const result = { created: 0, updated: 0, unchanged: 0, conflicts: 0, rows: 0,
    unlinked: report.unlinked, images: 0, unlinkedImages: report.unlinkedImages };
  const read = db.prepare('SELECT data_json FROM cases WHERE id=?');
  const insert = db.prepare('INSERT INTO cases(id,data_json,created_at,updated_at,updated_by) VALUES(?,?,?,?,?)');
  const update = db.prepare('UPDATE cases SET data_json=?,updated_at=?,updated_by=? WHERE id=?');
  const archive = db.prepare('INSERT OR IGNORE INTO import_rows(digest,filename,sheet,row_number,case_id,data_json) VALUES(?,?,?,?,?,?)');
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const entry of report.cases) {
      const current = read.get(entry.id);
      const previous = current ? JSON.parse(current.data_json) : {};
      const next = { ...previous };
      const incoming = { id: entry.id, name: entry.name, cohort: entry.cohort, ...entry.fields };
      for (const [key, value] of Object.entries(incoming)) {
        if (!present(value)) continue;
        if (!present(previous[key])) next[key] = value;
        else if (String(previous[key]) !== String(value)) result.conflicts++;
      }
      if (!current) { insert.run(entry.id, JSON.stringify(next), now, now, 'import'); result.created++; }
      else if (JSON.stringify(next) !== JSON.stringify(previous)) { update.run(JSON.stringify(next), now, 'import', entry.id); result.updated++; }
      else result.unchanged++;
    }
    for (const row of report.sourceRows) {
      const json = JSON.stringify(row.record);
      const digest = createHash('sha256').update(JSON.stringify([row.filename, row.sheet, row.row, row.id, json])).digest('hex');
      result.rows += Number(archive.run(digest, row.filename, row.sheet, row.row, row.id, json).changes);
    }
    for (const image of report.images) result.images += writeImage(db, image.id, image);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function legacyRecords(input, filename) {
  const records = Array.isArray(input) ? input : input?.patients || input?.cases;
  if (!Array.isArray(records) || records.length === 0) throw new Error('这份文件里没有可导入的病例。');
  const report = { cases: [], sourceRows: [], images: [], unlinked: 0, unlinkedImages: 0 };
  for (const [index, entry] of records.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { photos, images, id, name, cohort, ...fields } = entry;
    const studyId = normalizedId(id || fields.study_id || fields['研究编号']);
    const raw = Object.fromEntries(Object.entries(fields).filter(([label]) => !ignored(label) && !['createdAt','updatedAt','mocaVersion','mmseVersion'].includes(label)));
    report.sourceRows.push({ filename, sheet: '旧版网页备份', row: index + 1, id: studyId, record: { ...raw, name } });
    if (!studyId) { report.unlinked++; continue; }
    report.cases.push({ id: studyId, name: name || fields.patient_name || '', cohort: cohort === 'adni' ? 'adni' : 'local', fields: raw });
    for (const photo of (Array.isArray(photos) ? photos : Array.isArray(images) ? images : [])) {
      const data = typeof photo === 'string' ? photo : photo?.dataUrl || photo?.data || photo?.src || photo?.url;
      const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(data || '');
      if (!match) { report.unlinkedImages++; continue; }
      report.images.push({ id: studyId, name: photo.name || photo.file_name || `影像 ${report.images.length + 1}`, type: match[1], content: Buffer.from(match[2], 'base64') });
    }
  }
  return report;
}

function styleSheet(sheet, columns) {
  sheet.columns = columns;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF142842' } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

export async function exportWorkbook(db) {
  const workbook = new ExcelJS.Workbook();
  const cases = db.prepare('SELECT id,data_json FROM cases ORDER BY id').all().map(row => ({ ...JSON.parse(row.data_json), id: row.id }));
  const images = workbook.addWorksheet('病例影像');
  styleSheet(images, [
    { header: '研究编号', width: 24 }, { header: '文件名', width: 36 },
    { header: '上传时间', width: 28 }, { header: '影像预览', width: 46 },
  ]);
  const imageRows = db.prepare('SELECT case_id,file_name,created_at,data_base64 FROM images ORDER BY case_id,created_at,id').all();
  const firstImageRow = new Map();
  for (const [index, image] of imageRows.entries()) {
    const row = images.getRow(index + 2);
    row.values = [image.case_id, image.file_name, image.created_at];
    if (!firstImageRow.has(image.case_id)) firstImageRow.set(image.case_id, row.number);
    if (!image.data_base64) {
      row.getCell(4).value = '未找到原图文件，请重新上传。';
      continue;
    }
    let buffer;
    try {
      const encoded = image.data_base64.replace(/^data:[^,]+,/, '');
      buffer = await sharp(Buffer.from(encoded, 'base64'), { limitInputPixels: 40_000_000 })
        .rotate().resize(736, 400, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' })
        .jpeg({ quality: 88 }).toBuffer();
    } catch {
      row.getCell(4).value = '原图无法读取，请重新上传。';
      continue;
    }
    row.height = 150;
    const imageId = workbook.addImage({ buffer, extension: 'jpeg' });
    images.addImage(imageId, {
      tl: { col: 3, row: row.number - 1 },
      br: { col: 4, row: row.number },
      editAs: 'oneCell',
    });
  }
  if (!imageRows.length) images.addRow(['', '', '', '这次导出的病例没有影像。']);
  const columnsFor = fields => fields.map(field => ({ header: field.label, key: field.key, width: Math.min(34, Math.max(15, field.label.length * 2)) }));
  for (const section of catalog) {
    const sheet = workbook.addWorksheet(section.title);
    const hasImageLinks = section === catalog[0] || section === catalog.at(-1);
    const columns = columnsFor(section.fields);
    if (hasImageLinks) columns.push({ header: '病例影像', key: 'imageLink', width: 18 });
    styleSheet(sheet, columns);
    for (const item of cases) {
      if ((section.title.startsWith('ADNI')) !== (item.cohort === 'adni')) continue;
      const record = Object.fromEntries(section.fields.map(field => [field.key, item[field.key]]));
      if (item.cohort === 'adni') record[section.fields[0].key] = item.name || record[section.fields[0].key];
      const row = sheet.addRow(record);
      const first = firstImageRow.get(item.id);
      if (hasImageLinks && first) {
        const cell = row.getCell('imageLink');
        cell.value = { text: '查看影像', hyperlink: `#'病例影像'!A${first}` };
        cell.font = { color: { argb: 'FF065749' }, underline: true };
      }
    }
  }
  const reserved = new Set(['id', 'name', 'cohort', ...catalog.flatMap(section => section.fields.map(field => field.key))]);
  const extra = workbook.addWorksheet('历史补充字段');
  styleSheet(extra, columnsFor([{ key: 'id', label: '研究编号' }, { key: 'key', label: '历史字段' }, { key: 'value', label: '值' }]));
  for (const entry of cases) for (const [key, value] of Object.entries(entry)) {
    if (!reserved.has(key) && present(value)) extra.addRow({ id: entry.id, key, value: typeof value === 'object' ? JSON.stringify(value) : value });
  }
  const sources = workbook.addWorksheet('历史导入原始行');
  styleSheet(sources, columnsFor([{ key: 'filename', label: '文件' }, { key: 'sheet', label: '原工作表' }, { key: 'row_number', label: '原行号' }, { key: 'case_id', label: '关联编号' }, { key: 'field', label: '原字段' }, { key: 'value', label: '原值' }]));
  for (const row of db.prepare('SELECT filename,sheet,row_number,case_id,data_json FROM import_rows ORDER BY filename,sheet,row_number').iterate()) {
    for (const [field, value] of Object.entries(JSON.parse(row.data_json))) sources.addRow({ ...row, field, value: typeof value === 'object' ? JSON.stringify(value) : value });
  }
  return workbook.xlsx.writeBuffer();
}

export async function importFile(db, path) {
  const content = await readFile(path);
  const filename = basename(path);
  return importRecords(db, /\.json$/i.test(filename) ? legacyRecords(JSON.parse(content), filename) : await parseWorkbook(content, filename));
}
