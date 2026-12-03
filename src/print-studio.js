/*!
 * PrintStudio v0.2.0
 * Visual print-layout editor: what you see on screen is exactly what comes out of the printer.
 * https://github.com/andrefmsouza/print-studio
 * MIT License
 */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) define([], factory);
  else if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrintStudio = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /*
   * Principles
   *  - The template is JSON. HTML, PDF and PNG are just outputs generated from it.
   *  - Everything is measured in physical units (mm for sizes, pt for fonts).
   *  - Pagination is done by the library, not by the browser's print engine.
   *  - Screen, print, PDF, PNG and HTML output all go through the SAME renderer.
   *
   * No required dependencies and no stylesheet to import (styles are injected on first use).
   * html2canvas and jsPDF are lazy-loaded only for PDF/PNG export.
   */

  const G = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};

  // ------------------------------------------------------------------ constants
  const PAGE_SIZES = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
  const SIZE_LABELS = { A4: 'A4', A3: 'A3', A5: 'A5', Letter: 'Letter', Legal: 'Legal', custom: 'Custom' };
  const FONTS = [
    ['Arial, Helvetica, sans-serif', 'Arial'],
    ['Verdana, Geneva, sans-serif', 'Verdana'],
    ['Tahoma, Geneva, sans-serif', 'Tahoma'],
    ['"Trebuchet MS", sans-serif', 'Trebuchet MS'],
    ['Georgia, serif', 'Georgia'],
    ['"Times New Roman", Times, serif', 'Times New Roman'],
    ['"Courier New", Courier, monospace', 'Courier New'],
  ];
  const PX_PER_MM = 96 / 25.4;
  const BLOCK_LABELS = { text: 'Text', image: 'Image', line: 'Divider', spacer: 'Spacer', table: 'Table', pagebreak: 'Page break' };
  const SECTION_LABELS = { page: 'Page', header: 'Header', footer: 'Footer', body: 'Content' };

  /** Theme keys -> CSS custom properties. Any other key becomes --ps-<kebab-case-key>. */
  const THEME_VARS = {
    primary: '--ps-primary', primaryText: '--ps-primary-text', primarySoft: '--ps-primary-soft',
    background: '--ps-bg', panel: '--ps-panel', border: '--ps-border', inputBorder: '--ps-input-border',
    text: '--ps-text', muted: '--ps-muted', viewer: '--ps-viewer', radius: '--ps-radius',
    modalRadius: '--ps-modal-radius', font: '--ps-font', overlay: '--ps-overlay', danger: '--ps-danger',
    selection: '--ps-selection',
  };

  const config = {
    /** Default theme applied to every editor (see THEME_VARS). */
    theme: {},
    /** Global UI-string overrides, keyed by the English text. */
    labels: {},
    /** Default UI language (must be registered with addLocale, 'en' is built in). */
    lang: 'en',
    libs: {
      html2canvas: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
      jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    },
  };

  /** UI translations, keyed by language. Each one maps the English text to the translated text. */
  const locales = { en: {} };

  function makeTr(dict) {
    return (s, vars) => {
      let out = (dict && dict[s]) || s;
      if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
      return out;
    };
  }

  // ------------------------------------------------------------------ document CSS (screen + print + exported HTML)
  const DOC_CSS = `
.ps-page{position:relative;box-sizing:border-box;background:#fff;overflow:hidden;display:flex;flex-direction:column;line-height:1.25;text-align:left;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.ps-page *,.ps-page *::before,.ps-page *::after{box-sizing:border-box}
.ps-section{flex:none;display:flex;flex-direction:column;overflow:hidden}
.ps-row{display:flex;flex:1 1 auto;min-height:0}
.ps-col{flex:none;display:flex;flex-direction:column;min-width:0;overflow:hidden;padding:0 1mm}
.ps-col.v-top{justify-content:flex-start}.ps-col.v-middle{justify-content:center}.ps-col.v-bottom{justify-content:flex-end}
.ps-body{flex:1 1 auto;min-height:0;overflow:hidden}
.ps-text{white-space:pre-wrap;overflow-wrap:anywhere}
.ps-text.ps-shrink{white-space:nowrap;overflow:hidden}
.ps-image{overflow:hidden;line-height:0;flex:none}
.ps-image img{height:100%;max-width:100%;object-fit:contain;display:inline-block}
.ps-spacer,.ps-line{flex:none}
.ps-table{width:100%;border-collapse:collapse;table-layout:fixed}
.ps-table th,.ps-table td{padding:var(--ps-pad,1mm) 1.5mm;vertical-align:top;overflow-wrap:anywhere;text-align:left}
.ps-table th{font-weight:700}
.ps-table.nowrap th,.ps-table.nowrap td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ps-table.b-all th,.ps-table.b-all td{border:0.2mm solid var(--ps-bc,#9ca3af)}
.ps-table.b-h th,.ps-table.b-h td{border-bottom:0.2mm solid var(--ps-bc,#9ca3af)}
.ps-table.zebra tbody tr:nth-child(even):not(.ps-total) td{background:#f3f4f6}
.ps-table tr.ps-total td{font-weight:700;border-top:0.4mm solid #374151}
.ps-pb{height:0;position:relative}
`;

  // ------------------------------------------------------------------ editor + viewer CSS
  // Everything is driven by --ps-* custom properties, and the <style> tag is inserted at the
  // START of <head>, so any host stylesheet with the same specificity wins.
  const UI_CSS = `
.ps-sizer{margin:0 auto;position:relative}
.ps-pages{display:flex;flex-direction:column;align-items:center;gap:6mm;width:max-content;transform-origin:0 0;position:absolute;left:0;top:0}
.ps-pages .ps-page{box-shadow:0 1px 3px rgba(0,0,0,.18),0 4px 14px rgba(0,0,0,.08)}
.ps-root{--ps-primary:#2563eb;--ps-primary-text:#fff;--ps-primary-soft:color-mix(in srgb,var(--ps-primary) 14%,#fff);--ps-bg:#fff;--ps-panel:#fafafa;--ps-border:#e2e8f0;--ps-input-border:#cbd5e1;--ps-text:#0f172a;--ps-muted:#64748b;--ps-viewer:#e5e9ef;--ps-radius:6px;--ps-modal-radius:10px;--ps-font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--ps-overlay:rgba(15,23,42,.55);--ps-danger:#b91c1c;--ps-selection:var(--ps-primary)}
.ps-editing [data-path]{cursor:pointer}
.ps-editing .ps-section{outline:1px dashed #cbd5e1;outline-offset:-1px;position:relative}
.ps-editing .ps-row{position:relative}
.ps-editing [data-path]:hover{outline:1px dashed var(--ps-selection);outline-offset:-1px}
.ps-editing .ps-selected,.ps-editing .ps-selected:hover{outline:2px solid var(--ps-selection);outline-offset:-2px}
.ps-editing .ps-inline,.ps-editing .ps-inline:hover{outline:2px solid var(--ps-selection);outline-offset:1px;cursor:text;background:rgba(255,255,255,.9)}
.ps-editing [draggable=true]{cursor:grab}
.ps-editing .ps-dragging{opacity:.4}
.ps-ph{display:flex;align-items:center;justify-content:center;min-height:6mm;height:100%;border:1px dashed #cbd5e1;color:#94a3b8;font:8pt system-ui,sans-serif;line-height:1.2}
.ps-editing .ps-pb::after{content:attr(data-label);position:absolute;left:0;right:0;top:-1px;border-top:1px dashed #f59e0b;color:#b45309;font:7pt system-ui,sans-serif;text-align:right}
.ps-handle{position:absolute;z-index:3;opacity:0;background:var(--ps-selection);transition:opacity .12s}
.ps-editing .ps-section:hover>.ps-handle,.ps-editing .ps-row:hover>.ps-handle,.ps-handle.active{opacity:.75}
.ps-handle-s{left:0;right:0;bottom:0;height:1.4mm;cursor:ns-resize}
.ps-handle-n{left:0;right:0;top:0;height:1.4mm;cursor:ns-resize}
.ps-handle-col{top:0;bottom:0;width:1.4mm;margin-left:-0.7mm;cursor:ew-resize}
.ps-drop{position:absolute;z-index:6;pointer-events:none;background:var(--ps-selection);border-radius:2px}
.ps-drop.inside{background:color-mix(in srgb,var(--ps-selection) 12%,transparent);outline:2px dashed var(--ps-selection)}
.ps-tip{position:fixed;z-index:2147483647;pointer-events:none;background:#111827;color:#fff;font:12px system-ui,sans-serif;padding:3px 7px;border-radius:4px;white-space:nowrap}
.ps-root{font:var(--ps-font);color:var(--ps-text)}
.ps-overlay{position:fixed;inset:0;z-index:2147483000;background:var(--ps-overlay);display:flex;align-items:center;justify-content:center}
.ps-modal{width:min(1600px,calc(100vw - 24px));height:calc(100vh - 24px);background:var(--ps-bg);border-radius:var(--ps-modal-radius);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35);position:relative}
.ps-embedded{height:100%;min-height:480px}
.ps-embedded .ps-modal{width:100%;height:100%;box-shadow:none;border:1px solid var(--ps-border)}
.ps-top{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--ps-border);flex-wrap:wrap}
.ps-title{font-weight:600;font-size:1.08em;margin-right:6px}
.ps-group{display:flex;align-items:center;gap:2px}
.ps-status{color:var(--ps-muted);font-size:.92em}
.ps-spacer{flex:1}
.ps-zoom-val{min-width:44px;text-align:center;font-variant-numeric:tabular-nums}
.ps-main{flex:1;display:flex;min-height:0}
.ps-left{width:290px;flex:none;border-right:1px solid var(--ps-border);overflow:auto;background:var(--ps-panel)}
.ps-right{width:300px;flex:none;border-left:1px solid var(--ps-border);overflow:auto;background:var(--ps-panel)}
.ps-viewer{flex:1;overflow:auto;background:var(--ps-viewer);padding:24px;position:relative}
.ps-btn{font:inherit;border:1px solid var(--ps-input-border);background:var(--ps-bg);color:var(--ps-text);border-radius:var(--ps-radius);padding:5px 10px;cursor:pointer;line-height:1.2;white-space:nowrap}
.ps-btn:hover:not(:disabled){filter:brightness(.95)}
.ps-btn:disabled{opacity:.45;cursor:default}
.ps-btn-primary{background:var(--ps-primary);border-color:var(--ps-primary);color:var(--ps-primary-text)}
.ps-btn-primary:hover:not(:disabled){filter:brightness(.9)}
.ps-btn-danger{color:var(--ps-danger);border-color:color-mix(in srgb,var(--ps-danger) 30%,#fff)}
.ps-btn-sm{padding:3px 8px;font-size:.92em}
.ps-btn.on{background:var(--ps-primary-soft);border-color:var(--ps-primary);color:var(--ps-primary)}
.ps-btn[draggable=true]{cursor:grab}
.ps-tabs{display:flex;border-bottom:1px solid var(--ps-border);background:var(--ps-bg);position:sticky;top:0;z-index:1}
.ps-tab{flex:1;font:inherit;font-size:.92em;border:0;background:none;padding:10px 4px;cursor:pointer;color:var(--ps-muted);border-bottom:2px solid transparent}
.ps-tab.active{color:var(--ps-primary);border-bottom-color:var(--ps-primary);font-weight:600}
.ps-panel{padding:12px;display:flex;flex-direction:column;gap:10px}
.ps-h{font-size:.85em;text-transform:uppercase;letter-spacing:.04em;color:var(--ps-muted);font-weight:600;margin-top:6px}
.ps-field{display:flex;flex-direction:column;gap:4px}
.ps-label{font-size:.92em}
.ps-field input[type=text],.ps-field input[type=number],.ps-field select,.ps-field textarea,.ps-select{font:inherit;border:1px solid var(--ps-input-border);border-radius:var(--ps-radius);padding:5px 7px;background:var(--ps-bg);width:100%;box-sizing:border-box;color:var(--ps-text)}
.ps-field textarea{resize:vertical;min-height:54px}
.ps-field input[type=color]{width:44px;height:28px;border:1px solid var(--ps-input-border);border-radius:var(--ps-radius);padding:2px;background:var(--ps-bg)}
.ps-unit{display:flex;align-items:center;gap:6px}
.ps-unit span{color:var(--ps-muted);font-size:.92em}
.ps-stepper{display:flex;gap:4px;align-items:center}
.ps-stepper input{width:70px!important}
.ps-check{display:flex;gap:8px;align-items:flex-start;font-size:.92em;cursor:pointer}
.ps-check input{margin-top:2px;accent-color:var(--ps-primary)}
.ps-seg{display:flex;flex-wrap:wrap;gap:2px}
.ps-seg .ps-btn{padding:4px 8px;font-size:.92em}
.ps-grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ps-btn-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.ps-actions{display:flex;gap:4px;flex-wrap:wrap}
.ps-tree{display:flex;flex-direction:column;border:1px solid var(--ps-border);border-radius:var(--ps-radius);background:var(--ps-bg);overflow:hidden}
.ps-tree-item{padding:5px 8px;cursor:pointer;font-size:.92em;border-bottom:1px solid var(--ps-border);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ps-tree-item:last-child{border-bottom:0}
.ps-tree-item:hover{background:var(--ps-panel)}
.ps-tree-item.active{background:var(--ps-primary-soft);color:var(--ps-primary)}
.ps-tree-item .k{color:var(--ps-muted);margin-right:4px}
.ps-crumbs{font-size:.92em;color:var(--ps-muted);display:flex;flex-wrap:wrap;gap:2px}
.ps-crumbs a{color:var(--ps-primary);cursor:pointer;text-decoration:none}
.ps-crumbs a:hover{text-decoration:underline}
.ps-kind{font-size:1.15em;font-weight:600}
.ps-muted{color:var(--ps-muted);font-size:.92em}
.ps-lock{background:#fef3c7;color:#92400e;border-radius:var(--ps-radius);padding:8px 10px;font-size:.92em}
.ps-empty{padding:24px 16px;color:var(--ps-muted)}
.ps-empty b{color:var(--ps-text)}
.ps-empty p{margin:6px 0 0;font-size:.92em}
.ps-cols-list{display:flex;flex-direction:column;gap:2px}
.ps-col-item{display:flex;align-items:center;gap:6px;font-size:.92em;padding:3px 4px;border-radius:4px}
.ps-col-item a{flex:1;cursor:pointer}
.ps-col-item small{color:var(--ps-muted)}
.ps-toolbar{position:absolute;z-index:5;display:flex;align-items:center;gap:2px;padding:3px;background:var(--ps-bg);border:1px solid var(--ps-border);border-radius:calc(var(--ps-radius) + 2px);box-shadow:0 4px 14px rgba(0,0,0,.15);font:var(--ps-font);color:var(--ps-text)}
.ps-toolbar .ps-btn{padding:3px 7px;border-color:transparent;display:inline-flex;align-items:center;gap:3px}
.ps-toolbar .ps-btn.on{border-color:var(--ps-primary)}
.ps-toolbar .sep{width:1px;align-self:stretch;background:var(--ps-border);margin:0 2px}
.ps-toolbar .val{min-width:34px;text-align:center;font-variant-numeric:tabular-nums;font-size:.92em}
.ps-menu{position:absolute;top:100%;right:0;margin-top:4px;background:var(--ps-bg);border:1px solid var(--ps-border);border-radius:var(--ps-radius);box-shadow:0 6px 20px rgba(0,0,0,.15);max-height:240px;overflow:auto;min-width:200px;padding:4px}
.ps-menu div{padding:4px 8px;border-radius:4px;cursor:pointer;font-size:.92em;white-space:nowrap}
.ps-menu div:hover{background:var(--ps-primary-soft)}
@media (max-width:1100px){.ps-left{width:240px}.ps-right{width:250px}}
`;

  // ------------------------------------------------------------------ utilities
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const get = (obj, path) => String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const resolve = (t, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? +k : k]), t);
  const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const kebab = (s) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

  function h(tag, attrs, ...kids) {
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
        else if (k === 'html') el.innerHTML = v;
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

  const svg = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="${d}"/></svg>`;
  const ICONS = {
    left: svg('M2 3h12M2 6.5h8M2 10h12M2 13.5h8'),
    center: svg('M2 3h12M4 6.5h8M2 10h12M4 13.5h8'),
    right: svg('M2 3h12M6 6.5h8M2 10h12M6 13.5h8'),
    edit: svg('M10.5 2.5l3 3L6 13H3v-3z'),
  };

  let cssInjected = false;
  function injectCSS() {
    if (cssInjected || typeof document === 'undefined') return;
    cssInjected = true;
    document.head.prepend(h('style', { 'data-print-studio': '' }, DOC_CSS + UI_CSS));
  }

  function applyTheme(el, theme) {
    for (const [k, v] of Object.entries(theme || {})) {
      if (v != null && v !== '') el.style.setProperty(THEME_VARS[k] || '--ps-' + kebab(k), v);
    }
  }

  const nfCache = {};
  const nf = (locale, opts) => {
    const k = locale + JSON.stringify(opts);
    return nfCache[k] || (nfCache[k] = new Intl.NumberFormat(locale, opts));
  };

  function formatValue(v, fmt, ctx) {
    if (v == null || v === '') return '';
    try {
      switch (fmt) {
        case 'currency': return nf(ctx.locale, { style: 'currency', currency: ctx.currency }).format(+v);
        case 'number': return nf(ctx.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+v);
        case 'integer': return nf(ctx.locale, { maximumFractionDigits: 0 }).format(+v);
        case 'percent': return nf(ctx.locale, { maximumFractionDigits: 2 }).format(+v) + '%';
        case 'date': {
          const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00') : new Date(v);
          return isNaN(d) ? String(v) : d.toLocaleDateString(ctx.locale);
        }
      }
    } catch { /* fall back to plain text */ }
    return String(v);
  }

  /** Built-in variables: {{page}}, {{pages}}, {{date}}, {{time}}. Data fields win over date/time. */
  function interpolate(str, data, ctx) {
    if (str == null) return '';
    return String(str).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => {
      if (k === 'page') return ctx.page ?? 1;
      if (k === 'pages') return ctx.pages ?? 1;
      const v = get(data, k);
      if (v != null && typeof v !== 'object') return String(v);
      if (k === 'date') return ctx.now.toLocaleDateString(ctx.locale);
      if (k === 'time') return ctx.now.toLocaleTimeString(ctx.locale, { hour: '2-digit', minute: '2-digit' });
      return '';
    });
  }

  function loadScript(url, globalName) {
    if (get(G, globalName)) return Promise.resolve(get(G, globalName));
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => res(get(G, globalName));
      s.onerror = () => rej(new Error('Could not load ' + url));
      document.head.appendChild(s);
    });
  }

  function waitImages(rootEl) {
    return Promise.all([...rootEl.querySelectorAll('img')].map((img) =>
      img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })));
  }

  function download(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ------------------------------------------------------------------ template model
  const col = (width, align, blocks, valign = 'middle') => ({ width, align, valign, blocks });
  const text = (value, extra) => Object.assign({ type: 'text', value }, extra);

  function defaultTemplate() {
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

  function normalize(input) {
    const d = defaultTemplate();
    const t = input ? clone(input) : d;
    t.page = Object.assign({}, d.page, t.page);
    t.page.margins = Object.assign({}, d.page.margins, t.page.margins);
    t.font = Object.assign({}, d.font, t.font);
    for (const s of ['header', 'footer']) {
      t[s] = Object.assign({ enabled: false, height: 20, gap: 3, border: false, borderColor: '#9ca3af', rows: [] }, t[s] || {});
    }
    t.body = t.body || [];
    return t;
  }

  /** Merges templates: top-level keys of later parts override earlier ones. */
  function compose(...parts) {
    const out = {};
    for (const p of parts) if (p) for (const [k, v] of Object.entries(p)) if (v !== undefined) out[k] = clone(v);
    return normalize(out);
  }

  function pageDims(page) {
    if (page.size === 'custom') return { w: +page.width || 210, h: +page.height || 297 };
    const [w, hh] = PAGE_SIZES[page.size] || PAGE_SIZES.A4;
    return page.orientation === 'landscape' ? { w: hh, h: w } : { w, h: hh };
  }

  // ------------------------------------------------------------------ renderer
  function applyTextStyle(el, b) {
    Object.assign(el.style, {
      fontSize: b.fontSize ? b.fontSize + 'pt' : '',
      fontWeight: b.bold ? '700' : '',
      fontStyle: b.italic ? 'italic' : '',
      textDecoration: b.underline ? 'underline' : '',
      color: b.color || '',
      textAlign: b.align || '',
      fontFamily: b.fontFamily || '',
    });
  }

  /** Spacing and fine positioning. Offsets move the block visually without pushing its neighbours. */
  function applyBox(el, b) {
    if (b.spaceBefore) el.style.marginTop = b.spaceBefore + 'mm';
    if (b.spaceAfter) el.style.marginBottom = b.spaceAfter + 'mm';
    if (b.offsetX || b.offsetY) {
      el.style.position = 'relative';
      el.style.left = (b.offsetX || 0) + 'mm';
      el.style.top = (b.offsetY || 0) + 'mm';
    }
  }

  function renderBlock(b, path, data, ctx) {
    let el;
    switch (b.type) {
      case 'text': {
        el = h('div', { class: 'ps-text' + (b.autoShrink ? ' ps-shrink' : '') });
        applyTextStyle(el, b);
        if (b.autoShrink) el.dataset.pt = b.fontSize || ctx.baseSize;
        const s = interpolate(b.value, data, ctx);
        if (s) el.textContent = s;
        else if (ctx.editing) el.append(h('div', { class: 'ps-ph' }, ctx.tr('Empty text')));
        break;
      }
      case 'image': {
        const src = interpolate(b.src, data, ctx);
        el = h('div', { class: 'ps-image', style: { height: (b.height || 15) + 'mm', textAlign: b.align || '' } },
          src ? h('img', { src, alt: '' }) : ctx.editing ? h('div', { class: 'ps-ph' }, ctx.tr('Image')) : null);
        break;
      }
      case 'line':
        el = h('div', { class: 'ps-line', style: { borderTop: `${b.thickness || 0.75}pt ${b.style || 'solid'} ${b.color || '#333'}`, margin: `${b.margin ?? 1}mm 0` } });
        break;
      case 'spacer':
        el = h('div', { class: 'ps-spacer', style: { height: (b.height || 5) + 'mm' } });
        break;
      default:
        el = h('div');
    }
    applyBox(el, b);
    el.classList.add('ps-block');
    el.dataset.path = path;
    return el;
  }

  function visibleColumns(b) {
    const cols = (b.columns || []).map((c, j) => ({ c, j })).filter((x) => x.c.visible !== false);
    const total = cols.reduce((s, x) => s + (+x.c.width || 10), 0) || 1;
    cols.forEach((x) => { x.w = ((+x.c.width || 10) / total) * 100; });
    return cols;
  }

  function tableShell(b, cols, path, withHead) {
    const table = h('table', {
      class: ['ps-table', 'b-' + (b.borders || 'all'), b.zebra ? 'zebra' : '', b.wrap === false ? 'nowrap' : ''].join(' '),
      style: { fontSize: b.fontSize ? b.fontSize + 'pt' : '' },
    }, h('colgroup', null, cols.map((x) => h('col', { style: { width: x.w + '%' } }))));
    table.style.setProperty('--ps-pad', (b.padding ?? 1) + 'mm');
    if (b.borderColor) table.style.setProperty('--ps-bc', b.borderColor);
    if (withHead) {
      table.append(h('thead', null, h('tr', null, cols.map((x) => h('th', {
        'data-path': `${path}.columns.${x.j}`,
        style: { textAlign: x.c.align || '', fontSize: x.c.fontSize ? x.c.fontSize + 'pt' : '', background: b.headerBg || '', color: b.headerColor || '' },
      }, x.c.label ?? x.c.field)))));
    }
    const tbody = h('tbody');
    table.append(tbody);
    const wrap = h('div', { class: 'ps-block ps-table-wrap', 'data-path': path }, table);
    applyBox(wrap, b);
    return { wrap, tbody };
  }

  function tableRow(b, cols, path, row, ctx, isTotal) {
    return h('tr', { class: isTotal ? 'ps-total' : null }, cols.map((x, i) => {
      let v;
      if (isTotal) v = x.c.total ? formatValue(row[x.c.field], x.c.format, ctx) : i === 0 ? (b.totalsLabel || ctx.tr('Total')) : '';
      else v = formatValue(get(row, x.c.field), x.c.format, ctx);
      return h('td', {
        'data-path': `${path}.columns.${x.j}`,
        style: { textAlign: x.c.align || '', fontSize: x.c.fontSize ? x.c.fontSize + 'pt' : '', fontWeight: x.c.bold ? '700' : '' },
      }, v);
    }));
  }

  function buildShell(t, dims, idx) {
    const m = t.page.margins;
    const body = h('div', { class: 'ps-body', 'data-path': 'body' });
    const el = h('div', {
      class: 'ps-page',
      style: {
        width: dims.w + 'mm', height: dims.h + 'mm',
        padding: `${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm`,
        fontFamily: t.font.family, fontSize: t.font.size + 'pt', color: t.font.color,
      },
    });
    let header = null, footer = null;
    const hd = t.header, ft = t.footer;
    if (hd.enabled && !(hd.firstPageOnly && idx > 0)) {
      header = h('div', { class: 'ps-section ps-header', 'data-path': 'header', style: {
        height: hd.height + 'mm', marginBottom: (hd.gap || 0) + 'mm',
        borderBottom: hd.border ? `0.3mm solid ${hd.borderColor || '#374151'}` : '',
      } });
      el.append(header);
    }
    el.append(body);
    if (ft.enabled) {
      footer = h('div', { class: 'ps-section ps-footer', 'data-path': 'footer', style: {
        height: ft.height + 'mm', marginTop: (ft.gap || 0) + 'mm',
        borderTop: ft.border ? `0.3mm solid ${ft.borderColor || '#9ca3af'}` : '',
      } });
      el.append(footer);
    }
    return { el, body, header, footer };
  }

  function fillSection(el, sec, name, data, ctx) {
    (sec.rows || []).forEach((row, ri) => {
      const cols = row.columns || [];
      const total = cols.reduce((s, c) => s + (+c.width || 10), 0) || 1;
      const rowEl = h('div', { class: 'ps-row', 'data-path': `${name}.rows.${ri}` });
      if (row.height) Object.assign(rowEl.style, { flex: 'none', height: row.height + 'mm' });
      cols.forEach((c, ci) => {
        const cp = `${name}.rows.${ri}.columns.${ci}`;
        const colEl = h('div', {
          class: 'ps-col v-' + (c.valign || 'middle'), 'data-path': cp,
          style: { width: ((+c.width || 10) / total) * 100 + '%', textAlign: c.align || 'left' },
        });
        (c.blocks || []).forEach((b, bi) => colEl.append(renderBlock(b, `${cp}.blocks.${bi}`, data, ctx)));
        if (!(c.blocks || []).length && ctx.editing) colEl.append(h('div', { class: 'ps-ph' }, ctx.tr('Empty column')));
        rowEl.append(colEl);
      });
      el.append(rowEl);
    });
  }

  function shrinkAll(rootEl) {
    rootEl.querySelectorAll('.ps-shrink').forEach((el) => {
      let pt = +el.dataset.pt || 10;
      let guard = 0;
      while (el.scrollWidth > el.clientWidth + 0.5 && pt > 4 && guard++ < 120) {
        pt = round(pt - 0.25);
        el.style.fontSize = pt + 'pt';
      }
    });
  }

  function rendererContext(t, opts) {
    const dict = Object.assign({}, locales[opts.lang || config.lang], config.labels, opts.labels);
    return {
      locale: opts.locale || 'en-US', currency: opts.currency || 'USD', editing: !!opts.editing,
      now: opts.now || new Date(), baseSize: t.font.size, tr: makeTr(dict),
    };
  }

  /**
   * Renders the paginated document into `container`.
   * The container must be attached to the DOM and must NOT be scaled (measurement uses the real layout).
   * Returns { pages, dims }.
   */
  function renderDocument(template, data, container, opts = {}) {
    injectCSS();
    data = data || {};
    const t = normalize(template);
    const dims = pageDims(t.page);
    const base = rendererContext(t, opts);
    container.classList.toggle('ps-editing', base.editing);
    const pages = [];
    const newPage = () => { const p = buildShell(t, dims, pages.length); container.append(p.el); pages.push(p); return p; };
    const overflows = (p) => p.body.scrollHeight > p.body.clientHeight + 0.5;
    let page = newPage();

    const place = (el) => {
      page.body.append(el);
      if (overflows(page) && page.body.children.length > 1) { el.remove(); page = newPage(); page.body.append(el); }
    };

    t.body.forEach((b, i) => {
      const path = 'body.' + i;
      if (b.type === 'pagebreak') {
        page.body.append(h('div', { class: 'ps-block ps-pb', 'data-path': path, 'data-label': base.tr('Page break') }));
        page = newPage();
        return;
      }
      if (b.type !== 'table') { place(renderBlock(b, path, data, base)); return; }

      const rows = get(data, b.source);
      const list = Array.isArray(rows) ? rows : [];
      const cols = visibleColumns(b);
      let shell = tableShell(b, cols, path, true);
      place(shell.wrap);

      const addRow = (tr) => {
        shell.tbody.append(tr);
        if (!overflows(page)) return;
        tr.remove();
        if (!shell.tbody.children.length && page.body.children.length > 1) {
          // not even one row fits under the table header: move the whole table to the next page
          shell.wrap.remove(); page = newPage(); page.body.append(shell.wrap);
        } else if (shell.tbody.children.length) {
          page = newPage();
          shell = tableShell(b, cols, path, b.repeatHeader !== false);
          page.body.append(shell.wrap);
        }
        shell.tbody.append(tr);
      };

      const sums = {};
      list.forEach((r) => {
        cols.forEach((x) => { if (x.c.total) sums[x.c.field] = (sums[x.c.field] || 0) + (+get(r, x.c.field) || 0); });
        addRow(tableRow(b, cols, path, r, base, false));
      });
      if (!list.length && base.editing) {
        shell.tbody.append(h('tr', null, h('td', { colspan: cols.length || 1, style: { color: '#94a3b8', textAlign: 'center' } }, base.tr('No data in "{source}"', { source: b.source }))));
      }
      if (b.showTotals && list.length) addRow(tableRow(b, cols, path, sums, base, true));
    });

    const n = pages.length;
    pages.forEach((p, idx) => {
      const ctx = Object.assign({}, base, { page: idx + 1, pages: n });
      if (p.header) fillSection(p.header, t.header, 'header', data, ctx);
      if (p.footer) fillSection(p.footer, t.footer, 'footer', data, ctx);
    });
    shrinkAll(container);
    return { pages: n, dims };
  }

  // ------------------------------------------------------------------ outputs: HTML, viewer, print, PDF, PNG
  function offscreenHost() {
    injectCSS();
    const host = h('div', { style: { position: 'absolute', left: '-30000px', top: '0' } });
    document.body.append(host);
    return host;
  }

  /**
   * Builds the paginated, measured HTML, ready to show on screen or hand to another component.
   * opts.includeStyles (default true): prepend a <style> with the CSS it needs (all .ps- prefixed).
   * opts.standalone: return a complete HTML document, ready to print (@page set to the exact size).
   * opts.meta: return { html, css, pages, dims } instead of a string.
   */
  function toHTML(template, data, opts = {}) {
    const host = offscreenHost();
    try {
      const res = renderDocument(template, data, host, Object.assign({}, opts, { editing: false }));
      const pagesHtml = host.innerHTML;
      const { w, h: hh } = res.dims;
      let html;
      if (opts.standalone) {
        html = `<!doctype html><html><head><meta charset="utf-8"><title>${String(opts.title || '').replace(/</g, '&lt;')}</title><style>${DOC_CSS}
@page{size:${w}mm ${hh}mm;margin:0}
html,body{margin:0;padding:0;background:#fff}
.ps-page{break-after:page;page-break-after:always}
.ps-page:last-child{break-after:auto;page-break-after:auto}
@media screen{body{background:#e5e9ef;padding:16px;display:flex;flex-direction:column;align-items:center;gap:6mm}.ps-page{box-shadow:0 1px 4px rgba(0,0,0,.2)}}
</style></head><body>${pagesHtml}</body></html>`;
      } else {
        html = (opts.includeStyles === false ? '' : `<style>${DOC_CSS}</style>`) +
          `<div class="ps-document" style="display:flex;flex-direction:column;align-items:center;gap:6mm">${pagesHtml}</div>`;
      }
      return opts.meta ? { html, css: DOC_CSS, pages: res.pages, dims: res.dims } : html;
    } finally {
      host.remove();
    }
  }

  /**
   * Read-only viewer: renders the pages inside `el`, scaled to fit its width.
   * opts.scale: 'fit' (default) or a number. opts.maxScale (default 1).
   */
  function viewer(el, template, data, opts = {}) {
    injectCSS();
    const pages = h('div', { class: 'ps-pages' });
    const sizer = h('div', { class: 'ps-sizer' }, pages);
    el.replaceChildren(sizer);
    let info;
    const fit = () => {
      const pw = pages.offsetWidth || 1;
      const z = opts.scale && opts.scale !== 'fit' ? opts.scale : Math.min(opts.maxScale || 1, (el.clientWidth - (opts.padding ?? 0)) / pw);
      pages.style.transform = `scale(${z})`;
      sizer.style.width = pw * z + 'px';
      sizer.style.height = pages.offsetHeight * z + 'px';
    };
    const update = (t = template, d = data) => {
      template = t; data = d;
      pages.style.transform = '';
      pages.replaceChildren();
      info = renderDocument(t, d, pages, Object.assign({}, opts, { editing: false }));
      fit();
      return info;
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(el);
    return {
      update, fit,
      get pages() { return info.pages; },
      toHTML: (o) => toHTML(template, data, Object.assign({}, opts, o)),
      destroy() { if (ro) ro.disconnect(); el.replaceChildren(); },
    };
  }

  async function print(template, data, opts = {}) {
    const html = toHTML(template, data, Object.assign({}, opts, { standalone: true }));
    const iframe = h('iframe', { style: { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' } });
    document.body.append(iframe);
    const doc = iframe.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();
    await waitImages(doc.body);
    await new Promise((r) => setTimeout(r, 50));
    const win = iframe.contentWindow;
    win.addEventListener('afterprint', () => setTimeout(() => iframe.remove(), 500), { once: true });
    setTimeout(() => iframe.isConnected && iframe.remove(), 120000);
    win.focus();
    win.print();
  }

  async function toCanvases(template, data, opts = {}) {
    const html2canvas = await loadScript(config.libs.html2canvas, 'html2canvas');
    const host = offscreenHost();
    try {
      const { dims } = renderDocument(template, data, host, Object.assign({}, opts, { editing: false }));
      await waitImages(host);
      const scale = (opts.dpi || 200) / 96;
      const canvases = [];
      for (const pageEl of host.querySelectorAll('.ps-page')) {
        canvases.push(await html2canvas(pageEl, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false }));
      }
      return { canvases, dims };
    } finally {
      host.remove();
    }
  }

  /** One image Blob per page. */
  async function toImages(template, data, opts = {}) {
    const { canvases } = await toCanvases(template, data, opts);
    return Promise.all(canvases.map((c) => new Promise((r) => c.toBlob(r, opts.type || 'image/png'))));
  }

  /** PDF Blob with the exact physical page size. */
  async function toPDF(template, data, opts = {}) {
    await loadScript(config.libs.jspdf, 'jspdf');
    const { jsPDF } = G.jspdf;
    const { canvases, dims } = await toCanvases(template, data, Object.assign({ dpi: 200 }, opts));
    const orient = dims.w > dims.h ? 'l' : 'p';
    const pdf = new jsPDF({ orientation: orient, unit: 'mm', format: [dims.w, dims.h], compress: true });
    canvases.forEach((c, i) => {
      if (i) pdf.addPage([dims.w, dims.h], orient);
      pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, dims.w, dims.h, undefined, 'FAST');
    });
    return pdf.output('blob');
  }

  // ------------------------------------------------------------------ editor
  function kindOf(path) {
    const p = path.split('.');
    if (p.length === 1) return p[0] === 'body' ? 'bodyroot' : 'section';
    const prev = p[p.length - 2];
    if (prev === 'rows') return 'row';
    if (prev === 'columns') return p[0] === 'body' ? 'tablecol' : 'column';
    return 'block';
  }

  function parentInfo(path) {
    const p = path.split('.');
    const idx = +p.pop();
    return { base: p.join('.'), idx };
  }

  function flattenVars(obj, prefix = '', depth = 0, out = []) {
    if (!obj || typeof obj !== 'object' || depth > 3) return out;
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) continue;
      const key = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object') flattenVars(v, key, depth + 1, out);
      else out.push(key);
    }
    return out;
  }

  const NEW_BLOCKS = {
    text: (tr) => ({ type: 'text', value: tr('New text') }),
    image: () => ({ type: 'image', src: '', height: 15 }),
    line: () => ({ type: 'line', thickness: 0.75, color: '#333333', style: 'solid', margin: 1 }),
    spacer: () => ({ type: 'spacer', height: 5 }),
    pagebreak: () => ({ type: 'pagebreak' }),
  };
  const BODY_ONLY = new Set(['table', 'pagebreak']);

  class Studio {
    constructor(opts = {}) {
      this.opts = Object.assign({ title: 'Print layout', fileName: 'document', locale: 'en-US', currency: 'USD' }, opts);
      const dict = Object.assign({}, locales[opts.lang || config.lang], config.labels, opts.labels);
      this.tr = makeTr(dict);
      this.renderOpts = { locale: this.opts.locale, currency: this.opts.currency, lang: opts.lang, labels: opts.labels };
      this.disabled = new Set(opts.disable || []);
      this.t = normalize(opts.template);
      this.data = opts.data || {};
      this.tabs = ['page', 'header', 'footer', 'body'].filter((k) => this.can(k) && (!opts.tabs || opts.tabs.includes(k)));
      this.tab = this.tabs[0];
      this.sel = null;
      this.undo = [];
      this.redo = [];
      this.zoom = 'fit';
      this.dirty = false;
      this.editing = null;
      this._build();
      this.render();
      this.renderPanels();
    }

    // ---------- permissions
    /**
     * A permission is denied when it, or any of its prefixes, is listed in `disable`.
     * e.g. disable: ['text'] turns off 'text.color', 'text.fontSize'...; disable: ['variables'] hides variables.
     */
    can(id) {
      if (this.opts.readOnly && !/^(export|zoom)/.test(id)) return false;
      const parts = id.split('.');
      for (let i = 1; i <= parts.length; i++) if (this.disabled.has(parts.slice(0, i).join('.'))) return false;
      return true;
    }

    /** True when the element (or any ancestor) has "locked": true in the template. */
    isLocked(path) {
      const p = path.split('.');
      for (let i = 1; i <= p.length; i++) {
        const o = resolve(this.t, p.slice(0, i).join('.'));
        if (o && !Array.isArray(o) && typeof o === 'object' && o.locked) return true;
      }
      return false;
    }

    canEdit(path) { return this.can(path.split('.')[0]) && !this.isLocked(path); }

    fmtMM(n) { return Number(round(n, 1)).toLocaleString(this.opts.locale); }

    blockLabel(b) {
      if (b.type === 'text') { const s = String(b.value || '').replace(/\s+/g, ' '); return '“' + (s.length > 30 ? s.slice(0, 30) + '…' : s) + '”'; }
      if (b.type === 'table') return this.tr('Table: {source}', { source: b.source });
      return this.tr(BLOCK_LABELS[b.type] || b.type);
    }

    vars() {
      return flattenVars(this.data).filter((k) => !/logo|image/i.test(k)).concat(['page', 'pages', 'date', 'time']);
    }

    // ---------- layout
    _build() {
      injectCSS();
      this.pagesEl = h('div', { class: 'ps-pages' });
      // Pages are always laid out at 100% and only SCALED visually (transform), so line breaks
      // on screen are identical to the printed ones.
      this.sizer = h('div', { class: 'ps-sizer' }, this.pagesEl);
      this.toolbar = h('div', { class: 'ps-toolbar', hidden: true });
      this.dropInd = h('div', { class: 'ps-drop', hidden: true });
      this.viewer = h('div', { class: 'ps-viewer' }, this.sizer, this.toolbar, this.dropInd);
      this.left = h('aside', { class: 'ps-left' });
      this.right = h('aside', { class: 'ps-right' });
      this.top = h('div', { class: 'ps-top' });
      this.tipEl = h('div', { class: 'ps-tip', hidden: true });
      const modal = h('div', { class: 'ps-modal', role: 'dialog', 'aria-label': this.opts.title },
        this.top, h('div', { class: 'ps-main' }, this.tabs.length ? this.left : null, this.viewer, this.opts.readOnly ? null : this.right), this.tipEl);
      const embedded = !!this.opts.container;
      this.el = h('div', { class: 'ps-root ' + (embedded ? 'ps-embedded' : 'ps-overlay') }, modal);
      if (this.opts.className) this.el.className += ' ' + this.opts.className;
      applyTheme(this.el, Object.assign({}, config.theme, this.opts.theme));
      this._buildTop();
      this._bindPreview();
      this._onKey = (e) => this._key(e);
      this._onResize = () => this.zoom === 'fit' && this.applyZoom();
      document.addEventListener('keydown', this._onKey);
      window.addEventListener('resize', this._onResize);
      if (embedded) {
        this.opts.container.replaceChildren(this.el);
      } else {
        this._overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        document.body.append(this.el);
      }
    }

    _buildTop() {
      const tr = this.tr;
      const b = (label, fn, cls = '', title) => h('button', { class: 'ps-btn ' + cls, onclick: fn, title, type: 'button' }, label);
      this.statusEl = h('span', { class: 'ps-status' });
      this.zoomEl = h('span', { class: 'ps-zoom-val' });
      this.undoBtn = b('↶', () => this.undoAct(), '', tr('Undo (Ctrl+Z)'));
      this.redoBtn = b('↷', () => this.redoAct(), '', tr('Redo (Ctrl+Y)'));
      const modal = !this.opts.container;
      this.top.append(
        h('div', { class: 'ps-title' }, this.opts.title),
        this.opts.readOnly ? null : h('div', { class: 'ps-group' }, this.undoBtn, this.redoBtn),
        this.can('zoom') ? h('div', { class: 'ps-group' },
          b('−', () => this.setZoom(-0.1), '', tr('Zoom out')), this.zoomEl, b('+', () => this.setZoom(0.1), '', tr('Zoom in')),
          b(tr('Fit'), () => { this.zoom = 'fit'; this.applyZoom(); }, 'ps-btn-sm', tr('Fit to width'))) : null,
        this.statusEl,
        h('div', { class: 'ps-spacer' }),
        this.opts.onSave && this.can('save') ? (this.saveBtn = b(tr('Save template'), () => this.save())) : null,
        this.can('export.png') ? b(tr('PNG'), (e) => this.exportAct(e.currentTarget, 'png'), '', tr('One image per page')) : null,
        this.can('export.pdf') ? b(tr('PDF'), (e) => this.exportAct(e.currentTarget, 'pdf'), '', tr('PDF with the exact page size')) : null,
        this.can('export.print') ? b(tr('Print'), (e) => this.exportAct(e.currentTarget, 'print'), 'ps-btn-primary') : null,
        modal || this.opts.onClose ? b('✕', () => this.close(), '', tr('Close')) : null);
    }

    _bindPreview() {
      const pe = this.pagesEl;
      pe.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (this.editing && this.editing.el.contains(e.target)) return;
        if (e.target.closest('.ps-handle')) return;
        const n = e.target.closest('[data-path]');
        this._wasSel = !!n && n.dataset.path === this.sel;
        if (n) this.select(n.dataset.path);
      });
      pe.addEventListener('click', (e) => {
        const n = e.target.closest('[data-path]');
        if (n && this._wasSel && !this.editing) this.startInline(n.dataset.path, n);
      });
      pe.addEventListener('dblclick', (e) => {
        const n = e.target.closest('[data-path]');
        if (n && !this.editing) this.startInline(n.dataset.path, n);
      });
      // drag and drop
      pe.addEventListener('dragstart', (e) => {
        const el = e.target.closest && e.target.closest('[draggable="true"]');
        if (!el || !pe.contains(el)) return;
        const path = el.dataset.path;
        this._drag = { path, kind: kindOf(path), type: (resolve(this.t, path) || {}).type };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'print-studio');
        this._dragEl = el;
        requestAnimationFrame(() => el.classList.add('ps-dragging'));
      });
      this.viewer.addEventListener('dragover', (e) => {
        if (!this._drag) return;
        const drop = this._computeDrop(e);
        if (drop) { e.preventDefault(); e.dataTransfer.dropEffect = this._drag.isNew ? 'copy' : 'move'; this._showDrop(drop); }
        else this.dropInd.hidden = true;
      });
      this.viewer.addEventListener('dragleave', (e) => { if (!this.viewer.contains(e.relatedTarget)) this.dropInd.hidden = true; });
      this.viewer.addEventListener('drop', (e) => {
        if (!this._drag) return;
        e.preventDefault();
        const drop = this._computeDrop(e);
        const drag = this._drag;
        this._endDrag();
        if (drop) this._applyDrop(drag, drop);
      });
      this._onDragEnd = () => this._endDrag();
      document.addEventListener('dragend', this._onDragEnd);
    }

    _key(e) {
      if (this.opts.container && !this.el.contains(document.activeElement) && document.activeElement !== document.body) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (typing) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redoAct() : this.undoAct(); return; }
      if (mod && k.toLowerCase() === 'y') { e.preventDefault(); this.redoAct(); return; }
      if (!this.sel) return;
      const kind = kindOf(this.sel);
      if ((k === 'Delete' || k === 'Backspace') && ['block', 'column', 'row'].includes(kind) && this.can('structure') && this.canEdit(this.sel)) {
        e.preventDefault(); this.remove(this.sel);
      } else if (k === 'Escape') {
        this.select(null);
      } else if (k === 'Enter' && kind === 'block') {
        const el = this.pagesEl.querySelector(`[data-path="${this.sel}"]`);
        if (el) { e.preventDefault(); this.startInline(this.sel, el); }
      } else if (/^Arrow/.test(k) && kind === 'block' && this.can('position') && this.canEdit(this.sel)) {
        // fine positioning: arrows = 0.5 mm; Shift + arrows = 2 mm
        e.preventDefault();
        const b = resolve(this.t, this.sel);
        const step = e.shiftKey ? 2 : 0.5;
        const axis = k === 'ArrowUp' || k === 'ArrowDown' ? 'offsetY' : 'offsetX';
        const dir = k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : 1;
        this.change(() => { b[axis] = round((b[axis] || 0) + dir * step, 2) || undefined; }, { key: 'nudge:' + this.sel, panels: true });
      }
    }

    // ---------- state
    change(fn, { key, panels = false, silent = false } = {}) {
      const now = Date.now();
      if (!(key && key === this._lastKey && now - this._lastTime < 1200)) {
        this.undo.push(JSON.stringify(this.t));
        if (this.undo.length > 150) this.undo.shift();
        this.redo = [];
      }
      this._lastKey = key; this._lastTime = now;
      fn(this.t);
      this.dirty = true;
      this._updateUndo();
      if (this.opts.onChange) this.opts.onChange(this.t);
      if (!silent) this._schedule(panels);
    }

    _schedule(panels) {
      this._needPanels = this._needPanels || panels;
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = null;
        if (this.editing) return;
        this.render();
        if (this._needPanels) this.renderPanels();
        this._needPanels = false;
      });
    }

    _updateUndo() { this.undoBtn.disabled = !this.undo.length; this.redoBtn.disabled = !this.redo.length; }

    _restore(json) {
      this.t = JSON.parse(json);
      if (this.sel && resolve(this.t, this.sel) === undefined) this.sel = null;
      this._lastKey = null;
      this.render(); this.renderPanels();
    }
    undoAct() { if (!this.undo.length) return; this.redo.push(JSON.stringify(this.t)); this._restore(this.undo.pop()); }
    redoAct() { if (!this.redo.length) return; this.undo.push(JSON.stringify(this.t)); this._restore(this.redo.pop()); }

    // ---------- render
    render() {
      const st = this.viewer.scrollTop, sl = this.viewer.scrollLeft;
      this.pagesEl.style.transform = '';
      this.pagesEl.replaceChildren();
      this.info = renderDocument(this.t, this.data, this.pagesEl, Object.assign({ editing: !this.opts.readOnly }, this.renderOpts));
      this._decorate();
      this.applyZoom();
      this.highlight();
      const d = this.info.dims, p = this.t.page;
      this.statusEl.textContent = [
        this.tr(this.info.pages > 1 ? '{n} pages' : '{n} page', { n: this.info.pages }),
        `${this.tr(SIZE_LABELS[p.size] || p.size)} ${this.tr(d.w > d.h ? 'landscape' : 'portrait')}`,
        `${this.fmtMM(d.w)} × ${this.fmtMM(d.h)} mm`,
      ].join(' · ');
      this._updateUndo();
      this.viewer.scrollTop = st; this.viewer.scrollLeft = sl;
      this.renderToolbar();
    }

    /** Marks what can be dragged and adds the resize handles (editor screen only, never exported). */
    _decorate() {
      if (this.opts.readOnly) return;
      const pe = this.pagesEl;
      if (this.can('dragdrop') && this.can('structure')) {
        pe.querySelectorAll('.ps-block[data-path], .ps-header .ps-col, .ps-footer .ps-col').forEach((el) => {
          if (this.canEdit(el.dataset.path) && !el.classList.contains('ps-pb')) el.setAttribute('draggable', 'true');
        });
        if (this.can('table.columns')) pe.querySelectorAll('th[data-path]').forEach((el) => { if (this.canEdit(el.dataset.path)) el.setAttribute('draggable', 'true'); });
      }
      if (!this.can('resize')) return;
      for (const name of ['header', 'footer']) {
        if (!this.canEdit(name) || !this.can(name + '.size')) continue;
        pe.querySelectorAll('.ps-' + name).forEach((sec) => {
          const hd = h('div', { class: 'ps-handle ' + (name === 'header' ? 'ps-handle-s' : 'ps-handle-n'), title: this.tr('Drag to change the height') });
          hd.addEventListener('pointerdown', (e) => this._resizeSection(e, name));
          sec.append(hd);
        });
      }
      if (this.can('layout')) {
        pe.querySelectorAll('.ps-row').forEach((rowEl) => {
          const rp = rowEl.dataset.path;
          if (!this.canEdit(rp)) return;
          const cols = [...rowEl.children].filter((c) => c.classList.contains('ps-col'));
          let acc = 0;
          cols.forEach((c, i) => {
            acc += parseFloat(c.style.width);
            if (i === cols.length - 1) return;
            const hd = h('div', { class: 'ps-handle ps-handle-col', style: { left: acc + '%' }, title: this.tr('Drag to change the column widths') });
            hd.addEventListener('pointerdown', (e) => this._resizeCols(e, rp, i, rowEl, hd));
            rowEl.append(hd);
          });
        });
      }
    }

    applyZoom() {
      const d = (this.info && this.info.dims) || pageDims(this.t.page);
      let z = this.zoom === 'fit' ? Math.min(1.6, (this.viewer.clientWidth - 56) / (d.w * PX_PER_MM)) : this.zoom;
      z = clamp(z || 1, 0.2, 3);
      this.currentZoom = z;
      this.pagesEl.style.transform = `scale(${z})`;
      this.sizer.style.width = this.pagesEl.offsetWidth * z + 'px';
      this.sizer.style.height = this.pagesEl.offsetHeight * z + 'px';
      this.zoomEl.textContent = Math.round(z * 100) + '%';
      this.positionToolbar();
    }

    setZoom(delta) { this.zoom = round(clamp((this.currentZoom || 1) + delta, 0.2, 3)); this.applyZoom(); }

    highlight() {
      this.pagesEl.querySelectorAll('.ps-selected').forEach((n) => n.classList.remove('ps-selected'));
      if (this.sel) this.pagesEl.querySelectorAll(`[data-path="${this.sel}"]`).forEach((n) => n.classList.add('ps-selected'));
    }

    select(path) {
      if (this.opts.readOnly) return;
      if (path) {
        const rootName = path.split('.')[0];
        if (!this.can(rootName)) return;
        if (path === 'body') path = null;
        else if (this.tabs.includes(rootName)) this.tab = rootName;
      }
      this.sel = path;
      this.highlight();
      this.renderPanels();
      this.renderToolbar();
    }

    renderPanels() { if (this.tabs.length) this.renderLeft(); if (!this.opts.readOnly) this.renderRight(); }

    // ---------- writing directly on the page
    startInline(path, el) {
      if (this.editing || kindOf(path) !== 'block') return;
      const b = resolve(this.t, path);
      if (!b || b.type !== 'text' || !this.can('text.content') || !this.can('text.inline') || !this.canEdit(path)) return;
      this.pagesEl.querySelectorAll('[draggable="true"]').forEach((n) => n.setAttribute('draggable', 'false'));
      el.classList.remove('ps-shrink');
      applyTextStyle(el, b);
      el.textContent = b.value ?? ''; // raw text, with {{variables}} visible while editing
      el.contentEditable = 'plaintext-only';
      if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
      el.spellcheck = false;
      el.classList.add('ps-inline');
      const sync = () => {
        const v = el.innerText.replace(/\n$/, '');
        this.change(() => { b.value = v; }, { key: 'inline:' + path, silent: true });
        const ta = this.right.querySelector('textarea[data-id="text.content"]');
        if (ta) ta.value = v;
      };
      const onKey = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); el.blur(); }
      };
      const onPaste = (e) => {
        if (el.contentEditable !== 'true') return;
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      };
      const onBlur = () => {
        el.removeEventListener('input', sync);
        el.removeEventListener('keydown', onKey);
        el.removeEventListener('paste', onPaste);
        el.removeEventListener('blur', onBlur);
        el.contentEditable = 'false';
        this.editing = null;
        this._schedule(true);
      };
      el.addEventListener('input', sync);
      el.addEventListener('keydown', onKey);
      el.addEventListener('paste', onPaste);
      el.addEventListener('blur', onBlur);
      this.editing = {
        path, el, b,
        insert: (s) => { el.focus(); document.execCommand('insertText', false, s); },
      };
      el.focus();
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      this.renderToolbar();
    }

    /** Changes properties of the selected text without leaving inline editing. */
    setTextProp(fn) {
      const path = this.sel;
      const b = resolve(this.t, path);
      if (!b) return;
      if (this.editing && this.editing.path === path) {
        this.change(() => fn(b), { silent: true });
        applyTextStyle(this.editing.el, b);
        this.renderToolbar();
        this.renderRight();
      } else {
        this.change(() => fn(b), { panels: true });
      }
    }

    renderToolbar() {
      const tb = this.toolbar;
      const tr = this.tr;
      const s = this.sel;
      const b = s && kindOf(s) === 'block' ? resolve(this.t, s) : null;
      if (!b || b.type !== 'text' || !this.canEdit(s) || !this.can('text') || this.opts.readOnly) { tb.hidden = true; return; }
      const keep = (e) => e.preventDefault(); // keep focus in the text being edited
      const btn = (html, title, fn, on) => h('button', { type: 'button', class: 'ps-btn' + (on ? ' on' : ''), title, html, onmousedown: keep, onclick: fn });
      const sep = () => h('span', { class: 'sep' });
      const size = b.fontSize || this.t.font.size;
      const parts = [];
      if (this.can('text.fontSize')) {
        parts.push(btn('A−', tr('Smaller font'), () => this.setTextProp((x) => { x.fontSize = Math.max(4, round(size - 0.5)); })),
          h('span', { class: 'val' }, size.toLocaleString(this.opts.locale) + 'pt'),
          btn('A+', tr('Larger font'), () => this.setTextProp((x) => { x.fontSize = round(size + 0.5); })), sep());
      }
      if (this.can('text.style')) {
        parts.push(btn(`<b>${tr('B')}</b>`, tr('Bold'), () => this.setTextProp((x) => { x.bold = !x.bold; }), b.bold),
          btn(`<i>${tr('I')}</i>`, tr('Italic'), () => this.setTextProp((x) => { x.italic = !x.italic; }), b.italic),
          btn(`<u>${tr('U')}</u>`, tr('Underline'), () => this.setTextProp((x) => { x.underline = !x.underline; }), b.underline), sep());
      }
      if (this.can('text.align')) {
        for (const [a, t] of [['left', 'Align left'], ['center', 'Center'], ['right', 'Align right']]) {
          parts.push(btn(ICONS[a], tr(t), () => this.setTextProp((x) => { if (x.align === a) delete x.align; else x.align = a; }), b.align === a));
        }
        parts.push(sep());
      }
      if (this.can('text.content') && this.can('text.inline') && !this.editing) {
        parts.push(btn(ICONS.edit + ' ' + tr('Edit'), tr('Edit the text on the page (or double-click it)'), () => {
          const el = this.pagesEl.querySelector(`[data-path="${s}"]`);
          if (el) this.startInline(s, el);
        }));
      }
      if (this.can('variables') && this.can('text.content')) {
        const wrap = h('span', { style: { position: 'relative' } });
        const menu = h('div', { class: 'ps-menu', hidden: true }, this.vars().map((v) => h('div', {
          onmousedown: keep,
          onclick: () => {
            menu.hidden = true;
            if (this.editing) this.editing.insert(`{{${v}}}`);
            else this.setTextProp((x) => { x.value = (x.value || '') + `{{${v}}}`; });
          },
        }, `{{${v}}}`)));
        wrap.append(btn('{ } ' + tr('Variable'), tr('Insert a data field'), () => { menu.hidden = !menu.hidden; }), menu);
        parts.push(wrap);
      }
      while (parts.length && parts[parts.length - 1].className === 'sep') parts.pop();
      tb.replaceChildren(...parts);
      tb.hidden = !parts.length;
      this.positionToolbar();
    }

    positionToolbar() {
      const tb = this.toolbar;
      if (tb.hidden || !this.sel) return;
      const el = this.editing ? this.editing.el : this.pagesEl.querySelector(`[data-path="${this.sel}"]`);
      if (!el) { tb.hidden = true; return; }
      const r = el.getBoundingClientRect(), vr = this.viewer.getBoundingClientRect();
      let top = r.top - vr.top + this.viewer.scrollTop - tb.offsetHeight - 8;
      if (top < this.viewer.scrollTop + 2) top = r.bottom - vr.top + this.viewer.scrollTop + 8;
      const left = clamp(r.left - vr.left + this.viewer.scrollLeft, 4, Math.max(4, this.viewer.scrollWidth - tb.offsetWidth - 4));
      tb.style.top = top + 'px';
      tb.style.left = left + 'px';
    }

    // ---------- resizing with the mouse
    _tip(ev, txt) {
      if (!ev) { this.tipEl.hidden = true; return; }
      this.tipEl.hidden = false;
      this.tipEl.textContent = txt;
      this.tipEl.style.left = ev.clientX + 14 + 'px';
      this.tipEl.style.top = ev.clientY + 14 + 'px';
    }

    _pointerDrag(e, handle, onMove, onUp) {
      e.preventDefault();
      e.stopPropagation();
      handle.classList.add('active');
      handle.setPointerCapture(e.pointerId);
      const up = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        handle.classList.remove('active');
        this._tip(null);
        onUp();
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    }

    _resizeSection(e, name) {
      const start = +this.t[name].height, y0 = e.clientY, z = this.currentZoom, dir = name === 'header' ? 1 : -1;
      const els = [...this.pagesEl.querySelectorAll('.ps-' + name)];
      let val = start;
      this._pointerDrag(e, e.currentTarget, (ev) => {
        val = Math.max(3, round(start + (dir * (ev.clientY - y0)) / (z * PX_PER_MM), 1));
        els.forEach((n) => { n.style.height = val + 'mm'; });
        this._tip(ev, this.tr('Height: {v} mm', { v: this.fmtMM(val) }));
      }, () => { if (val !== start) this.change((t) => { t[name].height = val; }, { panels: true }); });
    }

    _resizeCols(e, rowPath, i, rowEl, handle) {
      const cols = resolve(this.t, rowPath).columns;
      const total = cols.reduce((s, c) => s + (+c.width || 10), 0) || 1;
      const pct = cols.map((c) => ((+c.width || 10) / total) * 100);
      const before = pct.slice(0, i).reduce((s, v) => s + v, 0);
      const a0 = pct[i], b0 = pct[i + 1], x0 = e.clientX, rowW = rowEl.getBoundingClientRect().width;
      const rows = [...this.pagesEl.querySelectorAll(`.ps-row[data-path="${rowPath}"]`)];
      let a = a0;
      this._pointerDrag(e, handle, (ev) => {
        a = clamp(a0 + ((ev.clientX - x0) / rowW) * 100, 3, a0 + b0 - 3);
        rows.forEach((r) => {
          const cs = [...r.children].filter((c) => c.classList.contains('ps-col'));
          cs[i].style.width = a + '%';
          cs[i + 1].style.width = a0 + b0 - a + '%';
          const hs = [...r.children].filter((c) => c.classList.contains('ps-handle-col'));
          if (hs[i]) hs[i].style.left = before + a + '%';
        });
        this._tip(ev, `${this.fmtMM(a)}%  |  ${this.fmtMM(a0 + b0 - a)}%`);
      }, () => {
        if (Math.abs(a - a0) < 0.05) return;
        this.change(() => cols.forEach((c, k) => { c.width = round(k === i ? a : k === i + 1 ? a0 + b0 - a : pct[k], 1); }), { panels: true });
      });
    }

    // ---------- drag and drop
    _endDrag() {
      if (this._dragEl) this._dragEl.classList.remove('ps-dragging');
      this._dragEl = null;
      this._drag = null;
      this.dropInd.hidden = true;
    }

    _computeDrop(e) {
      const d = this._drag;
      let t = e.target.closest && e.target.closest('[data-path]');
      if (!t || !this.pagesEl.contains(t)) return null;
      let tp = t.dataset.path;
      let tk = kindOf(tp);
      if (!this.can(tp.split('.')[0])) return null;

      if (d.kind === 'block') {
        const bodyOnly = BODY_ONLY.has(d.type);
        if (tk === 'tablecol') { t = t.closest('.ps-table-wrap'); tp = t.dataset.path; tk = 'block'; }
        if (tk === 'block') {
          if (tp === d.path) return null;
          const { base, idx } = parentInfo(tp);
          if (bodyOnly && base !== 'body') return null;
          if (this.isLocked(base)) return null;
          const r = t.getBoundingClientRect();
          const after = e.clientY > r.top + r.height / 2;
          return { container: base, index: idx + (after ? 1 : 0), el: t, mode: after ? 'after' : 'before' };
        }
        if (tk === 'column') {
          if (bodyOnly || this.isLocked(tp)) return null;
          return { container: tp + '.blocks', index: resolve(this.t, tp).blocks.length, el: t, mode: 'inside' };
        }
        if (tk === 'bodyroot') return { container: 'body', index: this.t.body.length, el: t, mode: 'inside' };
        return null;
      }
      if (d.kind === 'column') {
        if (tk === 'block') { t = t.closest('.ps-col'); if (!t) return null; tp = t.dataset.path; tk = 'column'; }
        if (tk !== 'column' || tp === d.path || tp.split('.')[0] !== d.path.split('.')[0]) return null;
        const { base, idx } = parentInfo(tp);
        if (this.isLocked(base)) return null;
        const r = t.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        return { container: base, index: idx + (after ? 1 : 0), el: t, mode: after ? 'right' : 'left' };
      }
      if (d.kind === 'tablecol') {
        if (tk !== 'tablecol' || tp === d.path) return null;
        const { base, idx } = parentInfo(tp);
        if (base !== parentInfo(d.path).base) return null;
        const r = t.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        return { container: base, index: idx + (after ? 1 : 0), el: t, mode: after ? 'right' : 'left' };
      }
      return null;
    }

    _showDrop(drop) {
      const r = drop.el.getBoundingClientRect(), vr = this.viewer.getBoundingClientRect();
      const x = r.left - vr.left + this.viewer.scrollLeft, y = r.top - vr.top + this.viewer.scrollTop;
      const s = this.dropInd.style;
      this.dropInd.hidden = false;
      this.dropInd.classList.toggle('inside', drop.mode === 'inside');
      if (drop.mode === 'inside') Object.assign(s, { left: x + 'px', top: y + 'px', width: r.width + 'px', height: r.height + 'px' });
      else if (drop.mode === 'before' || drop.mode === 'after') Object.assign(s, { left: x + 'px', top: (drop.mode === 'before' ? y : y + r.height) - 1.5 + 'px', width: r.width + 'px', height: '3px' });
      else Object.assign(s, { left: (drop.mode === 'left' ? x : x + r.width) - 1.5 + 'px', top: y + 'px', width: '3px', height: r.height + 'px' });
    }

    _applyDrop(drag, drop) {
      if (drag.isNew) {
        const arr = resolve(this.t, drop.container);
        const block = drag.make();
        this.change(() => arr.splice(drop.index, 0, block), { panels: true });
        this.select(`${drop.container}.${drop.index}`);
        return;
      }
      this.moveTo(drag.path, drop.container, drop.index);
    }

    /** Moves an item (block, column or table column) to another position or container. */
    moveTo(srcPath, dstContainer, dstIndex) {
      const src = parentInfo(srcPath);
      const srcArr = resolve(this.t, src.base);
      const dstArr = resolve(this.t, dstContainer);
      if (!srcArr || !dstArr) return;
      if (srcArr === dstArr && src.idx < dstIndex) dstIndex--;
      if (srcArr === dstArr && src.idx === dstIndex) return;
      this.change(() => { const [item] = srcArr.splice(src.idx, 1); dstArr.splice(dstIndex, 0, item); }, { panels: true });
      this.select(`${dstContainer}.${dstIndex}`);
    }

    /** Palette button: click to append, or drag it to an exact spot on the page. */
    paletteBtn(label, type, containerPath, make) {
      make = make || (() => NEW_BLOCKS[type](this.tr));
      const draggable = this.can('dragdrop');
      return h('button', {
        type: 'button', class: 'ps-btn ps-btn-sm', draggable: draggable ? 'true' : null,
        title: draggable ? this.tr('Click to append, or drag it onto the page') : null,
        onclick: () => this.insertBlock(containerPath, make()),
        ondragstart: (e) => {
          this._drag = { isNew: true, kind: 'block', type, make };
          e.dataTransfer.effectAllowed = 'copy';
          e.dataTransfer.setData('text/plain', 'print-studio');
        },
      }, label);
    }

    // ---------- form controls (each one has a permission id)
    field(label, control) { return h('div', { class: 'ps-field' }, h('span', { class: 'ps-label' }, this.tr(label)), control); }

    ctlNum(id, label, value, set, { step = 1, min, max, unit } = {}) {
      if (!this.can(id)) return null;
      const inp = h('input', {
        type: 'number', value: value ?? '', step, min, max, 'data-id': id,
        oninput: (e) => {
          if (e.target.value === '') return;
          const v = parseFloat(e.target.value);
          if (!isNaN(v)) this.change(() => set(v), { key: 'num:' + id + label });
        },
      });
      return this.field(label, unit ? h('div', { class: 'ps-unit' }, inp, h('span', null, unit)) : inp);
    }

    ctlStepper(id, label, value, set, { step = 0.5, min = 4, base, unit = 'pt' } = {}) {
      if (!this.can(id)) return null;
      const bump = (d) => this.change(() => set(Math.max(min, round((value ?? base) + d))), { panels: true });
      const inp = h('input', {
        type: 'number', value: value ?? '', placeholder: base != null ? String(base) : '', step, min, 'data-id': id,
        oninput: (e) => {
          const v = e.target.value === '' ? undefined : parseFloat(e.target.value);
          if (v === undefined || !isNaN(v)) this.change(() => set(v), { key: 'step:' + id });
        },
      });
      return this.field(label, h('div', { class: 'ps-stepper' },
        h('button', { class: 'ps-btn ps-btn-sm', type: 'button', onclick: () => bump(-step) }, '−'),
        inp,
        h('button', { class: 'ps-btn ps-btn-sm', type: 'button', onclick: () => bump(step) }, '+'),
        h('span', { class: 'ps-muted' }, unit)));
    }

    ctlSelect(id, label, value, options, set) {
      if (!this.can(id)) return null;
      return this.field(label, h('select', {
        value: value ?? '', 'data-id': id,
        onchange: (e) => this.change(() => set(e.target.value), { panels: true }),
      }, options.map(([v, l]) => h('option', { value: v }, l))));
    }

    ctlText(id, label, value, set, { area = false, rows = 3 } = {}) {
      if (!this.can(id)) return null;
      const attrs = { value: value ?? '', 'data-id': id, oninput: (e) => this.change(() => set(e.target.value), { key: 'txt:' + id }) };
      return this.field(label, area ? h('textarea', Object.assign({ rows }, attrs)) : h('input', Object.assign({ type: 'text' }, attrs)));
    }

    ctlColor(id, label, value, set) {
      if (!this.can(id)) return null;
      return this.field(label, h('input', { type: 'color', value: value || '#000000', 'data-id': id, oninput: (e) => this.change(() => set(e.target.value), { key: 'color:' + id + label }) }));
    }

    ctlCheck(id, label, value, set) {
      if (!this.can(id)) return null;
      return h('label', { class: 'ps-check' },
        h('input', { type: 'checkbox', checked: !!value, 'data-id': id, onchange: (e) => this.change(() => set(e.target.checked), { panels: true }) }),
        h('span', null, this.tr(label)));
    }

    ctlSeg(id, label, value, options, set) {
      if (!this.can(id)) return null;
      return this.field(label, h('div', { class: 'ps-seg' }, options.map(([v, l, title]) => h('button', {
        type: 'button', title: title && this.tr(title), class: 'ps-btn' + ((value ?? '') === v ? ' on' : ''),
        onclick: (e) => { e.preventDefault(); this.change(() => set(v), { panels: true }); },
      }, this.tr(l)))));
    }

    btn(label, fn, cls = '') { return h('button', { type: 'button', class: 'ps-btn ps-btn-sm ' + cls, onclick: fn }, label); }
    title(s) { return h('div', { class: 'ps-h' }, this.tr(s)); }
    /** Section title that only shows when there is at least one control after it. */
    group(titleText, items) {
      const list = items.flat(Infinity).filter(Boolean);
      return list.length ? [this.title(titleText), list] : null;
    }

    // ---------- left panel
    renderLeft() {
      const st = this.left.scrollTop;
      this.left.replaceChildren(
        h('div', { class: 'ps-tabs' }, this.tabs.map((k) => h('button', {
          type: 'button', class: 'ps-tab' + (this.tab === k ? ' active' : ''), onclick: () => { this.tab = k; this.renderLeft(); },
        }, this.tr(SECTION_LABELS[k])))),
        h('div', { class: 'ps-panel' }, this['tab_' + this.tab]()));
      this.left.scrollTop = st;
    }

    tab_page() {
      const tr = this.tr;
      const p = this.t.page, f = this.t.font, d = pageDims(p), m = p.margins;
      const landscape = d.w > d.h;
      return [
        this.group('Paper', [
          this.ctlSelect('page.size', 'Size', p.size, Object.entries(SIZE_LABELS).map(([k, l]) => [k, tr(l)]), (v) => {
            if (v === 'custom') { p.width = d.w; p.height = d.h; }
            p.size = v;
          }),
          p.size === 'custom' && this.can('page.size') && h('div', { class: 'ps-grid2' },
            this.ctlNum('page.size', 'Width', p.width, (v) => { p.width = v; }, { unit: 'mm', min: 20 }),
            this.ctlNum('page.size', 'Height', p.height, (v) => { p.height = v; }, { unit: 'mm', min: 20 })),
          this.ctlSeg('page.orientation', 'Orientation', landscape ? 'landscape' : 'portrait', [['portrait', 'Portrait'], ['landscape', 'Landscape']], (v) => {
            if (p.size === 'custom' && (v === 'landscape') !== landscape) [p.width, p.height] = [p.height, p.width];
            p.orientation = v;
          }),
        ]),
        this.can('page.margins') && [
          this.title('Margins'),
          h('div', { class: 'ps-grid2' },
            this.ctlNum('page.margins', 'Top', m.top, (v) => { m.top = v; }, { unit: 'mm', min: 0 }),
            this.ctlNum('page.margins', 'Bottom', m.bottom, (v) => { m.bottom = v; }, { unit: 'mm', min: 0 }),
            this.ctlNum('page.margins', 'Left', m.left, (v) => { m.left = v; }, { unit: 'mm', min: 0 }),
            this.ctlNum('page.margins', 'Right', m.right, (v) => { m.right = v; }, { unit: 'mm', min: 0 })),
          h('div', { class: 'ps-actions' }, [['Narrow', 5], ['Normal', 10], ['Wide', 20]].map(([l, v]) =>
            this.btn(`${tr(l)} (${v} mm)`, () => this.change(() => Object.assign(m, { top: v, right: v, bottom: v, left: v }), { panels: true })))),
        ],
        h('div', { class: 'ps-muted' }, tr('Printable area: {w} × {h} mm', { w: this.fmtMM(d.w - m.left - m.right), h: this.fmtMM(d.h - m.top - m.bottom) })),
        this.group('Document default font', [
          this.ctlSelect('page.font', 'Family', f.family, FONTS, (v) => { f.family = v; }),
          this.ctlStepper('page.font', 'Size', f.size, (v) => { if (v) f.size = v; }, { base: 10 }),
          this.ctlColor('page.font', 'Color', f.color, (v) => { f.color = v; }),
        ]),
      ];
    }

    sectionFields(name) {
      const s = this.t[name];
      if (this.isLocked(name)) return [h('div', { class: 'ps-lock' }, this.tr('This section is locked.'))];
      return [
        this.ctlCheck(name + '.enabled', name === 'header' ? 'Show header' : 'Show footer', s.enabled, (v) => { s.enabled = v; }),
        this.can(name + '.size') && h('div', { class: 'ps-grid2' },
          this.ctlNum(name + '.size', 'Height', s.height, (v) => { s.height = v; }, { unit: 'mm', min: 3, step: 0.5 }),
          this.ctlNum(name + '.size', name === 'header' ? 'Space below' : 'Space above', s.gap, (v) => { s.gap = v; }, { unit: 'mm', min: 0, step: 0.5 })),
        this.ctlCheck(name + '.border', 'Divider line', s.border, (v) => { s.border = v; }),
        s.border && this.ctlColor(name + '.border', 'Line color', s.borderColor, (v) => { s.borderColor = v; }),
        name === 'header' && this.ctlCheck('header.firstPage', 'First page only', s.firstPageOnly, (v) => { s.firstPageOnly = v; }),
      ];
    }

    treeItem(path, label, depth, kind) {
      return h('div', {
        class: 'ps-tree-item' + (this.sel === path ? ' active' : ''), style: { paddingLeft: 8 + depth * 14 + 'px' },
        onclick: () => this.select(path), title: label,
      }, kind ? h('span', { class: 'k' }, kind) : null, this.isLocked(path) ? '🔒 ' : null, label);
    }

    sectionTree(name) {
      const tr = this.tr;
      const rows = this.t[name].rows;
      return h('div', { class: 'ps-tree' },
        rows.length ? rows.map((row, ri) => [
          this.treeItem(`${name}.rows.${ri}`, tr('Row {n}', { n: ri + 1 }), 0, '▤'),
          row.columns.map((c, ci) => {
            const cp = `${name}.rows.${ri}.columns.${ci}`;
            return [
              this.treeItem(cp, tr('Column {n}', { n: ci + 1 }), 1, '▥'),
              c.blocks.map((b, bi) => this.treeItem(`${cp}.blocks.${bi}`, this.blockLabel(b), 2)),
            ];
          }),
        ]) : h('div', { class: 'ps-tree-item ps-muted' }, tr('No rows')));
    }

    tab_header() { return this.tab_section('header'); }
    tab_footer() { return this.tab_section('footer'); }
    tab_section(name) {
      const tr = this.tr;
      const editable = this.can('structure') && this.canEdit(name);
      // palette click target: the selected column (or the column of the selected block) in this section
      let target = null;
      if (this.sel && this.sel.startsWith(name + '.rows.')) {
        const m = this.sel.match(/^(\w+\.rows\.\d+\.columns\.\d+)/);
        if (m) target = m[1];
      }
      if (!target && this.t[name].rows[0] && this.t[name].rows[0].columns[0]) target = `${name}.rows.0.columns.0`;
      return [
        this.sectionFields(name),
        this.title('Structure'),
        this.sectionTree(name),
        editable && h('div', { class: 'ps-actions' }, this.btn(tr('+ Row'), () => this.addRow(name))),
        editable && target && [
          this.title('Add elements'),
          h('div', { class: 'ps-btn-grid' },
            this.paletteBtn(tr('Text'), 'text', target), this.can('image') && this.paletteBtn(tr('Image'), 'image', target),
            this.paletteBtn(tr('Divider'), 'line', target), this.paletteBtn(tr('Spacer'), 'spacer', target)),
          h('div', { class: 'ps-muted' }, tr(this.can('dragdrop') ? 'Drag an element onto a column on the page, or click to add it to the selected column.' : 'Click to add it to the selected column.')),
        ],
        h('div', { class: 'ps-muted' }, tr('Double-click a text to write directly on the page. Drag the edges to change heights and widths.')),
      ];
    }

    tab_body() {
      const tr = this.tr;
      const arrays = Object.keys(this.data).filter((k) => Array.isArray(this.data[k]));
      const editable = this.can('structure') && this.canEdit('body');
      return [
        this.title('Content blocks'),
        h('div', { class: 'ps-tree' }, this.t.body.length
          ? this.t.body.map((b, i) => this.treeItem('body.' + i, this.blockLabel(b), 0))
          : h('div', { class: 'ps-tree-item ps-muted' }, tr('No blocks'))),
        editable && [
          this.title('Add to content'),
          h('div', { class: 'ps-btn-grid' },
            this.paletteBtn(tr('Text'), 'text', 'body'),
            this.paletteBtn(tr('Divider'), 'line', 'body'),
            this.paletteBtn(tr('Spacer'), 'spacer', 'body'),
            this.paletteBtn(tr('Page break'), 'pagebreak', 'body'),
            this.can('table') && arrays.map((a) => this.paletteBtn(tr('Table: {source}', { source: a }), 'table', 'body', () => this.newTable(a)))),
        ],
      ];
    }

    // ---------- right panel
    crumbs(path) {
      const tr = this.tr;
      const p = path.split('.');
      const out = [];
      for (let i = 1; i <= p.length; i++) {
        const sub = p.slice(0, i);
        const last = sub[i - 1];
        if (i > 1 && !/^\d+$/.test(last)) continue;
        const sp = sub.join('.');
        const k = i === 1 ? null : kindOf(sp);
        let label = tr(SECTION_LABELS[sub[0]]);
        if (k === 'row') label = tr('Row {n}', { n: +last + 1 });
        else if (k === 'column') label = tr('Column {n}', { n: +last + 1 });
        else if (k === 'tablecol') { const c = resolve(this.t, sp); label = c.label || c.field; }
        else if (k === 'block') label = tr(BLOCK_LABELS[resolve(this.t, sp).type]);
        out.push([sp, label]);
      }
      return h('div', { class: 'ps-crumbs' }, out.map(([sp, label], i) => [
        i ? ' › ' : '',
        i < out.length - 1 && sp !== 'body' ? h('a', { onclick: () => this.select(sp) }, label) : h('span', null, label),
      ]));
    }

    renderRight() {
      const tr = this.tr;
      const s = this.sel;
      const obj = s && resolve(this.t, s);
      if (!s || obj === undefined) {
        this.right.replaceChildren(h('div', { class: 'ps-empty' },
          h('b', null, tr('Nothing selected')),
          h('p', null, tr('Click any element on the page to adjust it.')),
          this.can('text.inline') && h('p', null, tr('Double-click a text to write directly on the page.')),
          this.can('dragdrop') && this.can('structure') && h('p', null, tr('Drag elements to rearrange them; drag the edges of the header and of the columns to resize.')),
          this.can('position') && h('p', null, tr('With an element selected, the arrow keys nudge it (Shift = 2 mm).'))));
        return;
      }
      const kind = kindOf(s);
      let titleText, body;
      if (kind === 'section') { titleText = tr(SECTION_LABELS[s]); body = this.sectionFields(s); }
      else if (kind === 'row') { titleText = tr('Row'); body = this.rowFields(s, obj); }
      else if (kind === 'column') { titleText = tr('Column'); body = this.columnFields(s, obj); }
      else if (kind === 'tablecol') { titleText = tr('Table column'); body = this.tableColFields(s, obj); }
      else {
        titleText = tr(BLOCK_LABELS[obj.type]);
        body = [this.blockActions(s), this['fields_' + obj.type] ? this['fields_' + obj.type](s, obj) : [], this.positionFields(obj)];
      }
      if (kind !== 'section' && this.isLocked(s)) body = [h('div', { class: 'ps-lock' }, tr('This element is locked.'))];
      const st = this.right.scrollTop;
      this.right.replaceChildren(h('div', { class: 'ps-panel' }, this.crumbs(s), h('div', { class: 'ps-kind' }, titleText), body));
      this.right.scrollTop = st;
    }

    blockActions(path) {
      if (!this.can('structure')) return null;
      const tr = this.tr;
      return h('div', { class: 'ps-actions' },
        this.btn('↑', () => this.move(path, -1)), this.btn('↓', () => this.move(path, 1)),
        this.btn(tr('Duplicate'), () => this.duplicate(path)), this.btn(tr('Delete'), () => this.remove(path), 'ps-btn-danger'));
    }

    positionFields(b) {
      if (b.type === 'pagebreak') return null;
      return this.group('Position', [
        h('div', { class: 'ps-grid2' },
          this.ctlNum('position', 'Space above', b.spaceBefore ?? 0, (v) => { b.spaceBefore = v; }, { unit: 'mm', min: 0, step: 0.5 }),
          this.ctlNum('position', 'Space below', b.spaceAfter ?? 0, (v) => { b.spaceAfter = v; }, { unit: 'mm', min: 0, step: 0.5 }),
          this.ctlNum('position', 'Nudge ↕', b.offsetY ?? 0, (v) => { b.offsetY = v; }, { unit: 'mm', step: 0.5 }),
          this.ctlNum('position', 'Nudge ↔', b.offsetX ?? 0, (v) => { b.offsetX = v; }, { unit: 'mm', step: 0.5 })),
        this.can('position') && h('div', { class: 'ps-muted' }, this.tr('Tip: arrow keys move 0.5 mm, Shift + arrows 2 mm. Nudging does not push other elements.')),
      ]);
    }

    alignSeg(id, obj, withInherit) {
      const opts = [['left', 'Left'], ['center', 'Center'], ['right', 'Right']];
      if (withInherit) opts.unshift(['', 'Inherit', 'Use the column alignment']);
      return this.ctlSeg(id, 'Alignment', obj.align || (withInherit ? '' : 'left'), withInherit ? opts.concat([['justify', 'Justify']]) : opts,
        (v) => { if (v) obj.align = v; else delete obj.align; });
    }

    rowFields(path, row) {
      const tr = this.tr;
      return [
        h('div', { class: 'ps-muted' }, tr('{n} column(s). Widths are proportional and adapt to the paper.', { n: row.columns.length })),
        this.ctlNum('layout', 'Fixed height (0 = auto)', row.height ?? 0, (v) => { if (v > 0) row.height = v; else delete row.height; }, { unit: 'mm', min: 0, step: 0.5 }),
        this.can('structure') && h('div', { class: 'ps-actions' },
          this.btn(tr('+ Column'), () => this.addColumn(path)),
          this.btn('↑', () => this.move(path, -1)), this.btn('↓', () => this.move(path, 1)),
          this.btn(tr('Delete row'), () => this.remove(path), 'ps-btn-danger')),
        this.can('layout') && h('div', { class: 'ps-actions' },
          this.btn(tr('Distribute evenly'), () => this.change(() => row.columns.forEach((c) => { c.width = round(100 / row.columns.length); }), { panels: true }))),
      ];
    }

    columnFields(path, c) {
      const tr = this.tr;
      const rowPath = path.split('.').slice(0, -2).join('.');
      return [
        this.ctlNum('layout', 'Width (proportion)', c.width, (v) => { c.width = v; }, { unit: '%', min: 1 }),
        this.alignSeg('layout', c, false),
        this.ctlSeg('layout', 'Vertical position', c.valign || 'middle', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], (v) => { c.valign = v; }),
        this.can('structure') && [
          this.title('Add to column'),
          h('div', { class: 'ps-btn-grid' },
            this.paletteBtn(tr('Text'), 'text', path), this.can('image') && this.paletteBtn(tr('Image'), 'image', path),
            this.paletteBtn(tr('Divider'), 'line', path), this.paletteBtn(tr('Spacer'), 'spacer', path)),
          this.title('Column'),
          h('div', { class: 'ps-actions' },
            this.btn(tr('← Move'), () => this.move(path, -1)), this.btn(tr('Move →'), () => this.move(path, 1)),
            this.btn(tr('+ Column beside'), () => this.addColumn(rowPath)),
            this.btn(tr('Delete'), () => this.remove(path), 'ps-btn-danger')),
        ],
      ];
    }

    fields_text(path, b) {
      const tr = this.tr;
      const out = [];
      if (this.can('text.content')) {
        const ta = h('textarea', { rows: 3, value: b.value ?? '', 'data-id': 'text.content', oninput: (e) => this.change(() => { b.value = e.target.value; }, { key: 'text-value' }) });
        out.push(this.field('Text', ta));
        if (this.can('variables')) {
          out.push(h('select', {
            class: 'ps-select',
            onchange: (e) => {
              if (!e.target.value) return;
              ta.focus();
              ta.setRangeText(`{{${e.target.value}}}`, ta.selectionStart, ta.selectionEnd, 'end');
              e.target.value = '';
              ta.dispatchEvent(new Event('input'));
            },
          }, h('option', { value: '' }, tr('Insert variable…')), this.vars().map((v) => h('option', { value: v }, `{{${v}}}`))));
        }
      }
      out.push(
        this.ctlStepper('text.fontSize', 'Font size', b.fontSize, (v) => { b.fontSize = v; }, { base: this.t.font.size }),
        this.can('text.style') && this.field('Style', h('div', { class: 'ps-seg' },
          [['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['underline', 'U', 'Underline']].map(([k, l, tt]) => h('button', {
            type: 'button', title: tr(tt), class: 'ps-btn' + (b[k] ? ' on' : ''),
            style: { fontWeight: k === 'bold' ? 700 : '', fontStyle: k === 'italic' ? 'italic' : '', textDecoration: k === 'underline' ? 'underline' : '' },
            onclick: () => this.change(() => { b[k] = !b[k]; }, { panels: true }),
          }, tr(l))))),
        this.alignSeg('text.align', b, true),
        this.ctlSelect('text.fontFamily', 'Font', b.fontFamily || '', [['', tr('Document default')]].concat(FONTS), (v) => { if (v) b.fontFamily = v; else delete b.fontFamily; }),
        this.ctlColor('text.color', 'Color', b.color || this.t.font.color, (v) => { b.color = v; }),
        this.ctlCheck('text.autoShrink', 'Shrink the font automatically to fit one line', b.autoShrink, (v) => { b.autoShrink = v; }));
      return out;
    }

    fields_image(path, b) {
      const tr = this.tr;
      const file = h('input', {
        type: 'file', accept: 'image/*', style: { display: 'none' },
        onchange: (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => this.change(() => { b.src = r.result; }, { panels: true });
          r.readAsDataURL(f);
        },
      });
      const logoVar = flattenVars(this.data).find((k) => /logo/i.test(k));
      return [
        this.can('image.source') && [
          this.ctlText('image.source', this.can('variables') ? 'URL or variable' : 'URL', /^data:/.test(b.src || '') ? tr('(uploaded image)') : b.src, (v) => { b.src = v; }),
          h('div', { class: 'ps-actions' }, file, this.btn(tr('Upload image…'), () => file.click()),
            this.can('variables') && logoVar && this.btn(tr('Use {v}', { v: `{{${logoVar}}}` }), () => this.change(() => { b.src = `{{${logoVar}}}`; }, { panels: true }))),
        ],
        this.ctlNum('image.size', 'Height', b.height, (v) => { b.height = v; }, { unit: 'mm', min: 2, step: 0.5 }),
        this.alignSeg('image.align', b, true),
      ];
    }

    fields_line(path, b) {
      return [
        this.ctlNum('line', 'Thickness', b.thickness, (v) => { b.thickness = v; }, { unit: 'pt', min: 0.25, step: 0.25 }),
        this.ctlSeg('line', 'Style', b.style || 'solid', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], (v) => { b.style = v; }),
        this.ctlColor('line', 'Color', b.color, (v) => { b.color = v; }),
        this.ctlNum('line', 'Vertical margin', b.margin ?? 1, (v) => { b.margin = v; }, { unit: 'mm', min: 0, step: 0.5 }),
      ];
    }

    fields_spacer(path, b) {
      return [this.ctlNum('spacer', 'Height', b.height, (v) => { b.height = v; }, { unit: 'mm', min: 0.5, step: 0.5 })];
    }

    fields_pagebreak() {
      return [h('div', { class: 'ps-muted' }, this.tr('The following content starts on a new page.'))];
    }

    fields_table(path, b) {
      const tr = this.tr;
      const arrays = Object.keys(this.data).filter((k) => Array.isArray(this.data[k]));
      return [
        this.ctlSelect('table.source', 'Data source', b.source, arrays.map((a) => [a, a]), (v) => { b.source = v; }),
        this.ctlStepper('table.style', 'Font size', b.fontSize, (v) => { b.fontSize = v; }, { base: this.t.font.size }),
        this.ctlSeg('table.style', 'Borders', b.borders || 'all', [['all', 'All'], ['h', 'Horizontal'], ['none', 'None']], (v) => { b.borders = v; }),
        this.can('table.style') && h('div', { class: 'ps-grid2' },
          this.ctlColor('table.style', 'Header background', b.headerBg || '#ffffff', (v) => { b.headerBg = v; }),
          this.ctlColor('table.style', 'Header text', b.headerColor || '#111111', (v) => { b.headerColor = v; })),
        this.ctlNum('table.style', 'Cell padding', b.padding ?? 1, (v) => { b.padding = v; }, { unit: 'mm', min: 0, step: 0.25 }),
        this.ctlCheck('table.style', 'Striped rows', b.zebra, (v) => { b.zebra = v; }),
        this.ctlCheck('table.style', 'Wrap long text (unchecked: cut with “…”)', b.wrap !== false, (v) => { b.wrap = v; }),
        this.ctlCheck('table.behavior', 'Repeat the header on every page', b.repeatHeader !== false, (v) => { b.repeatHeader = v; }),
        this.ctlCheck('table.behavior', 'Totals row', b.showTotals, (v) => { b.showTotals = v; }),
        this.can('table.columns') && [
          this.title('Columns'),
          h('div', { class: 'ps-cols-list' }, (b.columns || []).map((c, j) => h('div', { class: 'ps-col-item' },
            this.can('table.columns.visible') && h('input', { type: 'checkbox', checked: c.visible !== false, title: tr('Show'), onchange: (e) => this.change(() => { c.visible = e.target.checked; }, { panels: true }) }),
            h('a', { onclick: () => this.select(`${path}.columns.${j}`) }, c.label || c.field),
            h('small', null, Math.round(c.width || 10) + '%')))),
          this.can('table.columns.width') && h('div', { class: 'ps-actions' }, this.btn(tr('Equal widths'), () => this.change(() => {
            const vis = b.columns.filter((c) => c.visible !== false);
            vis.forEach((c) => { c.width = round(100 / vis.length); });
          }, { panels: true }))),
          this.can('dragdrop') && h('div', { class: 'ps-muted' }, tr('Drag a column title on the page to reorder it.')),
        ],
      ];
    }

    tableColFields(path, c) {
      const tr = this.tr;
      const tablePath = path.split('.').slice(0, 2).join('.');
      const tb = resolve(this.t, tablePath);
      if (!this.can('table.columns')) return [h('div', { class: 'ps-muted' }, tr('Column settings are disabled.')), this.btn(tr('Table settings'), () => this.select(tablePath))];
      return [
        this.ctlText('table.columns.label', 'Title', c.label, (v) => { c.label = v; }),
        h('div', { class: 'ps-muted' }, tr('Field: {f}', { f: c.field })),
        this.ctlNum('table.columns.width', 'Width (proportion)', c.width, (v) => { c.width = v; }, { unit: '%', min: 1 }),
        this.alignSeg('table.columns.align', c, false),
        this.ctlStepper('table.columns.fontSize', 'Font size', c.fontSize, (v) => { c.fontSize = v; }, { base: tb.fontSize || this.t.font.size }),
        this.ctlCheck('table.columns.style', 'Bold', c.bold, (v) => { c.bold = v; }),
        this.ctlSelect('table.columns.format', 'Format', c.format || '', [['', tr('Text')], ['number', tr('Number (0.00)')], ['integer', tr('Integer')], ['currency', tr('Currency')], ['percent', tr('Percent')], ['date', tr('Date')]], (v) => { c.format = v; }),
        this.ctlCheck('table.columns.total', 'Sum in the totals row', c.total, (v) => { c.total = v; }),
        this.ctlCheck('table.columns.visible', 'Show column', c.visible !== false, (v) => { c.visible = v; }),
        h('div', { class: 'ps-actions' },
          this.can('structure') && this.btn(tr('← Move'), () => this.move(path, -1)), this.can('structure') && this.btn(tr('Move →'), () => this.move(path, 1)),
          this.btn(tr('Table settings'), () => this.select(tablePath))),
      ];
    }

    // ---------- structural operations
    _parent(path) {
      const { base, idx } = parentInfo(path);
      return { arr: resolve(this.t, base), idx, base };
    }

    addRow(name) {
      this.change((t) => t[name].rows.push({ columns: [{ width: 100, align: 'left', valign: 'middle', blocks: [] }] }));
      this.select(`${name}.rows.${this.t[name].rows.length - 1}`);
    }

    addColumn(rowPath) {
      const row = resolve(this.t, rowPath);
      this.change(() => {
        const avg = row.columns.reduce((s, c) => s + (+c.width || 10), 0) / (row.columns.length || 1) || 100;
        row.columns.push({ width: round(avg), align: 'left', valign: 'middle', blocks: [] });
      });
      this.select(`${rowPath}.columns.${row.columns.length - 1}`);
    }

    insertBlock(containerPath, block) {
      const arr = containerPath === 'body' ? this.t.body : resolve(this.t, containerPath).blocks;
      this.change(() => arr.push(block));
      this.select(`${containerPath === 'body' ? 'body' : containerPath + '.blocks'}.${arr.length - 1}`);
    }

    newTable(source) {
      const first = (this.data[source] || [])[0] || {};
      const keys = Object.keys(first).filter((k) => first[k] == null || typeof first[k] !== 'object');
      const columns = keys.map((k) => ({
        field: k, label: k.charAt(0).toUpperCase() + k.slice(1), width: round(100 / (keys.length || 1)),
        align: typeof first[k] === 'number' ? 'right' : 'left', format: typeof first[k] === 'number' ? 'number' : '',
      }));
      return { type: 'table', source, columns, fontSize: 9, borders: 'h', zebra: true, repeatHeader: true, headerBg: '#f3f4f6' };
    }

    move(path, dir) {
      const { arr, idx, base } = this._parent(path);
      const j = idx + dir;
      if (j < 0 || j >= arr.length) return;
      this.change(() => { [arr[idx], arr[j]] = [arr[j], arr[idx]]; });
      this.select(`${base}.${j}`);
    }

    duplicate(path) {
      const { arr, idx, base } = this._parent(path);
      this.change(() => arr.splice(idx + 1, 0, clone(arr[idx])));
      this.select(`${base}.${idx + 1}`);
    }

    remove(path) {
      if (kindOf(path) === 'tablecol') { this.change(() => { resolve(this.t, path).visible = false; }, { panels: true }); return; }
      const { arr, idx } = this._parent(path);
      this.change(() => arr.splice(idx, 1));
      this.select(null);
    }

    // ---------- actions
    async exportAct(button, kind) {
      const label = button.textContent;
      button.disabled = true;
      button.textContent = this.tr(kind === 'print' ? 'Preparing…' : 'Generating…');
      const o = Object.assign({ title: this.opts.title }, this.renderOpts);
      try {
        if (kind === 'print') await print(this.t, this.data, o);
        else if (kind === 'pdf') download(await toPDF(this.t, this.data, o), this.opts.fileName + '.pdf');
        else {
          const imgs = await toImages(this.t, this.data, o);
          imgs.forEach((b, i) => download(b, `${this.opts.fileName}${imgs.length > 1 ? '-page-' + (i + 1) : ''}.png`));
        }
      } catch (err) {
        console.error(err);
        alert(this.tr('Could not finish: {msg}', { msg: err.message }));
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    }

    save() {
      if (this.editing) this.editing.el.blur();
      this.opts.onSave(this.getTemplate());
      this.dirty = false;
      if (this.saveBtn) {
        this.saveBtn.textContent = this.tr('Saved ✓');
        setTimeout(() => { if (this.saveBtn) this.saveBtn.textContent = this.tr('Save template'); }, 1500);
      }
    }

    getTemplate() { return clone(this.t); }
    setTemplate(t) { this.change(() => { this.t = normalize(t); }, { panels: true }); }
    setData(data) { this.data = data || {}; this.render(); this.renderPanels(); }
    setTheme(theme) { applyTheme(this.el, theme); }
    toHTML(o) { return toHTML(this.t, this.data, Object.assign({}, this.renderOpts, o)); }
    print() { return print(this.t, this.data, Object.assign({ title: this.opts.title }, this.renderOpts)); }
    toPDF(o) { return toPDF(this.t, this.data, Object.assign({}, this.renderOpts, o)); }
    toImages(o) { return toImages(this.t, this.data, Object.assign({}, this.renderOpts, o)); }

    close() {
      if (this.dirty && this.opts.onSave && this.can('save') && !confirm(this.tr('There are unsaved changes. Close anyway?'))) return;
      this.destroy();
      if (this.opts.onClose) this.opts.onClose(this.getTemplate());
    }

    destroy() {
      document.removeEventListener('keydown', this._onKey);
      document.removeEventListener('dragend', this._onDragEnd);
      window.removeEventListener('resize', this._onResize);
      if (!this.opts.container) document.body.style.overflow = this._overflow;
      this.el.remove();
    }
  }

  // ------------------------------------------------------------------ public API
  return {
    version: '0.2.0',
    config,
    locales,
    PAGE_SIZES,
    /** Opens the editor (as a modal, or embedded when opts.container is given). */
    open: (opts) => new Studio(opts),
    /** Renders the pages into an element (unscaled). */
    render: renderDocument,
    /** Read-only viewer, scaled to the element's width. */
    viewer,
    /** Ready-to-use HTML string, to show on screen or hand to another component. */
    toHTML,
    print,
    toPDF,
    toImages,
    compose,
    normalize,
    defaultTemplate,
    pageDims,
    download,
    /** Registers a UI translation: { 'English text': 'Translated text', ... }. */
    addLocale: (lang, dict) => { locales[lang] = Object.assign({}, locales[lang], dict); },
    /** Default UI language for every editor opened afterwards. */
    setLanguage: (lang) => { config.lang = lang; },
    /** Default theme for every editor opened afterwards (e.g. { primary: '#0f766e', radius: '2px' }). */
    setTheme: (theme) => { Object.assign(config.theme, theme); },
    /** Global UI-string overrides, keyed by the English text. */
    setLabels: (labels) => { Object.assign(config.labels, labels); },
  };
});
