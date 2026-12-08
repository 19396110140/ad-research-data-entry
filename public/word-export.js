function effectiveBodyDate(record) {
  const measured = [record.height_cm, record.weight_kg].some(value => value != null && value !== '');
  return record.body_date || (measured ? record.cog_date : '') || '';
}

(() => {
  'use strict';
  function word() {
    if (!window.docx) throw new Error('Word 组件未加载');
    return window.docx;
  }
  const text = value => value === null || value === undefined || value === '' ? '—' : String(value);
  function paragraph(value, options = {}) {
    const { Paragraph, TextRun } = word();
    return new Paragraph({ children: [new TextRun({ text: text(value), ...options })] });
  }
  function makeTable(headers, rows) {
    const { Table, TableRow, TableCell, WidthType } = word();
    function makeRow(values, header = false) {
      return new TableRow({ tableHeader: header, cantSplit: true, children: values.map(value => new TableCell({
        shading: header ? { fill: 'E2F0ED' } : undefined,
        margins: { top: 80, bottom: 80, left: 110, right: 110 },
        children: Array.isArray(value) ? value : String(text(value)).split(/\r?\n/).map(line => paragraph(line || ' ', { bold: header }))
      })) });
    }
    return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [makeRow(headers, true), ...rows.map(row => makeRow(row))] });
  }
  function title(value, level) {
    const { Paragraph, HeadingLevel } = word();
    return new Paragraph({ text: value, heading: HeadingLevel[level] });
  }
  async function imageCell(source) {
    if (typeof source !== 'string' || (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(source) && !source.startsWith('/api/images?file='))) throw new Error('图片地址无效');
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取影像');
    const file = await response.blob();
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 335 / bitmap.width, 280 / bitmap.height);
      let data = new Uint8Array(await file.arrayBuffer());
      let type = file.type === 'image/jpeg' ? 'jpg' : 'png';
      if (!['image/png', 'image/jpeg'].includes(file.type)) {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        const converted = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!converted) throw new Error('无法转换图片');
        data = new Uint8Array(await converted.arrayBuffer());
        type = 'png';
      }
      const { Paragraph, ImageRun } = word();
      return new Paragraph({ children: [new ImageRun({ type, data, transformation: { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) } })] });
    } finally { bitmap.close(); }
  }
  async function save(children, name) {
    const { Document, Packer } = word();
    const documentFile = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(documentFile);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${name}_${new Date().toISOString().slice(0, 10)}.docx`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  window.downloadScreeningWord = async records => {
    const rows = records.map(record => [record.name, record.caseNo, record.examDate, record.reason]);
    await save([title('PET 病例核查表', 'TITLE'), paragraph(`共 ${rows.length} 条记录`), makeTable(['姓名', '病历号', 'PET 检查时间', '排除说明'], rows)], 'PET病例核查表');
  };
  window.downloadWordReport = async (hospital, adni, images, deid) => {
    const children = [title('AD 研究病例表格', 'TITLE')];
    if (!hospital.length && !adni.length) throw new Error('当前没有可导出的病例');
    for (const record of hospital) {
      const studyId = text(record.study_id);
      children.push(title(`本院病例 ${studyId}`, 'HEADING_1'), makeTable(['字段', '记录'], [
        ...(!deid ? [['姓名 / 登记号', record.name]] : []), ['研究编号', record.study_id], ['基线日期', record.baseline_date], ['年龄', record.age], ['性别', record.sex],
        ['临床 / 生物学分期', `${text(record.clinical_final)} / ${text(record.bio_final)}`], ['CDR / 认知评估日期', record.cog_date], ['CDR 全局评分', record.cdr_global],
        ['身高（cm）', record.height_cm], ['体重（kg）', record.weight_kg], ['身高体重测量日期', effectiveBodyDate(record)],
        ...(record.mmse_date && record.moca_date && record.mmse_date !== record.moca_date
          ? [['MMSE 评估日期', record.mmse_date], ['MoCA 评估日期', record.moca_date]]
          : [['MMSE / MoCA 评估日期', record.mmse_date || record.moca_date]]), ['MMSE 总分', record.mmse], ['MoCA 总分', record.moca]
      ]));
      const attached = images.get(record._uid) || [];
      const rows = [];
      for (const attachment of attached) {
        try {
          rows.push([[paragraph(attachment.category), paragraph(attachment.date), paragraph(attachment.note)], [await imageCell(attachment.dataUrl)]]);
        } catch { throw new Error(`研究编号 ${studyId} 有影像无法读取，请重试`); }
      }
      if (rows.length) children.push(title('影像资料', 'HEADING_2'), makeTable(['影像信息', '图片'], rows));
    }
    if (adni.length) children.push(title('ADNI 记录', 'HEADING_1'), makeTable(['受试者编号', '临床分期', '生物学分期'], adni.map(record => [record.adni_id, record.clinical_final, record.bio_final])));
    await save(children, deid ? 'AD研究病例表格_脱敏' : 'AD研究病例表格_含影像');
  };
})();
