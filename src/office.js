// Excel (.xlsx) and Word (.docx) exports, written from the template (not from the screen),
// so the files stay editable: real tables, numbers, formulas, page fields.

import { normalize, interpolate, formatValue, get, listOf, pageDims, parseDate, visibleColumns, safeURL, round } from './util.js';
import { richToRuns, richToText, safeColor } from './richtext.js';
import { barcodeSVG, qrSVG } from './codes.js';
import { zip } from './zip.js';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// eslint-disable-next-line no-control-regex
const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function context(t, opts) {
  return { locale: opts.locale || 'en-US', currency: opts.currency || 'USD', now: opts.now || new Date(), page: 1, pages: 1, baseSize: t.font.size };
}

const plainText = (b, data, ctx) => interpolate(b.rich ? richToText(b.value) : b.value, data, ctx);

let colorCtx;
/** Any CSS color -> "RRGGBB" ('' when invalid). */
function hex(c) {
  const s = safeColor(c || '');
  if (!s) return '';
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.slice(1).toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return s.slice(1).split('').map((d) => d + d).join('').toUpperCase();
  if (typeof document === 'undefined') return '';
  colorCtx = colorCtx || document.createElement('canvas').getContext('2d');
  colorCtx.fillStyle = '#000000';
  colorCtx.fillStyle = s;
  const v = colorCtx.fillStyle;
  if (v[0] === '#') return v.slice(1).toUpperCase();
  const m = v.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('').toUpperCase() : '';
}

const firstFont = (family) => String(family || 'Arial').split(',')[0].replace(/["']/g, '').trim() || 'Arial';

// ------------------------------------------------------------------ images (rasterised to PNG)
function loadImage(src) {
  return new Promise((res) => {
    const img = new Image();
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

/** Draws an image into a PNG. Returns { bytes, w, h } or null (missing or cross-origin image). */
async function rasterize(src, maxPx = 1600, size) {
  const img = await loadImage(src);
  if (!img) return null;
  let w = (size && size[0]) || img.naturalWidth || 300, hh = (size && size[1]) || img.naturalHeight || 150;
  const k = Math.min(1, maxPx / Math.max(w, hh));
  w = Math.max(1, Math.round(w * k)); hh = Math.max(1, Math.round(hh * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  c.getContext('2d').drawImage(img, 0, 0, w, hh);
  try {
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h: hh };
  } catch {
    return null; // tainted canvas (cross-origin image without CORS)
  }
}

const svgDataURL = (svg, w, hh) => {
  svg.setAttribute('width', w); svg.setAttribute('height', hh);
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
};

/** PNG + size in mm for image, barcode and QR blocks. */
async function blockImage(b, data, ctx) {
  try {
    if (b.type === 'image') {
      const src = safeURL(interpolate(b.src, data, ctx));
      if (!src) return null;
      const r = await rasterize(src);
      if (!r) return null;
      const hMM = +b.height || 15;
      return { bytes: r.bytes, wMM: (hMM * r.w) / r.h, hMM };
    }
    if (b.type === 'qrcode') {
      const v = interpolate(b.value, data, ctx);
      if (!v) return null;
      const svg = qrSVG(v, { ecc: b.ecc, color: safeColor(b.color) || '#000000' });
      const s = +b.size || 25;
      const r = await rasterize(svgDataURL(svg, 600, 600), 600, [600, 600]);
      return r && { bytes: r.bytes, wMM: s, hMM: s };
    }
    if (b.type === 'barcode') {
      const v = interpolate(b.value, data, ctx);
      if (!v) return null;
      const res = barcodeSVG(v, b.format, { color: safeColor(b.color) || '#000000' });
      const mw = +b.moduleWidth || 0.33, hMM = +b.height || 15;
      const wMM = res.modules * mw;
      const r = await rasterize(svgDataURL(res.svg, res.modules * 4, Math.round(hMM * 12)), 2400, [res.modules * 4, Math.round(hMM * 12)]);
      return r && { bytes: r.bytes, wMM, hMM, caption: b.showText !== false ? res.text : '' };
    }
  } catch { /* invalid code value: skipped */ }
  return null;
}

// ================================================================== Excel
const PAPER = { Letter: 1, Legal: 5, A3: 8, A4: 9, A5: 11 };
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

function currencyFormat(locale, currency) {
  try {
    const parts = new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(1234.5);
    const ci = parts.findIndex((p) => p.type === 'currency');
    const ii = parts.findIndex((p) => p.type === 'integer');
    const sym = `"${String(parts[ci].value).replace(/"/g, '')}"`;
    const before = ci < ii;
    const gap = parts[before ? ci + 1 : ci - 1];
    const sp = gap && gap.type === 'literal' ? ' ' : '';
    return before ? `${sym}${sp}#,##0.00` : `#,##0.00${sp}${sym}`;
  } catch {
    return '#,##0.00';
  }
}

class XlsxStyles {
  constructor(ctx) {
    this.fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.numFmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.keys = { '': 0 };
    this.cache = {};
    this.currency = currencyFormat(ctx.locale, ctx.currency);
  }
  _idx(list, xml) { let i = list.indexOf(xml); if (i < 0) { list.push(xml); i = list.length - 1; } return i; }
  get({ fmt = '', bold = false, size = 11, color = '', fill = '', border = '', align = '', wrap = false } = {}) {
    const key = JSON.stringify([fmt, bold, size, color, fill, border, align, wrap]);
    if (key in this.cache) return this.cache[key];
    const font = this._idx(this.fonts, `<font>${bold ? '<b/>' : ''}<sz val="${size}"/>${color ? `<color rgb="FF${color}"/>` : ''}<name val="Calibri"/></font>`);
    const fillId = fill ? this._idx(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const bd = border === 'bottom' ? '<border><left/><right/><top/><bottom style="thin"><color rgb="FF9CA3AF"/></bottom><diagonal/></border>'
      : border === 'top' ? '<border><left/><right/><top style="medium"><color rgb="FF374151"/></top><bottom/><diagonal/></border>'
        : border === 'all' ? '<border><left style="thin"><color rgb="FF9CA3AF"/></left><right style="thin"><color rgb="FF9CA3AF"/></right><top style="thin"><color rgb="FF9CA3AF"/></top><bottom style="thin"><color rgb="FF9CA3AF"/></bottom><diagonal/></border>'
          : this.borders[0];
    const borderId = this._idx(this.borders, bd);
    let numFmtId = 0;
    if (fmt === 'number') numFmtId = 4;
    else if (fmt === 'integer') numFmtId = 3;
    else if (fmt === 'percent') numFmtId = 10;
    else if (fmt === 'date') numFmtId = 14;
    else if (fmt === 'currency') {
      let i = this.numFmts.indexOf(this.currency);
      if (i < 0) { this.numFmts.push(this.currency); i = this.numFmts.length - 1; }
      numFmtId = 164 + i;
    }
    const al = align || wrap ? `<alignment${align ? ` horizontal="${align}"` : ''}${wrap ? ' wrapText="1" vertical="top"' : ''}/>` : '';
    this.xfs.push(`<xf numFmtId="${numFmtId}" fontId="${font}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`);
    return (this.cache[key] = this.xfs.length - 1);
  }
  xml() {
    return XML_HEAD + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${x(f)}"/>`).join('')}</numFmts>` : '') +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const excelDate = (d) => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EXCEL_EPOCH) / 86400000;
const align = (a) => (a === 'center' || a === 'right' ? a : '');

/** Page header/footer of the template as Excel header codes (&L &C &R, &P = page, &N = pages). */
function excelHeaderFooter(sec, data, ctx) {
  if (!sec || !sec.enabled || !sec.rows.length) return '';
  const cols = sec.rows[0].columns || [];
  const txt = (c) => (c.blocks || []).filter((b) => b.type === 'text').map((b) => {
    const raw = b.rich ? richToText(b.value) : String(b.value ?? '');
    return raw.split(/(\{\{\s*(?:page|pages|date|time)\s*\}\})/).map((part) => {
      const m = part.match(/^\{\{\s*(page|pages|date|time)\s*\}\}$/);
      if (m) return { page: '&P', pages: '&N', date: '&D', time: '&T' }[m[1]];
      return interpolate(part, data, ctx).replace(/&/g, '&&');
    }).join('');
  }).join('\n');
  const slots = cols.length >= 3 ? [['L', cols[0]], ['C', cols[Math.floor(cols.length / 2)]], ['R', cols[cols.length - 1]]]
    : cols.length === 2 ? [['L', cols[0]], ['R', cols[1]]] : cols.length ? [['C', cols[0]]] : [];
  return slots.map(([k, c]) => '&' + k + txt(c)).join('').slice(0, 250);
}

/**
 * Excel workbook (Blob) with the content of the template: titles as merged rows,
 * tables with typed cells (numbers, currency, dates), totals as SUM formulas, page setup and header/footer.
 */
export async function toXLSX(template, data, opts = {}) {
  const t = normalize(template);
  data = data || {};
  const ctx = context(t, opts);
  const st = new XlsxStyles(ctx);
  const rows = [];
  const merges = [];
  const widths = [];
  const tables = t.body.filter((b) => b.type === 'table');
  const span = Math.max(1, ...tables.map((b) => visibleColumns(b).length));
  const fit = (i, len) => { widths[i] = Math.min(60, Math.max(widths[i] || 8, len + 2)); };

  for (const b of t.body) {
    if (b.type === 'text') {
      const s = plainText(b, data, ctx);
      if (!s) continue;
      const big = (b.fontSize || ctx.baseSize) >= 12;
      rows.push({ cells: [{ v: s, s: st.get({ bold: !!b.bold || big, size: big ? 14 : 11, align: align(b.align), wrap: s.length > 60 }) }], ht: s.includes('\n') ? 15 * s.split('\n').length : 0 });
      if (span > 1) merges.push(`A${rows.length}:${colName(span - 1)}${rows.length}`);
    } else if (b.type === 'table') {
      const cols = visibleColumns(b);
      const list = listOf(data, b.source);
      const headFill = hex(b.headerBg) || 'F3F4F6';
      const headColor = hex(b.headerColor);
      rows.push({ cells: cols.map((c, i) => { const l = c.c.label ?? c.c.field; fit(i, String(l).length); return { v: l, s: st.get({ bold: true, fill: headFill, color: headColor, border: 'bottom', align: align(c.c.align) }) }; }) });
      const first = rows.length + 1;
      for (const r of list) {
        rows.push({ cells: cols.map((c, i) => {
          const raw = get(r, c.c.field);
          const f = c.c.format || '';
          const s = st.get({ fmt: f, align: align(c.c.align), bold: !!c.c.bold });
          if (raw == null || raw === '') return { v: '', s };
          if (f === 'date') { const d = parseDate(raw); if (d) { fit(i, 10); return { n: excelDate(d), s }; } }
          if (['number', 'integer', 'currency', 'percent'].includes(f) && Number.isFinite(+raw)) {
            fit(i, formatValue(raw, f, ctx).length);
            return { n: f === 'percent' ? +raw / 100 : +raw, s };
          }
          if (typeof raw === 'number') { fit(i, String(raw).length); return { n: raw, s }; }
          const v = typeof raw === 'object' ? '' : String(raw);
          fit(i, v.length);
          return { v, s };
        }) });
      }
      const last = rows.length;
      if (b.showTotals && list.length) {
        rows.push({ cells: cols.map((c, i) => {
          const s = st.get({ fmt: c.c.format || '', bold: true, border: 'top', align: align(c.c.align) });
          if (c.c.total) {
            const sum = list.reduce((acc, r) => acc + (+get(r, c.c.field) || 0), 0);
            const L = colName(i);
            return { f: `SUM(${L}${first}:${L}${last})`, n: c.c.format === 'percent' ? sum / 100 : sum, s };
          }
          return i === 0 ? { v: b.totalsLabel || opts.totalLabel || 'Total', s } : { v: '', s };
        }) });
      }
      rows.push({ cells: [] });
    }
  }

  const sheetRows = rows.map((r, ri) => {
    const n = ri + 1;
    const cells = r.cells.map((c, ci) => {
      const ref = colName(ci) + n;
      if (c.f) return `<c r="${ref}" s="${c.s}"><f>${x(c.f)}</f><v>${c.n}</v></c>`;
      if (c.n !== undefined) return `<c r="${ref}" s="${c.s}"><v>${c.n}</v></c>`;
      if (c.v === '' || c.v == null) return c.s ? `<c r="${ref}" s="${c.s}"/>` : '';
      return `<c r="${ref}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${x(c.v)}</t></is></c>`;
    }).join('');
    return `<row r="${n}"${r.ht ? ` ht="${r.ht}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');

  const dims = pageDims(t.page);
  const m = t.page.margins;
  const inch = (mm) => round((+mm || 0) / 25.4, 3);
  const hdr = excelHeaderFooter(t.header, data, ctx);
  const ftr = excelHeaderFooter(t.footer, data, ctx);
  const colsXml = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w || 10}" customWidth="1"/>`).join('')}</cols>` : '';
  const sheet = XML_HEAD + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
    colsXml + `<sheetData>${sheetRows}</sheetData>` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` : '') +
    `<pageMargins left="${inch(m.left)}" right="${inch(m.right)}" top="${inch(m.top + (t.header.enabled ? 8 : 0))}" bottom="${inch(m.bottom + (t.footer.enabled ? 8 : 0))}" header="${inch(m.top)}" footer="${inch(m.bottom)}"/>` +
    `<pageSetup${PAPER[t.page.size] ? ` paperSize="${PAPER[t.page.size]}"` : ''} orientation="${dims.w > dims.h ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>` +
    (hdr || ftr ? `<headerFooter>${hdr ? `<oddHeader>${x(hdr)}</oddHeader>` : ''}${ftr ? `<oddFooter>${x(ftr)}</oddFooter>` : ''}</headerFooter>` : '') +
    '</worksheet>';

  const sheetName = x(String(opts.sheetName || 'Report').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  const files = [
    { name: '[Content_Types].xml', data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: XML_HEAD + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: st.xml() },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ];
  return new Blob([await zip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ================================================================== Word
const TW = 1440 / 25.4; // twips per mm
const EMU = 36000; // EMU per mm
const tw = (mm) => Math.round((+mm || 0) * TW);
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const JC = { left: 'left', center: 'center', right: 'right', justify: 'both' };
const BORDER_VAL = { solid: 'single', dashed: 'dashed', dotted: 'dotted' };

class DocxWriter {
  constructor(t, data, ctx) {
    this.t = t; this.data = data; this.ctx = ctx;
    this.media = [];
    this.rels = {};
    this.picId = 1;
    this.font = firstFont(t.font.family);
  }

  rel(part, type, target) {
    const list = (this.rels[part] = this.rels[part] || []);
    const id = 'rId' + (list.length + 10);
    list.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`);
    return id;
  }

  rPr(s) {
    const color = hex(s.color);
    return '<w:rPr>' +
      (s.font ? `<w:rFonts w:ascii="${x(s.font)}" w:hAnsi="${x(s.font)}" w:cs="${x(s.font)}"/>` : '') +
      (s.bold ? '<w:b/>' : '') + (s.italic ? '<w:i/>' : '') + (s.strike ? '<w:strike/>' : '') +
      (color ? `<w:color w:val="${color}"/>` : '') +
      (s.size ? `<w:sz w:val="${Math.round(s.size * 2)}"/><w:szCs w:val="${Math.round(s.size * 2)}"/>` : '') +
      (s.underline ? '<w:u w:val="single"/>' : '') +
      (s.sup ? '<w:vertAlign w:val="superscript"/>' : s.sub ? '<w:vertAlign w:val="subscript"/>' : '') + '</w:rPr>';
  }

  /** Text runs; {{page}} and {{pages}} become Word fields so every page shows its own number. */
  runs(textValue, style, raw) {
    const rp = this.rPr(style);
    if (raw) return String(textValue ?? '').split('\n').map((line, i) => `<w:r>${rp}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`).join('');
    return String(textValue ?? '').split(/(\{\{\s*(?:page|pages)\s*\}\})/).map((part) => {
      const m = part.match(/^\{\{\s*(page|pages)\s*\}\}$/);
      if (m) return `<w:fldSimple w:instr=" ${m[1] === 'page' ? 'PAGE' : 'NUMPAGES'} "><w:r>${rp}<w:t>1</w:t></w:r></w:fldSimple>`;
      const s = interpolate(part, this.data, this.ctx);
      if (!s) return '';
      return s.split('\n').map((line, i) => `<w:r>${rp}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`).join('');
    }).join('');
  }

  pPr({ align, before = 0, after = 0, border, keep } = {}) {
    return '<w:pPr>' + (keep ? '<w:keepNext/>' : '') + (border || '') +
      `<w:spacing w:before="${tw(before)}" w:after="${tw(after)}"/>` +
      (JC[align] ? `<w:jc w:val="${JC[align]}"/>` : '') + '</w:pPr>';
  }

  textParagraphs(b, inherited = {}) {
    const style = {
      font: b.fontFamily ? firstFont(b.fontFamily) : inherited.font,
      size: b.fontSize || inherited.size, bold: b.bold, italic: b.italic, underline: b.underline,
      color: b.color || inherited.color,
    };
    const align = b.align || inherited.align;
    if (!b.rich) return `<w:p>${this.pPr({ align, before: b.spaceBefore, after: b.spaceAfter })}${this.runs(b.value, style)}</w:p>`;
    const paras = richToRuns(b.value);
    return paras.map((runs, i) => `<w:p>${this.pPr({ align, before: i ? 0 : b.spaceBefore, after: i === paras.length - 1 ? b.spaceAfter : 0 })}` +
      runs.map((r) => (r.br ? '<w:r><w:br/></w:r>' : this.runs(r.text, Object.assign({}, style, r, { size: r.size || style.size, color: r.color || style.color })))).join('') + '</w:p>').join('');
  }

  async image(part, b) {
    const img = await blockImage(b, this.data, this.ctx);
    if (!img) return '';
    const name = `image${this.media.length + 1}.png`;
    this.media.push({ name: 'word/media/' + name, data: img.bytes });
    const rid = this.rel(part, 'image', 'media/' + name);
    const id = this.picId++;
    const cx = Math.round(img.wMM * EMU), cy = Math.round(img.hMM * EMU);
    const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const caption = img.caption ? `<w:r><w:br/></w:r>${this.runs(img.caption, { size: b.fontSize || 8, font: 'Courier New' }, true)}` : '';
    return drawing + caption;
  }

  async block(part, b, inherited) {
    switch (b.type) {
      case 'text': return this.textParagraphs(b, inherited);
      case 'image':
      case 'barcode':
      case 'qrcode': {
        const r = await this.image(part, b);
        return `<w:p>${this.pPr({ align: b.align || inherited.align, before: b.spaceBefore, after: b.spaceAfter })}${r}</w:p>`;
      }
      case 'line': {
        const sz = Math.max(2, Math.round((b.thickness || 0.75) * 8));
        const border = `<w:pBdr><w:bottom w:val="${BORDER_VAL[b.style] || 'single'}" w:sz="${sz}" w:space="0" w:color="${hex(b.color) || '333333'}"/></w:pBdr>`;
        return `<w:p>${this.pPr({ border, before: b.margin ?? 1, after: b.margin ?? 1 })}<w:r><w:rPr><w:sz w:val="2"/></w:rPr></w:r></w:p>`;
      }
      case 'spacer':
        return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${tw(b.height || 5)}" w:lineRule="exact"/></w:pPr></w:p>`;
      case 'pagebreak':
        return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      case 'shape': return this.shape(b);
      case 'table': return this.table(b);
      default: return '';
    }
  }

  shape(b) {
    const stroke = hex(b.borderColor) || '333333';
    const bw = b.borderWidth ?? 0.75;
    const side = (n) => (bw > 0 ? `<w:${n} w:val="${BORDER_VAL[b.borderStyle] || 'single'}" w:sz="${Math.max(2, Math.round(bw * 8))}" w:color="${stroke}"/>` : `<w:${n} w:val="nil"/>`);
    const fill = hex(b.fill);
    const width = b.width ? `<w:tblW w:w="${tw(b.width)}" w:type="dxa"/>` : '<w:tblW w:w="5000" w:type="pct"/>';
    return `<w:tbl><w:tblPr>${width}${b.align && b.width ? `<w:jc w:val="${b.align === 'justify' ? 'left' : b.align}"/>` : ''}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="${tw(b.width || 100)}"/></w:tblGrid>` +
      `<w:tr><w:trPr><w:trHeight w:val="${tw(b.height || 10)}" w:hRule="exact"/></w:trPr><w:tc><w:tcPr><w:tcBorders>${side('top')}${side('left')}${side('bottom')}${side('right')}</w:tcBorders>` +
      (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : '') + '</w:tcPr><w:p/></w:tc></w:tr></w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';
  }

  table(b) {
    const cols = visibleColumns(b);
    if (!cols.length) return '';
    const list = listOf(this.data, b.source);
    const width = this.contentWidth;
    const size = b.fontSize || this.t.font.size;
    const bc = hex(b.borderColor) || '9CA3AF';
    const line = (n, v = 'single', sz = 4, c = bc) => `<w:${n} w:val="${v}" w:sz="${sz}" w:space="0" w:color="${c}"/>`;
    const none = (n) => `<w:${n} w:val="nil"/>`;
    const borders = b.borders === 'none' ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(none).join('')
      : b.borders === 'h' ? none('top') + none('left') + line('bottom') + none('right') + line('insideH') + none('insideV')
        : ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((n) => line(n)).join('');
    const pad = tw(b.padding ?? 1);
    const cell = (c, content, { fill, bold, color, top } = {}) => {
      const f = hex(fill);
      return `<w:tc><w:tcPr><w:tcW w:w="${Math.round((width * c.w) / 100)}" w:type="dxa"/>` +
        (top ? `<w:tcBorders>${line('top', 'single', 8, '374151')}</w:tcBorders>` : '') +
        (f ? `<w:shd w:val="clear" w:color="auto" w:fill="${f}"/>` : '') +
        `</w:tcPr><w:p>${this.pPr({ align: c.c.align })}${content ? this.runs(content, { size: c.c.fontSize || size, bold: bold || c.c.bold, color }, true) : ''}</w:p></w:tc>`;
    };
    let xml = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblBorders>${borders}</w:tblBorders>` +
      `<w:tblCellMar><w:top w:w="${pad}" w:type="dxa"/><w:left w:w="${tw(1.5)}" w:type="dxa"/><w:bottom w:w="${pad}" w:type="dxa"/><w:right w:w="${tw(1.5)}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${Math.round((width * c.w) / 100)}"/>`).join('')}</w:tblGrid>`;
    xml += `<w:tr><w:trPr><w:cantSplit/>${b.repeatHeader !== false ? '<w:tblHeader/>' : ''}</w:trPr>` +
      cols.map((c) => cell(c, c.c.label ?? c.c.field, { fill: b.headerBg, bold: true, color: b.headerColor })).join('') + '</w:tr>';
    const sums = {};
    list.forEach((r, i) => {
      cols.forEach((c) => { if (c.c.total) sums[c.c.field] = (sums[c.c.field] || 0) + (+get(r, c.c.field) || 0); });
      xml += '<w:tr><w:trPr><w:cantSplit/></w:trPr>' + cols.map((c) => cell(c, formatValue(get(r, c.c.field), c.c.format, this.ctx), { fill: b.zebra && i % 2 ? '#F3F4F6' : '' })).join('') + '</w:tr>';
    });
    if (b.showTotals && list.length) {
      xml += '<w:tr><w:trPr><w:cantSplit/></w:trPr>' + cols.map((c, i) => cell(c,
        c.c.total ? formatValue(sums[c.c.field], c.c.format, this.ctx) : i === 0 ? (b.totalsLabel || this.ctx.totalLabel || 'Total') : '', { bold: true, top: true })).join('') + '</w:tr>';
    }
    return xml + `</w:tbl><w:p><w:pPr><w:spacing w:after="${tw(b.spaceAfter || 0)}"/></w:pPr></w:p>`;
  }

  /** Header/footer rows as a borderless table with fixed row heights. */
  async section(part, sec, isHeader) {
    const width = this.contentWidth;
    const rows = sec.rows || [];
    const fixed = rows.reduce((s, r) => s + (+r.height || 0), 0);
    const flex = rows.filter((r) => !r.height).length;
    const auto = flex ? Math.max(3, (sec.height - fixed) / flex) : 0;
    const bc = hex(sec.borderColor) || '9CA3AF';
    const tiny = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';
    let out = '';
    // one table per row: rows may have different column counts and widths
    for (let ri = 0; ri < rows.length; ri++) {
      const cols = rows[ri].columns || [];
      if (!cols.length) continue;
      const total = cols.reduce((s, c) => s + (+c.width || 10), 0) || 1;
      const widths = cols.map((c) => Math.round((width * (+c.width || 10)) / total));
      let cells = '';
      for (let ci = 0; ci < cols.length; ci++) {
        const c = cols[ci];
        let inner = '';
        for (const b of c.blocks || []) inner += await this.block(part, b, { align: c.align, font: this.font });
        cells += `<w:tc><w:tcPr><w:tcW w:w="${widths[ci]}" w:type="dxa"/><w:vAlign w:val="${c.valign === 'top' ? 'top' : c.valign === 'bottom' ? 'bottom' : 'center'}"/></w:tcPr>${inner.endsWith('</w:p>') ? inner : inner + '<w:p/>'}</w:tc>`;
      }
      const edgeRow = isHeader ? ri === rows.length - 1 : ri === 0;
      const edge = sec.border && edgeRow ? `<w:${isHeader ? 'bottom' : 'top'} w:val="single" w:sz="7" w:space="0" w:color="${bc}"/>` : '';
      out += (out ? tiny : '') + `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblBorders>${edge}</w:tblBorders><w:tblCellMar><w:left w:w="${tw(1)}" w:type="dxa"/><w:right w:w="${tw(1)}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
        `<w:tblGrid>${widths.map((v) => `<w:gridCol w:w="${v}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:trHeight w:val="${tw(rows[ri].height || auto)}" w:hRule="exact"/></w:trPr>${cells}</w:tr></w:tbl>`;
    }
    const tag = isHeader ? 'hdr' : 'ftr';
    return XML_HEAD + `<w:${tag} ${NS}>${out}${tiny}</w:${tag}>`;
  }

  relsXml(part) {
    return XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${(this.rels[part] || []).join('')}</Relationships>`;
  }
}

/**
 * Word document (Blob): paper size and margins, header and footer (with PAGE/NUMPAGES fields),
 * texts with their formatting, images, barcodes, QR codes and real Word tables.
 * Free-position elements, labels and watermarks are not exported (use PDF for those).
 */
export async function toDOCX(template, data, opts = {}) {
  const t = normalize(template);
  data = data || {};
  const ctx = Object.assign(context(t, opts), { totalLabel: opts.totalLabel });
  const w = new DocxWriter(t, data, ctx);
  const dims = pageDims(t.page);
  const m = t.page.margins;
  w.contentWidth = tw(dims.w - m.left - m.right);

  let body = '';
  for (const b of t.body) body += await w.block('document', b, { font: w.font });

  const files = [];
  const parts = [];
  let refs = '';
  const hd = t.header, ft = t.footer;
  if (hd.enabled) {
    files.push({ name: 'word/header1.xml', data: await w.section('header1', hd, true) });
    parts.push(['/word/header1.xml', 'header']);
    const id = w.rel('document', 'header', 'header1.xml');
    if (hd.firstPageOnly) {
      files.push({ name: 'word/header2.xml', data: XML_HEAD + `<w:hdr ${NS}><w:p/></w:hdr>` });
      parts.push(['/word/header2.xml', 'header']);
      refs += `<w:headerReference w:type="first" r:id="${id}"/><w:headerReference w:type="default" r:id="${w.rel('document', 'header', 'header2.xml')}"/>`;
    } else refs += `<w:headerReference w:type="default" r:id="${id}"/>`;
  }
  if (ft.enabled) {
    files.push({ name: 'word/footer1.xml', data: await w.section('footer1', ft, false) });
    parts.push(['/word/footer1.xml', 'footer']);
    refs += `<w:footerReference w:type="default" r:id="${w.rel('document', 'footer', 'footer1.xml')}"/>`;
    if (hd.enabled && hd.firstPageOnly) refs += `<w:footerReference w:type="first" r:id="${w.rel('document', 'footer', 'footer1.xml')}"/>`;
  }
  w.rel('document', 'styles', 'styles.xml');
  const top = m.top + (hd.enabled ? hd.height + (hd.gap || 0) : 0);
  const bottom = m.bottom + (ft.enabled ? ft.height + (ft.gap || 0) : 0);
  const sect = `<w:sectPr>${refs}<w:pgSz w:w="${tw(dims.w)}" w:h="${tw(dims.h)}"${dims.w > dims.h ? ' w:orient="landscape"' : ''}/>` +
    `<w:pgMar w:top="${tw(top)}" w:right="${tw(m.right)}" w:bottom="${tw(bottom)}" w:left="${tw(m.left)}" w:header="${tw(m.top)}" w:footer="${tw(m.bottom)}" w:gutter="0"/>` +
    (hd.enabled && hd.firstPageOnly ? '<w:titlePg/>' : '') + '</w:sectPr>';
  const docXml = XML_HEAD + `<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`;

  const color = hex(t.font.color) || '111111';
  const size = Math.round((t.font.size || 10) * 2);
  const styles = XML_HEAD + `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${x(w.font)}" w:hAnsi="${x(w.font)}" w:cs="${x(w.font)}" w:eastAsia="${x(w.font)}"/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';

  files.unshift(
    { name: '[Content_Types].xml', data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      parts.map(([p, k]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${k}+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: docXml },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/_rels/document.xml.rels', data: w.relsXml('document') });
  for (const p of ['header1', 'footer1']) if (w.rels[p]) files.push({ name: `word/_rels/${p}.xml.rels`, data: w.relsXml(p) });
  files.push(...w.media);
  return new Blob([await zip(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
