// Shared helpers and the template model.

export const G = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};

export const PAGE_SIZES = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
export const FONTS = [
  ['Arial, Helvetica, sans-serif', 'Arial'],
  ['Verdana, Geneva, sans-serif', 'Verdana'],
  ['Tahoma, Geneva, sans-serif', 'Tahoma'],
  ['"Trebuchet MS", sans-serif', 'Trebuchet MS'],
  ['Georgia, serif', 'Georgia'],
  ['"Times New Roman", Times, serif', 'Times New Roman'],
  ['"Courier New", Courier, monospace', 'Courier New'],
];
export const PX_PER_MM = 96 / 25.4;

const hasOwn = Object.prototype.hasOwnProperty;

/** Deep copy of JSON data. "__proto__" keys are dropped so templates can never alter prototypes. */
export const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o), (k, v) => (k === '__proto__' ? undefined : v)));

/** Reads a dotted path from data, following OWN properties only ({{constructor}} or {{__proto__}} resolve to nothing). */
export const get = (obj, path) => String(path).split('.').reduce((o, k) => (o != null && typeof o === 'object' && hasOwn.call(o, k) ? o[k] : undefined), obj);

/** Resolves an editor path such as "header.rows.0.columns.1" inside the template. */
export const resolve = (t, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? +k : k]), t);

export const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export const kebab = (s) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
export const num = (v, def) => (Number.isFinite(+v) && v !== '' && v !== null ? +v : def);

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else if (k === 'html') el.innerHTML = v; // only ever used with library-controlled markup (icons)
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

/**
 * Accepts only URLs that are safe for an <img>: http(s), blob:, relative paths and data: images.
 * Anything else (javascript:, data:text/html, file:, ...) returns ''.
 */
export function safeURL(src) {
  const s = String(src ?? '').trim();
  if (!s) return '';
  if (/^data:/i.test(s)) return /^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml)[;,]/i.test(s) ? s : '';
  // eslint-disable-next-line no-control-regex
  const scheme = s.replace(/[\u0000- ]/g, '').match(/^([a-z][a-z0-9+.-]*):/i);
  if (scheme) return /^(https?|blob)$/i.test(scheme[1]) ? s : '';
  return s;
}

const nfCache = {};
const nf = (locale, opts) => {
  const k = locale + JSON.stringify(opts);
  return nfCache[k] || (nfCache[k] = new Intl.NumberFormat(locale, opts));
};

export function parseDate(v) {
  if (v instanceof Date) return v;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00') : new Date(v);
  return isNaN(d) ? null : d;
}

export function formatValue(v, fmt, ctx) {
  if (v == null || v === '') return '';
  try {
    switch (fmt) {
      case 'currency': return nf(ctx.locale, { style: 'currency', currency: ctx.currency }).format(+v);
      case 'number': return nf(ctx.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+v);
      case 'integer': return nf(ctx.locale, { maximumFractionDigits: 0 }).format(+v);
      case 'percent': return nf(ctx.locale, { maximumFractionDigits: 2 }).format(+v) + '%';
      case 'date': {
        const d = parseDate(v);
        return d ? d.toLocaleDateString(ctx.locale) : String(v);
      }
    }
  } catch { /* fall back to plain text */ }
  return typeof v === 'object' ? '' : String(v);
}

/** Built-in variables: {{page}}, {{pages}}, {{date}}, {{time}}. Data fields win over date/time. */
export function interpolate(str, data, ctx) {
  if (str == null) return '';
  return String(str).replace(/\{\{\s*([\w.$]+)\s*\}\}/g, (m, k) => {
    if (k === 'page') return ctx.page ?? 1;
    if (k === 'pages') return ctx.pages ?? 1;
    const v = get(data, k);
    if (v != null && typeof v !== 'object') return String(v);
    if (k === 'date') return ctx.now.toLocaleDateString(ctx.locale);
    if (k === 'time') return ctx.now.toLocaleTimeString(ctx.locale, { hour: '2-digit', minute: '2-digit' });
    return '';
  });
}

/** Loads a script once (with Subresource Integrity when a hash is given). */
export function loadScript(url, globalName, integrity) {
  if (G[globalName]) return Promise.resolve(G[globalName]);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = url;
    if (integrity) { s.integrity = integrity; s.crossOrigin = 'anonymous'; }
    s.referrerPolicy = 'no-referrer';
    s.onload = () => res(G[globalName]);
    s.onerror = () => rej(new Error('Could not load ' + url));
    document.head.appendChild(s);
  });
}

export function waitImages(rootEl) {
  return Promise.all([...rootEl.querySelectorAll('img')].map((img) =>
    img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })));
}

export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ------------------------------------------------------------------ template model
const col = (width, align, blocks, valign = 'middle') => ({ width, align, valign, blocks });
const text = (value, extra) => Object.assign({ type: 'text', value }, extra);

export function defaultTemplate() {
  return {
    version: 1,
    page: { size: 'A4', orientation: 'portrait', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
    font: { family: FONTS[0][0], size: 10, color: '#111111' },
    header: {
      enabled: true, height: 26, gap: 4, border: true, borderColor: '#374151', firstPageOnly: false,
      rows: [{
        columns: [
          col(22, 'left', [{ type: 'image', src: '{{company.logo}}', height: 18 }]),
          col(56, 'center', [
            text('{{company.name}}', { fontSize: 13, bold: true, autoShrink: true }),
            text('{{company.address}}', { fontSize: 8, autoShrink: true }),
            text('{{company.taxId}} · {{company.phone}}', { fontSize: 8 }),
          ]),
          col(22, 'right', [
            text('{{date}} {{time}}', { fontSize: 7.5 }),
            text('{{page}} / {{pages}}', { fontSize: 7.5, bold: true }),
          ]),
        ],
      }],
    },
    footer: {
      enabled: true, height: 7, gap: 3, border: true, borderColor: '#9ca3af',
      rows: [{
        columns: [
          col(70, 'left', [text('{{company.name}}', { fontSize: 7, color: '#4b5563' })], 'bottom'),
          col(30, 'right', [text('{{page}}/{{pages}}', { fontSize: 7, color: '#4b5563' })], 'bottom'),
        ],
      }],
    },
    body: [],
  };
}

export const LABEL_DEFAULTS = { enabled: false, source: '', columns: 3, rows: 7, width: 63.5, height: 38.1, gapX: 2.5, gapY: 0, skip: 0, outline: true, elements: [] };

export function normalize(input) {
  const d = defaultTemplate();
  const t = input ? clone(input) : d;
  t.page = Object.assign({}, d.page, t.page);
  t.page.margins = Object.assign({}, d.page.margins, t.page.margins);
  t.font = Object.assign({}, d.font, t.font);
  for (const s of ['header', 'footer']) {
    t[s] = Object.assign({ enabled: false, height: 20, gap: 3, border: false, borderColor: '#9ca3af', rows: [] }, t[s] || {});
    if (!Array.isArray(t[s].rows)) t[s].rows = [];
    t[s].rows.forEach((r) => { if (!Array.isArray(r.columns)) r.columns = []; r.columns.forEach((c) => { if (!Array.isArray(c.blocks)) c.blocks = []; }); });
  }
  if (!Array.isArray(t.body)) t.body = [];
  if (!Array.isArray(t.floating)) t.floating = [];
  if (t.labels) {
    t.labels = Object.assign({}, LABEL_DEFAULTS, t.labels);
    if (!Array.isArray(t.labels.elements)) t.labels.elements = [];
  }
  return t;
}

/** Merges templates: top-level keys of later parts override earlier ones. */
export function compose(...parts) {
  const out = {};
  for (const p of parts) {
    if (p) for (const [k, v] of Object.entries(p)) if (v !== undefined && k !== '__proto__') out[k] = clone(v);
  }
  return normalize(out);
}

export function pageDims(page) {
  if (page.size === 'custom') return { w: clamp(num(page.width, 210), 10, 5000), h: clamp(num(page.height, 297), 10, 5000) };
  const [w, hh] = PAGE_SIZES[page.size] || PAGE_SIZES.A4;
  return page.orientation === 'landscape' ? { w: hh, h: w } : { w, h: hh };
}

/** Visible table columns with their width as a percentage of the table. */
export function visibleColumns(b) {
  const cols = (b.columns || []).map((c, j) => ({ c, j })).filter((x) => x.c.visible !== false);
  const total = cols.reduce((s, x) => s + (+x.c.width || 10), 0) || 1;
  cols.forEach((x) => { x.w = ((+x.c.width || 10) / total) * 100; });
  return cols;
}

/** Rows of a table/label source; never throws. */
export const listOf = (data, source) => { const v = get(data, source); return Array.isArray(v) ? v : []; };
