let excelLibrary;

function loadExcelLibrary() {
  if (!excelLibrary) {
    excelLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
      script.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
      script.crossOrigin = 'anonymous';
      script.onload = () => window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('无法加载 Excel 图片组件'));
      script.onerror = () => { script.remove(); reject(new Error('无法加载 Excel 图片组件')); };
      document.head.append(script);
    }).catch(error => { excelLibrary = null; throw error; });
  }
  return excelLibrary;
}

async function readAttachment(source) {
  if (typeof source !== 'string' ||
      (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(source) && !source.startsWith('/api/images?file='))) {
    throw new Error('影像地址无效');
  }
  const response = await fetch(source, { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取影像');
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(280 / bitmap.width, 180 / bitmap.height, 1);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (['image/jpeg', 'image/png'].includes(blob.type)) {
      return { buffer: await blob.arrayBuffer(), extension: blob.type === 'image/png' ? 'png' : 'jpeg', width, height };
    }
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return { base64: canvas.toDataURL('image/png'), extension: 'png', width, height };
  } finally {
    bitmap.close();
  }
}

export async function downloadImageWorkbook(dataWorkbook, filename, cases, imageMap) {
  const ExcelJS = await loadExcelLibrary();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(window.XLSX.write(dataWorkbook, { bookType: 'xlsx', type: 'array' }));
  const sheet = workbook.addWorksheet('影像资料', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: '研究编号', width: 23 },
    { header: '影像分类', width: 24 },
    { header: '日期', width: 15 },
    { header: '备注', width: 34 },
    { header: '图片', width: 46 }
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = 'A1:E1';

  for (const record of cases) {
    for (const attachment of imageMap.get(record._uid) || []) {
      const studyId = record.study_id || '未编号';
      let image;
      try {
        image = await readAttachment(attachment.dataUrl);
      } catch {
        throw new Error(`研究编号 ${studyId} 有影像无法读取，请重试或取消包含影像`);
      }
      const row = sheet.addRow([studyId, attachment.category || '', attachment.date || '', attachment.note || '']);
      row.height = Math.max(22, (image.height + 12) * 0.75);
      row.alignment = { vertical: 'top', wrapText: true };
      const id = workbook.addImage(image);
      sheet.addImage(id, {
        tl: { col: 4.05, row: row.number - 0.96 },
        ext: { width: image.width, height: image.height },
        editAs: 'oneCell'
      });
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
