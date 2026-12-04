/*!
 * PrintStudio v0.3.0
 * Visual print-layout editor: what you see on screen is exactly what comes out of the printer.
 * https://github.com/andrefmsouza/print-studio
 * MIT License
 */

/*
 * Principles
 *  - The template is JSON. HTML, PDF, PNG, Excel and Word are just outputs generated from it.
 *  - Everything is measured in physical units (mm for sizes, pt for fonts).
 *  - Pagination is done by the library, not by the browser's print engine.
 *  - Screen, print, PDF, PNG and HTML output all go through the SAME renderer.
 *
 * No required dependencies and no stylesheet to import (styles are injected on first use).
 * jsPDF (PDF) and html2canvas (PNG, raster PDF) are lazy-loaded with Subresource Integrity.
 */

import {
  G, PAGE_SIZES, FONTS, PX_PER_MM, clone, get, resolve, round, clamp, kebab, num, h, safeURL, formatValue, interpolate,
  loadScript, waitImages, download, defaultTemplate, normalize, compose, pageDims, visibleColumns, listOf, LABEL_DEFAULTS,
} from './util.js';
import { qrSVG, barcodeSVG, BARCODE_FORMATS } from './codes.js';
import { sanitizeFragment, sanitizeHTML, hasFormatting, safeColor, richToText } from './richtext.js';
import { toXLSX, toDOCX } from './office.js';
import { pagesToVectorPDF } from './pdf-vector.js';

const VERSION = '0.3.0';

// ------------------------------------------------------------------ constants
const SIZE_LABELS = { A4: 'A4', A3: 'A3', A5: 'A5', Letter: 'Letter', Legal: 'Legal', custom: 'Custom' };
const BLOCK_LABELS = { text: 'Text', image: 'Image', line: 'Divider', spacer: 'Spacer', table: 'Table', pagebreak: 'Page break', shape: 'Shape', barcode: 'Barcode', qrcode: 'QR Code' };
const SECTION_LABELS = { page: 'Page', header: 'Header', footer: 'Footer', body: 'Content', floating: 'Free', labels: 'Labels' };
const LABEL_PRESETS = [
  ['3 × 7 · 63.5 × 38.1 mm (A4)', { size: 'A4', columns: 3, rows: 7, width: 63.5, height: 38.1, gapX: 2.5, gapY: 0, top: 15.1, left: 7.2 }],
  ['2 × 7 · 99.1 × 38.1 mm (A4)', { size: 'A4', columns: 2, rows: 7, width: 99.1, height: 38.1, gapX: 2.5, gapY: 0, top: 15.1, left: 4.7 }],
  ['3 × 8 · 70 × 37 mm (A4)', { size: 'A4', columns: 3, rows: 8, width: 70, height: 37, gapX: 0, gapY: 0, top: 0.5, left: 0 }],
  ['2 × 5 · 101.6 × 50.8 mm (Letter)', { size: 'Letter', columns: 2, rows: 5, width: 101.6, height: 50.8, gapX: 4.8, gapY: 0, top: 12.7, left: 4 }],
  ['3 × 10 · 66.7 × 25.4 mm (Letter)', { size: 'Letter', columns: 3, rows: 10, width: 66.7, height: 25.4, gapX: 3.2, gapY: 0, top: 12.7, left: 4.8 }],
];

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
  /**
   * Libraries loaded on demand. Each one is checked with Subresource Integrity; set `integrity: ''`
   * only if you host a different build. If the global (window.jspdf / window.html2canvas) already
   * exists, nothing is loaded.
   */
  libs: {
    jspdf: {
      url: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js',
      integrity: 'sha512-plOdviVmws4Y3JAvbnpfKb2hVxKM1lCwsi3vmElYRj+tiDLffZ4FVUj5a8vyKJ9pIgl8JCAHEJ4D1iUKBecswg==',
    },
    html2canvas: {
      url: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
      integrity: 'sha512-BNaRQnYJYiPSqHHDb58B0yaPfCu+Wgds8Gp/gU33kqBtgNS4tSPHuGibyoeqMV/TJlSKda6FXzoEyYGjTe+vXA==',
    },
  },
  /** Largest image (bytes) accepted by the editor's "Upload image" button. */
  maxUploadBytes: 2 * 1024 * 1024,
};

function lib(name, globalName) {
  const l = config.libs[name];
  const spec = typeof l === 'string' ? { url: l } : l || {};
  return loadScript(spec.url, globalName, spec.integrity);
}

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
.ps-page>.ps-section,.ps-page>.ps-body{position:relative;z-index:1}
.ps-layer{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.ps-layer-bg{z-index:0}.ps-layer-labels{z-index:1}.ps-layer-wm{z-index:2}.ps-layer-wm.back{z-index:0}.ps-layer-float{z-index:3}
.ps-bg-img{position:absolute;inset:0;width:100%;height:100%;display:block}
.ps-wm{position:absolute;left:50%;top:50%;white-space:nowrap;font-weight:700;line-height:1}
.ps-float{position:absolute;pointer-events:auto;overflow:hidden;margin:0}
.ps-float.ps-image img{width:100%;height:100%;max-width:none}
.ps-float.ps-line{overflow:visible}
.ps-float.ps-code{height:100%}
.ps-lbl{position:absolute;overflow:hidden;pointer-events:auto}
.ps-shape{flex:none}
.ps-code{flex:none;line-height:0}
.ps-code-box{display:inline-block;vertical-align:top;line-height:0}
.ps-bar{display:inline-flex;flex-direction:column}
.ps-bars{flex:1 1 auto;min-height:0}
.ps-code svg{display:block;width:100%;height:100%}
.ps-code-text{line-height:1.15;font-family:"Courier New",Courier,monospace;text-align:center;letter-spacing:.08em;white-space:nowrap;padding-top:.3mm}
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
.ps-editing .ps-float{cursor:move}
.ps-editing .ps-float.ps-line::after{content:'';position:absolute;left:0;right:0;top:-1.5mm;height:3mm}
.ps-editing .ps-lbl.ps-outline{outline:1px dashed #94a3b8;outline-offset:-1px}
.ps-editing .ps-float.ps-multi{outline:2px solid var(--ps-selection);outline-offset:-2px}
.ps-ph-err{color:#b91c1c;border-color:#fca5a5;padding:0 1mm;text-align:center}
.ps-fh{position:absolute;z-index:4;pointer-events:auto;touch-action:none;width:2.2mm;height:2.2mm;margin:-1.1mm 0 0 -1.1mm;background:#fff;border:1px solid var(--ps-selection);border-radius:1px}
.ps-fh-nw,.ps-fh-se{cursor:nwse-resize}.ps-fh-ne,.ps-fh-sw{cursor:nesw-resize}.ps-fh-e,.ps-fh-w{cursor:ew-resize}.ps-fh-n,.ps-fh-s{cursor:ns-resize}
.ps-guide{position:absolute;z-index:5;pointer-events:auto}
.ps-guide-x{top:0;bottom:0;width:0;border-left:1px solid #06b6d4;cursor:ew-resize;padding:0 2px;margin-left:-2px}
.ps-guide-y{left:0;right:0;height:0;border-top:1px solid #06b6d4;cursor:ns-resize;padding:2px 0;margin-top:-2px}
.ps-snap{position:absolute;z-index:6;pointer-events:none;background:#ec4899}
.ps-snap-x{top:0;bottom:0;width:1px}.ps-snap-y{left:0;right:0;height:1px}
.ps-marquee{position:absolute;z-index:6;pointer-events:none;border:1px solid var(--ps-selection);background:color-mix(in srgb,var(--ps-selection) 10%,transparent)}
.ps-stage{flex:1;position:relative;min-width:0;display:flex}
.ps-stage>.ps-viewer{position:absolute;inset:0}
.ps-stage.rulers>.ps-viewer{inset:20px 0 0 20px}
.ps-ruler{position:absolute;z-index:2;background:var(--ps-bg);display:none}
.ps-stage.rulers>.ps-ruler{display:block}
.ps-ruler-x{left:20px;right:0;top:0;height:20px;border-bottom:1px solid var(--ps-border);cursor:s-resize}
.ps-ruler-y{left:0;top:20px;bottom:0;width:20px;border-right:1px solid var(--ps-border);cursor:e-resize}
.ps-ruler-c{left:0;top:0;width:20px;height:20px;border:solid var(--ps-border);border-width:0 1px 1px 0}
.ps-ruler canvas{display:block}
.ps-dd{position:relative;display:inline-flex}
.ps-dd>.ps-menu{left:auto;right:0}
.ps-tb-color{width:26px;height:22px;padding:1px;border:1px solid var(--ps-input-border);border-radius:4px;background:var(--ps-bg)}
.ps-align-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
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
.ps-tabs{display:flex;flex-wrap:wrap;border-bottom:1px solid var(--ps-border);background:var(--ps-bg);position:sticky;top:0;z-index:1}
.ps-tab{flex:1 0 30%;font:inherit;font-size:.92em;border:0;background:none;padding:10px 4px;cursor:pointer;color:var(--ps-muted);border-bottom:2px solid transparent}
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


// ------------------------------------------------------------------ renderer
const LINE_STYLES = new Set(['solid', 'dashed', 'dotted', 'double']);

let cssInjected = false;
function injectCSS() {
  if (cssInjected || typeof document === 'undefined') return;
  cssInjected = true;
  document.head.prepend(h('style', { 'data-print-studio': '' }, DOC_CSS + UI_CSS));
}

function applyTheme(el, theme) {
  for (const [k, v] of Object.entries(theme || {})) {
    if (v != null && v !== '') el.style.setProperty(THEME_VARS[k] || '--ps-' + kebab(k), String(v));
  }
}

function applyTextStyle(el, b) {
  Object.assign(el.style, {
    fontSize: b.fontSize ? num(b.fontSize, 10) + 'pt' : '',
    fontWeight: b.bold ? '700' : '',
    fontStyle: b.italic ? 'italic' : '',
    textDecoration: b.underline ? 'underline' : '',
    color: safeColor(b.color),
    textAlign: b.align || '',
    fontFamily: b.fontFamily || '',
  });
}

/** Spacing and fine positioning. Offsets move the block visually without pushing its neighbours. */
function applyBox(el, b) {
  if (b.spaceBefore) el.style.marginTop = num(b.spaceBefore, 0) + 'mm';
  if (b.spaceAfter) el.style.marginBottom = num(b.spaceAfter, 0) + 'mm';
  if (b.offsetX || b.offsetY) {
    el.style.position = 'relative';
    el.style.left = num(b.offsetX, 0) + 'mm';
    el.style.top = num(b.offsetY, 0) + 'mm';
  }
}

/** Replaces {{variables}} inside the text nodes of a sanitized fragment (values are inserted as text). */
function interpolateNodes(root, data, ctx) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (w.nextNode()) nodes.push(w.currentNode);
  for (const n of nodes) if (n.data.includes('{{')) n.data = interpolate(n.data, data, ctx);
}

const placeholder = (ctx, label) => (ctx.editing ? h('div', { class: 'ps-ph' }, label) : null);

function renderShape(b, float) {
  const bw = num(b.borderWidth, 0.75);
  const el = h('div', { class: 'ps-shape' });
  Object.assign(el.style, {
    height: float ? '100%' : num(b.height, 10) + 'mm',
    width: float || !b.width ? '100%' : num(b.width, 50) + 'mm',
    backgroundColor: safeColor(b.fill),
    border: bw > 0 ? `${bw}pt ${LINE_STYLES.has(b.borderStyle) ? b.borderStyle : 'solid'} ${safeColor(b.borderColor) || '#333333'}` : 'none',
    borderRadius: b.shape === 'ellipse' ? '50%' : b.shape === 'rounded' ? num(b.radius, 3) + 'mm' : '',
  });
  if (!float && b.width) {
    if (b.align === 'center') Object.assign(el.style, { marginLeft: 'auto', marginRight: 'auto' });
    else if (b.align === 'right') el.style.marginLeft = 'auto';
  }
  return el;
}

function renderCode(b, data, ctx, float) {
  const value = interpolate(b.value, data, ctx);
  const color = safeColor(b.color) || '#000000';
  const el = h('div', { class: 'ps-code', style: { textAlign: b.align || '' } });
  if (!value) {
    const ph = placeholder(ctx, ctx.tr(BLOCK_LABELS[b.type]));
    if (ph) el.append(ph);
    return el;
  }
  try {
    if (b.type === 'qrcode') {
      const svg = qrSVG(value, { ecc: b.ecc, color });
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      const s = num(b.size, 25);
      el.append(h('div', { class: 'ps-code-box', style: float ? { width: '100%', height: '100%' } : { width: s + 'mm', height: s + 'mm' } }, svg));
    } else {
      const r = barcodeSVG(value, b.format, { color });
      const w = num(b.width, 0) || r.modules * num(b.moduleWidth, 0.33);
      const box = h('div', { class: 'ps-code-box ps-bar', style: float ? { width: '100%', height: '100%' } : { width: w + 'mm' } },
        h('div', { class: 'ps-bars', style: float ? null : { height: num(b.height, 15) + 'mm' } }, r.svg));
      if (b.showText !== false) box.append(h('div', { class: 'ps-code-text', style: { fontSize: num(b.fontSize, 8) + 'pt', color } }, r.text));
      el.append(box);
    }
  } catch (e) {
    if (ctx.editing) el.append(h('div', { class: 'ps-ph ps-ph-err' }, e.message));
  }
  return el;
}

function renderBlock(b, path, data, ctx) {
  let el;
  const float = !!ctx.float;
  switch (b.type) {
    case 'text': {
      el = h('div', { class: 'ps-text' + (b.autoShrink ? ' ps-shrink' : '') });
      applyTextStyle(el, b);
      if (b.autoShrink) el.dataset.pt = b.fontSize || ctx.baseSize;
      if (b.rich) {
        const frag = sanitizeFragment(b.value);
        interpolateNodes(frag, data, ctx);
        if (frag.textContent.trim()) el.append(frag);
        else if (ctx.editing) el.append(h('div', { class: 'ps-ph' }, ctx.tr('Empty text')));
      } else {
        const s = interpolate(b.value, data, ctx);
        if (s) el.textContent = s;
        else if (ctx.editing) el.append(h('div', { class: 'ps-ph' }, ctx.tr('Empty text')));
      }
      break;
    }
    case 'image': {
      const src = safeURL(interpolate(b.src, data, ctx));
      el = h('div', { class: 'ps-image', style: float ? { textAlign: b.align || '' } : { height: num(b.height, 15) + 'mm', textAlign: b.align || '' } },
        src ? h('img', { src, alt: '' }) : placeholder(ctx, ctx.tr('Image')));
      break;
    }
    case 'line':
      el = h('div', { class: 'ps-line', style: {
        borderTop: `${num(b.thickness, 0.75)}pt ${LINE_STYLES.has(b.style) ? b.style : 'solid'} ${safeColor(b.color) || '#333333'}`,
        margin: float ? '0' : `${num(b.margin, 1)}mm 0`,
      } });
      break;
    case 'spacer':
      el = h('div', { class: 'ps-spacer', style: { height: num(b.height, 5) + 'mm' } });
      break;
    case 'shape':
      el = renderShape(b, float);
      break;
    case 'barcode':
    case 'qrcode':
      el = renderCode(b, data, ctx, float);
      break;
    default:
      el = h('div');
  }
  if (!float) applyBox(el, b);
  el.classList.add('ps-block');
  el.dataset.path = path;
  return el;
}

const floatOnPage = (b, ctx) => {
  const p = b.pages || 'all';
  return p === 'all' || (p === 'first' && ctx.page === 1) || (p === 'last' && ctx.page === ctx.pages) || (p === 'notFirst' && ctx.page > 1);
};

/** Free-position elements (x/y in mm from the top-left corner of the container). */
function renderFloatItems(container, items, base, data, ctx) {
  (items || []).forEach((b, i) => {
    if (!floatOnPage(b, ctx)) return;
    const el = renderBlock(b, `${base}.${i}`, data, ctx);
    el.classList.add('ps-float');
    Object.assign(el.style, {
      left: num(b.x, 0) + 'mm', top: num(b.y, 0) + 'mm',
      width: b.width ? num(b.width, 40) + 'mm' : '',
      height: b.type === 'line' ? '' : b.height ? num(b.height, 10) + 'mm' : '',
    });
    container.append(el);
  });
}

function tableShell(b, cols, path, withHead) {
  const table = h('table', {
    class: ['ps-table', 'b-' + (b.borders || 'all'), b.zebra ? 'zebra' : '', b.wrap === false ? 'nowrap' : ''].join(' '),
    style: { fontSize: b.fontSize ? num(b.fontSize, 10) + 'pt' : '' },
  }, h('colgroup', null, cols.map((x) => h('col', { style: { width: x.w + '%' } }))));
  table.style.setProperty('--ps-pad', num(b.padding, 1) + 'mm');
  if (safeColor(b.borderColor)) table.style.setProperty('--ps-bc', safeColor(b.borderColor));
  if (withHead) {
    table.append(h('thead', null, h('tr', null, cols.map((x) => h('th', {
      'data-path': `${path}.columns.${x.j}`,
      style: { textAlign: x.c.align || '', fontSize: x.c.fontSize ? num(x.c.fontSize, 10) + 'pt' : '', backgroundColor: safeColor(b.headerBg), color: safeColor(b.headerColor) },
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
      style: { textAlign: x.c.align || '', fontSize: x.c.fontSize ? num(x.c.fontSize, 10) + 'pt' : '', fontWeight: x.c.bold ? '700' : '' },
    }, v);
  }));
}

function buildShell(t, dims, idx, labelsMode) {
  const m = t.page.margins;
  const body = h('div', { class: 'ps-body', 'data-path': 'body' });
  const el = h('div', {
    class: 'ps-page',
    style: {
      width: dims.w + 'mm', height: dims.h + 'mm',
      padding: `${num(m.top, 0)}mm ${num(m.right, 0)}mm ${num(m.bottom, 0)}mm ${num(m.left, 0)}mm`,
      fontFamily: t.font.family, fontSize: num(t.font.size, 10) + 'pt', color: safeColor(t.font.color),
    },
  });
  let header = null, footer = null;
  const hd = t.header, ft = t.footer;
  if (!labelsMode && hd.enabled && !(hd.firstPageOnly && idx > 0)) {
    header = h('div', { class: 'ps-section ps-header', 'data-path': 'header', style: {
      height: num(hd.height, 20) + 'mm', marginBottom: num(hd.gap, 0) + 'mm',
      borderBottom: hd.border ? `0.3mm solid ${safeColor(hd.borderColor) || '#374151'}` : '',
    } });
    el.append(header);
  }
  el.append(body);
  if (!labelsMode && ft.enabled) {
    footer = h('div', { class: 'ps-section ps-footer', 'data-path': 'footer', style: {
      height: num(ft.height, 10) + 'mm', marginTop: num(ft.gap, 0) + 'mm',
      borderTop: ft.border ? `0.3mm solid ${safeColor(ft.borderColor) || '#9ca3af'}` : '',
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
    if (row.height) Object.assign(rowEl.style, { flex: 'none', height: num(row.height, 5) + 'mm' });
    cols.forEach((c, ci) => {
      const cp = `${name}.rows.${ri}.columns.${ci}`;
      const colEl = h('div', {
        class: 'ps-col v-' + (['top', 'middle', 'bottom'].includes(c.valign) ? c.valign : 'middle'), 'data-path': cp,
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
    locale: opts.locale || 'en-US', currency: opts.currency || 'USD', editing: !!opts.editing, guides: !!opts.guides,
    now: opts.now || new Date(), baseSize: t.font.size, tr: makeTr(dict),
  };
}

// ---------- splitting content that does not fit in the rest of a page
function wordEnds(root) {
  const pts = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(n.data))) pts.push([n, m.index + m[0].length]);
  }
  return pts;
}

function trimStart(frag) {
  const w = document.createTreeWalker(frag, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode;
    if (n.nodeType === 1) { if (n.tagName === 'BR') { n.remove(); return; } continue; }
    n.data = n.data.replace(/^\s+/, '');
    if (n.data) return;
  }
}

/**
 * Keeps in `el` the largest leading part of its content (whole words) for which fits() is true
 * and returns the rest as a fragment. Returns null (content untouched) when not even one word fits.
 */
function splitContent(el, fits) {
  const orig = el.cloneNode(true);
  const pts = wordEnds(orig);
  const head = (k) => { const r = document.createRange(); r.setStart(orig, 0); r.setEnd(pts[k - 1][0], pts[k - 1][1]); return r.cloneContents(); };
  let lo = 0, hi = pts.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    el.replaceChildren(head(mid));
    if (fits()) lo = mid; else hi = mid;
  }
  if (lo === 0) { el.replaceChildren(...orig.cloneNode(true).childNodes); return null; }
  el.replaceChildren(head(lo));
  const r = document.createRange();
  r.setStart(pts[lo - 1][0], pts[lo - 1][1]);
  r.setEnd(orig, orig.childNodes.length);
  const rest = r.cloneContents();
  trimStart(rest);
  return rest.textContent.trim() ? rest : null;
}

/** Splits a table row whose cells are taller than a whole page. Returns the continuation row or null. */
function splitRow(tr, fits) {
  const cells = [...tr.children];
  const full = cells.map((td) => td.textContent);
  const heads = [], rests = [];
  cells.forEach((td) => { td.textContent = ''; });
  cells.forEach((td, i) => {
    td.textContent = full[i];
    if (fits()) { heads[i] = full[i]; rests[i] = ''; } else {
      const rest = splitContent(td, fits);
      if (rest) { heads[i] = td.textContent; rests[i] = rest.textContent; } else { heads[i] = ''; rests[i] = full[i]; }
    }
    td.textContent = '';
  });
  if (!heads.some((s) => s.trim()) || !rests.some((s) => s.trim())) { cells.forEach((td, i) => { td.textContent = full[i]; }); return null; }
  cells.forEach((td, i) => { td.textContent = heads[i]; });
  const cont = tr.cloneNode(true);
  cont.classList.add('ps-cont');
  [...cont.children].forEach((td, i) => { td.textContent = rests[i]; });
  return cont;
}

function renderLabels(t, data, base, pages, newPage) {
  const L = t.labels;
  const list = listOf(data, L.source);
  const cols = clamp(num(L.columns, 1) | 0, 1, 50), rowsN = clamp(num(L.rows, 1) | 0, 1, 100);
  const per = cols * rowsN;
  const skip = clamp(num(L.skip, 0) | 0, 0, per - 1);
  const count = list.length ? list.length + skip : base.editing ? per : 0;
  const m = t.page.margins;
  const lw = num(L.width, 50), lh = num(L.height, 25);
  let page = pages[0];
  for (let i = 0; i < count; i++) {
    const slot = i % per;
    if (i && slot === 0) page = newPage();
    if (!page.labels) { page.labels = h('div', { class: 'ps-layer ps-layer-labels' }); page.el.append(page.labels); }
    const r = Math.floor(slot / cols), c = slot % cols;
    const cell = h('div', { class: 'ps-lbl' + (L.outline !== false ? ' ps-outline' : ''), 'data-path': 'labels', style: {
      left: num(m.left, 0) + c * (lw + num(L.gapX, 0)) + 'mm', top: num(m.top, 0) + r * (lh + num(L.gapY, 0)) + 'mm', width: lw + 'mm', height: lh + 'mm',
    } });
    page.labels.append(cell);
    if (i < skip) continue;
    const rec = list[i - skip];
    const d = rec && typeof rec === 'object' ? Object.assign({}, data, rec, { $index: i - skip + 1 }) : data;
    renderFloatItems(cell, L.elements, 'labels.elements', d, Object.assign({}, base, { float: true, page: 1, pages: 1 }));
  }
}

function addLayers(p, t, data, ctx) {
  const bg = t.background;
  if (bg && bg.src && (bg.print !== false || ctx.editing || ctx.guides)) {
    const src = safeURL(interpolate(bg.src, data, ctx));
    if (src) {
      p.el.prepend(h('div', { class: 'ps-layer ps-layer-bg', style: { opacity: clamp(num(bg.opacity, 1), 0, 1) } },
        h('img', { class: 'ps-bg-img', src, alt: '', style: { objectFit: bg.fit === 'stretch' ? 'fill' : bg.fit === 'cover' ? 'cover' : 'contain' } })));
    }
  }
  const wm = t.watermark;
  if (wm && wm.text) {
    const txt = interpolate(wm.text, data, ctx);
    const angle = num(wm.angle, 45);
    if (txt) {
      p.el.append(h('div', { class: 'ps-layer ps-layer-wm' + (wm.layer === 'back' ? ' back' : '') }, h('div', {
        class: 'ps-wm', 'data-ps-watermark': angle,
        style: { transform: `translate(-50%,-50%) rotate(${-angle}deg)`, fontSize: num(wm.fontSize, 60) + 'pt', color: safeColor(wm.color) || '#9ca3af', opacity: clamp(num(wm.opacity, 0.15), 0, 1), fontFamily: wm.fontFamily || '' },
      }, txt)));
    }
  }
  if (t.floating.length) {
    const layer = h('div', { class: 'ps-layer ps-layer-float' });
    renderFloatItems(layer, t.floating, 'floating', data, Object.assign({}, ctx, { float: true }));
    p.el.append(layer);
  }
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
  const labelsMode = !!(t.labels && t.labels.enabled);
  const pages = [];
  const newPage = () => { const p = buildShell(t, dims, pages.length, labelsMode); container.append(p.el); pages.push(p); return p; };
  let page = newPage();
  const fits = () => page.body.scrollHeight <= page.body.clientHeight + 0.5;
  const nextPage = () => { page = newPage(); return page; };

  /** Places a block; text that does not fit continues on the next page. */
  const place = (el, b) => {
    const splittable = b.type === 'text' && !b.autoShrink && !b.keepTogether;
    let cur = el;
    for (let guard = 0; guard < 1000; guard++) {
      page.body.append(cur);
      if (fits()) return;
      const alone = page.body.children.length === 1;
      if (!splittable) {
        if (!alone) { cur.remove(); nextPage(); page.body.append(cur); }
        return;
      }
      const mb = cur.style.marginBottom;
      cur.style.marginBottom = '0';
      if (fits()) return;
      const rest = splitContent(cur, fits);
      if (!rest) {
        cur.style.marginBottom = mb;
        if (alone) return; // not even one line fits on an empty page: it is clipped
        cur.remove(); nextPage();
        continue;
      }
      const cont = cur.cloneNode(false);
      cont.classList.add('ps-cont');
      cont.style.marginTop = '0';
      cont.style.marginBottom = mb;
      cont.append(rest);
      nextPage();
      cur = cont;
    }
  };

  if (labelsMode) renderLabels(t, data, base, pages, newPage);
  else {
    t.body.forEach((b, i) => {
      const path = 'body.' + i;
      if (!b || typeof b !== 'object') return;
      if (b.type === 'pagebreak') {
        page.body.append(h('div', { class: 'ps-block ps-pb', 'data-path': path, 'data-label': base.tr('Page break') }));
        nextPage();
        return;
      }
      if (b.type !== 'table') { place(renderBlock(b, path, data, base), b); return; }

      const list = listOf(data, b.source);
      const cols = visibleColumns(b);
      let shell = tableShell(b, cols, path, true);
      place(shell.wrap, b);

      const newShell = () => { nextPage(); shell = tableShell(b, cols, path, b.repeatHeader !== false); page.body.append(shell.wrap); };
      const addRow = (tr) => {
        shell.tbody.append(tr);
        if (fits()) return;
        tr.remove();
        if (!shell.tbody.children.length && page.body.children.length > 1) {
          // not even one row fits under the table header: move the whole table to the next page
          shell.wrap.remove(); nextPage(); page.body.append(shell.wrap);
        } else if (shell.tbody.children.length) newShell();
        shell.tbody.append(tr);
        // a single row taller than a page: its cells continue on the next pages
        for (let guard = 0; !fits() && guard < 200; guard++) {
          const rest = splitRow(tr, fits);
          if (!rest) break;
          newShell();
          shell.tbody.append(rest);
          tr = rest;
        }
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
  }

  const n = pages.length;
  pages.forEach((p, idx) => {
    const ctx = Object.assign({}, base, { page: idx + 1, pages: n });
    if (p.header) fillSection(p.header, t.header, 'header', data, ctx);
    if (p.footer) fillSection(p.footer, t.footer, 'footer', data, ctx);
    addLayers(p, t, data, ctx);
  });
  shrinkAll(container);
  return { pages: n, dims };
}

// ------------------------------------------------------------------ outputs: HTML, viewer, print, PDF, PNG, Excel, Word
function offscreenHost() {
  injectCSS();
  const host = h('div', { style: { position: 'absolute', left: '-30000px', top: '0' } });
  document.body.append(host);
  return host;
}

const escapeText = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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
      html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeText(opts.title)}</title><style>${DOC_CSS}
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

async function withRendered(template, data, opts, fn) {
  const host = offscreenHost();
  try {
    const res = renderDocument(template, data, host, Object.assign({}, opts, { editing: false }));
    await waitImages(host);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    return await fn([...host.querySelectorAll('.ps-page')], res.dims);
  } finally {
    host.remove();
  }
}

async function toCanvases(template, data, opts = {}) {
  const html2canvas = await lib('html2canvas', 'html2canvas');
  return withRendered(template, data, opts, async (pageEls, dims) => {
    const scale = (opts.dpi || 200) / 96;
    const canvases = [];
    for (const pageEl of pageEls) canvases.push(await html2canvas(pageEl, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false }));
    return { canvases, dims };
  });
}

/** One image Blob per page. */
async function toImages(template, data, opts = {}) {
  const { canvases } = await toCanvases(template, data, opts);
  return Promise.all(canvases.map((c) => new Promise((r) => c.toBlob(r, opts.type || 'image/png'))));
}

/**
 * PDF Blob with the exact physical page size.
 * opts.mode: 'vector' (default: selectable text, sharp lines) or 'raster' (one image per page, pixel-identical to the screen).
 */
async function toPDF(template, data, opts = {}) {
  await lib('jspdf', 'jspdf');
  const { jsPDF } = G.jspdf;
  if (opts.mode === 'raster') {
    const { canvases, dims } = await toCanvases(template, data, Object.assign({ dpi: 200 }, opts));
    const orient = dims.w > dims.h ? 'l' : 'p';
    const pdf = new jsPDF({ orientation: orient, unit: 'mm', format: [dims.w, dims.h], compress: true });
    canvases.forEach((c, i) => {
      if (i) pdf.addPage([dims.w, dims.h], orient);
      pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, dims.w, dims.h, undefined, 'FAST');
    });
    return pdf.output('blob');
  }
  return withRendered(template, data, opts, async (pageEls, dims) => (await pagesToVectorPDF(jsPDF, pageEls, dims, opts)).output('blob'));
}

const officeOpts = (opts = {}) => Object.assign({ totalLabel: rendererContext(normalize(null), opts).tr('Total') }, opts);

// ------------------------------------------------------------------ editor
const svgIcon = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="${d}"/></svg>`;
const ICONS = {
  left: svgIcon('M2 3h12M2 6.5h8M2 10h12M2 13.5h8'),
  center: svgIcon('M2 3h12M4 6.5h8M2 10h12M4 13.5h8'),
  right: svgIcon('M2 3h12M6 6.5h8M2 10h12M6 13.5h8'),
  edit: svgIcon('M10.5 2.5l3 3L6 13H3v-3z'),
  aLeft: svgIcon('M2 1v14M5 4h9M5 10h5'),
  aCenterH: svgIcon('M8 1v14M3 4h10M5 10h6'),
  aRight: svgIcon('M14 1v14M2 4h9M6 10h5'),
  aTop: svgIcon('M1 2h14M4 5v9M10 5v5'),
  aMiddle: svgIcon('M1 8h14M4 3v10M10 5v6'),
  aBottom: svgIcon('M1 14h14M4 2v9M10 6v5'),
  distH: svgIcon('M1 2v12M15 2v12M6 5v6M10 5v6'),
  distV: svgIcon('M2 1h12M2 15h12M5 6h6M5 10h6'),
};

/** Path of a free-position element: "floating.N" or "labels.elements.N". */
const isFloat = (path) => /^(floating\.\d+|labels\.elements\.\d+)$/.test(path || '');

function kindOf(path) {
  const p = path.split('.');
  if (isFloat(path)) return 'float';
  if (p.length === 1) return p[0] === 'body' ? 'bodyroot' : p[0] === 'labels' ? 'labels' : 'section';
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
  shape: () => ({ type: 'shape', shape: 'rect', height: 12, borderWidth: 0.75, borderColor: '#333333', borderStyle: 'solid' }),
  barcode: () => ({ type: 'barcode', format: 'code128', value: '123456789012', height: 12, moduleWidth: 0.33, showText: true }),
  qrcode: () => ({ type: 'qrcode', value: 'https://example.com', size: 22, ecc: 'M' }),
};
/** Size of a new free-position element, in mm. */
const FLOAT_SIZE = { text: [60, 8], image: [30, 20], line: [60, 0], shape: [40, 20], barcode: [50, 18], qrcode: [22, 22] };
const BARCODE_INFO = {
  code128: ['Code 128', 'Letters, digits and symbols, any length.'],
  ean13: ['EAN-13', '12 digits (the check digit is added) or 13 digits.'],
  ean8: ['EAN-8', '7 digits (the check digit is added) or 8 digits.'],
  upca: ['UPC-A', '11 digits (the check digit is added) or 12 digits.'],
};
const BODY_ONLY = new Set(['table', 'pagebreak']);
const ALL_TABS = ['page', 'header', 'footer', 'body', 'floating', 'labels'];

class Studio {
  constructor(opts = {}) {
    this.opts = Object.assign({ fileName: 'document', locale: 'en-US', currency: 'USD' }, opts);
    const dict = Object.assign({}, locales[opts.lang || config.lang], config.labels, opts.labels);
    this.tr = makeTr(dict);
    if (!this.opts.title) this.opts.title = this.tr('Print layout');
    this.renderOpts = { locale: this.opts.locale, currency: this.opts.currency, lang: opts.lang, labels: opts.labels };
    this.disabled = new Set(opts.disable || []);
    this.t = normalize(opts.template);
    this.data = opts.data || {};
    this.tabs = ALL_TABS.filter((k) => this.can(k) && (!opts.tabs || opts.tabs.includes(k)));
    this.tab = this.tabs[0];
    this.multi = [];
    this.rulers = this.can('rulers') && opts.rulers !== false;
    this.snap = this.can('snap') && opts.snap !== false;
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
    if (b.type === 'text') {
      const s = (b.rich ? richToText(b.value) : String(b.value || '')).replace(/\s+/g, ' ');
      return '“' + (s.length > 30 ? s.slice(0, 30) + '…' : s) + '”';
    }
    if (b.type === 'table') return this.tr('Table: {source}', { source: b.source });
    if (b.type === 'barcode' || b.type === 'qrcode') return this.tr(BLOCK_LABELS[b.type]) + ': ' + String(b.value || '').slice(0, 24);
    return this.tr(BLOCK_LABELS[b.type] || b.type);
  }

  /** Variables offered in menus; label elements also get the fields of one record of the label source. */
  vars(path) {
    const out = flattenVars(this.data).filter((k) => !/logo|image/i.test(k));
    if (path && path.startsWith('labels.') && this.t.labels) {
      const first = listOf(this.data, this.t.labels.source)[0];
      if (first) out.unshift(...flattenVars(first), '$index');
    }
    return out.concat(['page', 'pages', 'date', 'time']);
  }

  // ---------- layout
  _build() {
    injectCSS();
    const tr = this.tr;
    this.pagesEl = h('div', { class: 'ps-pages' });
    // Pages are always laid out at 100% and only SCALED visually (transform), so line breaks
    // on screen are identical to the printed ones.
    this.sizer = h('div', { class: 'ps-sizer' }, this.pagesEl);
    this.toolbar = h('div', { class: 'ps-toolbar', hidden: true });
    this.dropInd = h('div', { class: 'ps-drop', hidden: true });
    this.viewer = h('div', { class: 'ps-viewer' }, this.sizer, this.toolbar, this.dropInd);
    const guides = !this.opts.readOnly && this.can('rulers');
    this.rulerX = h('div', { class: 'ps-ruler ps-ruler-x', title: guides ? tr('Drag down to create a horizontal guide') : null }, h('canvas'));
    this.rulerY = h('div', { class: 'ps-ruler ps-ruler-y', title: guides ? tr('Drag right to create a vertical guide') : null }, h('canvas'));
    this.stage = h('div', { class: 'ps-stage' + (this.rulers ? ' rulers' : '') }, h('div', { class: 'ps-ruler ps-ruler-c' }), this.rulerX, this.rulerY, this.viewer);
    this.left = h('aside', { class: 'ps-left' });
    this.right = h('aside', { class: 'ps-right' });
    this.top = h('div', { class: 'ps-top' });
    this.tipEl = h('div', { class: 'ps-tip', hidden: true });
    const modal = h('div', { class: 'ps-modal', role: 'dialog', 'aria-label': this.opts.title },
      this.top, h('div', { class: 'ps-main' }, this.tabs.length ? this.left : null, this.stage, this.opts.readOnly ? null : this.right), this.tipEl);
    const embedded = !!this.opts.container;
    this.el = h('div', { class: 'ps-root ' + (embedded ? 'ps-embedded' : 'ps-overlay') }, modal);
    if (this.opts.className) this.el.className += ' ' + this.opts.className;
    applyTheme(this.el, Object.assign({}, config.theme, this.opts.theme));
    this._buildTop();
    this._bindPreview();
    this.viewer.addEventListener('scroll', () => this.drawRulers(), { passive: true });
    if (guides) {
      this.rulerX.addEventListener('pointerdown', (e) => this._guideDrag(e, 'y', null));
      this.rulerY.addEventListener('pointerdown', (e) => this._guideDrag(e, 'x', null));
    }
    this._onKey = (e) => this._key(e);
    this._onResize = () => { if (this.zoom === 'fit') this.applyZoom(); else this.drawRulers(); };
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
    const toggle = (id, label, title, key) => (this.can(id) ? b(tr(label), (e) => {
      this[key] = !this[key];
      e.currentTarget.classList.toggle('on', this[key]);
      if (key === 'rulers') { this.stage.classList.toggle('rulers', this.rulers); this.applyZoom(); this.render(); }
    }, 'ps-btn-sm' + (this[key] ? ' on' : ''), tr(title)) : null);
    const exports = [
      ['pdf', 'PDF', 'PDF with selectable text and the exact page size'],
      ['png', 'PNG', 'One image per page'],
      ['xlsx', 'Excel', 'Spreadsheet with the tables (numbers stay numbers)'],
      ['docx', 'Word', 'Editable Word document with header, footer and tables'],
    ].filter(([k]) => this.can('export.' + k));
    let exportEl = null;
    if (exports.length === 1) {
      const [k, l, t] = exports[0];
      exportEl = b(tr(l), (e) => this.exportAct(e.currentTarget, k), '', tr(t));
    } else if (exports.length) {
      const menu = h('div', { class: 'ps-menu', hidden: true });
      const btn = b(tr('Export') + ' ▾', () => { menu.hidden = !menu.hidden; }, '', tr('Download as PDF, image, Excel or Word'));
      menu.append(...exports.map(([k, l, t]) => h('div', { title: tr(t), onclick: () => { menu.hidden = true; this.exportAct(btn, k); } }, tr(l))));
      exportEl = h('div', { class: 'ps-dd' }, btn, menu);
      this._closeMenus = (e) => { if (!exportEl.contains(e.target)) menu.hidden = true; };
      document.addEventListener('pointerdown', this._closeMenus);
    }
    this.top.append(...[
      h('div', { class: 'ps-title' }, this.opts.title),
      this.opts.readOnly ? null : h('div', { class: 'ps-group' }, this.undoBtn, this.redoBtn),
      this.can('zoom') ? h('div', { class: 'ps-group' },
        b('−', () => this.setZoom(-0.1), '', tr('Zoom out')), this.zoomEl, b('+', () => this.setZoom(0.1), '', tr('Zoom in')),
        b(tr('Fit'), () => { this.zoom = 'fit'; this.applyZoom(); }, 'ps-btn-sm', tr('Fit to width'))) : null,
      this.opts.readOnly ? null : h('div', { class: 'ps-group' },
        toggle('rulers', 'Rulers', 'Show rulers and guides', 'rulers'),
        toggle('snap', 'Snap', 'Snap free elements to guides, margins and other elements (hold Alt to ignore)', 'snap')),
      this.statusEl,
      h('div', { class: 'ps-spacer' }),
      this.opts.onSave && this.can('save') ? (this.saveBtn = b(tr('Save template'), () => this.save())) : null,
      exportEl,
      this.can('export.print') ? b(tr('Print'), (e) => this.exportAct(e.currentTarget, 'print'), 'ps-btn-primary') : null,
      modal || this.opts.onClose ? b('✕', () => this.close(), '', tr('Close')) : null].filter(Boolean));
  }

  _bindPreview() {
    const pe = this.pagesEl;
    pe.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (this.editing && this.editing.el.contains(e.target)) return;
      if (this.editing) this.finishInline();
      if (e.target.closest('.ps-handle, .ps-fh, .ps-guide')) return;
      const fl = e.target.closest('.ps-float');
      if (fl && !this.opts.readOnly) { this._floatDown(e, fl); return; }
      const n = e.target.closest('[data-path]');
      if (!this.opts.readOnly && (e.shiftKey || !n || n.dataset.path === 'body' || n.dataset.path === 'labels')) {
        const pageEl = e.target.closest('.ps-page');
        if (pageEl && this._marquee(e, pageEl, n)) return;
      }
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
    const group = this.multi.length > 1 ? this.multi : [this.sel];
    if ((k === 'Delete' || k === 'Backspace') && ['block', 'column', 'row', 'float'].includes(kind) && this.can('structure') && group.every((p) => this.canEdit(p))) {
      e.preventDefault();
      if (group.length > 1) this.removeMany(group); else this.remove(this.sel);
    } else if (k === 'Escape') {
      this.select(null);
    } else if (k === 'Enter' && (kind === 'block' || kind === 'float')) {
      const el = this.pagesEl.querySelector(`[data-path="${this.sel}"]`);
      if (el) { e.preventDefault(); this.startInline(this.sel, el); }
    } else if (/^Arrow/.test(k) && this.can('position') && group.every((p) => this.canEdit(p))) {
      // fine positioning: arrows = 0.5 mm; Shift + arrows = 2 mm
      const step = e.shiftKey ? 2 : 0.5;
      const vertical = k === 'ArrowUp' || k === 'ArrowDown';
      const dir = k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : 1;
      if (kind === 'float') {
        e.preventDefault();
        this.change(() => group.forEach((p) => {
          const b = resolve(this.t, p);
          const axis = vertical ? 'y' : 'x';
          b[axis] = round(num(b[axis], 0) + dir * step, 2);
        }), { key: 'nudge:' + group.join(','), panels: true });
      } else if (kind === 'block') {
        e.preventDefault();
        const b = resolve(this.t, this.sel);
        const axis = vertical ? 'offsetY' : 'offsetX';
        this.change(() => { b[axis] = round((b[axis] || 0) + dir * step, 2) || undefined; }, { key: 'nudge:' + this.sel, panels: true });
      }
    }
  }

  // ---------- free-position elements: move, resize, snap, marquee
  _mmPerPx() { return 1 / (PX_PER_MM * (this.currentZoom || 1)); }

  /** Size in mm of a free element (template values, or measured when auto). */
  floatBox(path) {
    const b = resolve(this.t, path);
    const el = this.pagesEl.querySelector(`[data-path="${path}"]`);
    return {
      x: num(b.x, 0), y: num(b.y, 0),
      w: b.width ? num(b.width, 0) : el ? el.offsetWidth / PX_PER_MM : 10,
      h: b.type === 'line' ? (el ? el.offsetHeight / PX_PER_MM : 0) : b.height ? num(b.height, 0) : el ? el.offsetHeight / PX_PER_MM : 10,
    };
  }

  /** Size in mm of the frame free elements are positioned in (the page or one label). */
  floatFrame(path) {
    if (path.startsWith('labels.')) { const L = this.t.labels; return { w: num(L.width, 50), h: num(L.height, 25), page: false }; }
    const d = pageDims(this.t.page);
    return { w: d.w, h: d.h, page: true };
  }

  _floatDown(e, el) {
    const path = el.dataset.path;
    if (!this.can(path.split('.')[0])) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); this.toggleMulti(path); return; }
    const was = this.sel === path && this.multi.length <= 1;
    if (!this.multi.includes(path)) this.select(path);
    else { this.sel = path; this.highlight(); }
    this._wasSel = was;
    if (!this.can('position') || !this.multi.every((p) => this.canEdit(p))) return;
    const items = this.multi.map((p) => ({ p, b: resolve(this.t, p), box: this.floatBox(p) }));
    const frame = this.floatFrame(path);
    const k = this._mmPerPx();
    const x0 = e.clientX, y0 = e.clientY;
    const bbox = items.reduce((a, it) => ({ l: Math.min(a.l, it.box.x), t: Math.min(a.t, it.box.y), r: Math.max(a.r, it.box.x + it.box.w), b: Math.max(a.b, it.box.y + it.box.h) }), { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity });
    const targets = this._snapTargets(path, el.parentElement, items.map((it) => it.p), frame);
    let dx = 0, dy = 0, moved = false;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      let mx = (ev.clientX - x0) * k, my = (ev.clientY - y0) * k;
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      this._wasSel = false;
      this._clearSnap();
      if (this.snap && !ev.altKey) {
        const thr = 6 * k;
        const sx = this._snapAxis([bbox.l + mx, (bbox.l + bbox.r) / 2 + mx, bbox.r + mx], targets.xs, thr);
        const sy = this._snapAxis([bbox.t + my, (bbox.t + bbox.b) / 2 + my, bbox.b + my], targets.ys, thr);
        if (sx) { mx += sx.d; this._showSnap(el.parentElement, 'x', sx.at); }
        if (sy) { my += sy.d; this._showSnap(el.parentElement, 'y', sy.at); }
      }
      dx = round(mx, 1); dy = round(my, 1);
      items.forEach((it) => this.pagesEl.querySelectorAll(`[data-path="${it.p}"]`).forEach((n) => {
        n.style.left = it.box.x + dx + 'mm';
        n.style.top = it.box.y + dy + 'mm';
      }));
      this._handlesFollow();
      this._tip(ev, `x ${this.fmtMM(bbox.l + dx)}  y ${this.fmtMM(bbox.t + dy)} mm`);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      this._clearSnap();
      this._tip(null);
      if (moved && (dx || dy)) {
        this.change(() => items.forEach((it) => { it.b.x = round(it.box.x + dx, 1); it.b.y = round(it.box.y + dy, 1); }), { panels: true });
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** Lines a moving element can snap to, in mm of its frame. */
  _snapTargets(path, container, exclude, frame) {
    const xs = [0, frame.w / 2, frame.w], ys = [0, frame.h / 2, frame.h];
    if (frame.page) {
      const m = this.t.page.margins;
      xs.push(num(m.left, 0), frame.w - num(m.right, 0));
      ys.push(num(m.top, 0), frame.h - num(m.bottom, 0));
      const g = this.t.guides || {};
      (g.x || []).forEach((v) => xs.push(+v));
      (g.y || []).forEach((v) => ys.push(+v));
    }
    const base = parentInfo(path).base;
    (resolve(this.t, base) || []).forEach((b, i) => {
      const p = `${base}.${i}`;
      if (exclude.includes(p) || !container.querySelector(`[data-path="${p}"]`)) return;
      const r = this.floatBox(p);
      xs.push(r.x, r.x + r.w / 2, r.x + r.w);
      ys.push(r.y, r.y + r.h / 2, r.y + r.h);
    });
    return { xs, ys };
  }

  _snapAxis(edges, lines, thr) {
    let best = null;
    for (const e of edges) for (const l of lines) {
      const d = l - e;
      if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: l };
    }
    return best;
  }

  _showSnap(container, axis, at) {
    const line = h('div', { class: 'ps-snap ps-snap-' + axis, style: axis === 'x' ? { left: at + 'mm' } : { top: at + 'mm' } });
    container.append(line);
  }

  _clearSnap() { this.pagesEl.querySelectorAll('.ps-snap').forEach((n) => n.remove()); }

  /** Rubber-band selection of free elements. Returns false when the pointer did not start a selection. */
  _marquee(e, pageEl) {
    if (!this.can('floating') && !this.can('labels')) return false;
    const pr = pageEl.getBoundingClientRect();
    const k = this._mmPerPx();
    const sx = (e.clientX - pr.left) * k, sy = (e.clientY - pr.top) * k;
    let box = null, active = false;
    const additive = e.shiftKey;
    const startMulti = additive ? this.multi.slice() : [];
    const move = (ev) => {
      if (!active && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      if (!active) { active = true; box = h('div', { class: 'ps-marquee' }); pageEl.append(box); }
      const cx = (ev.clientX - pr.left) * k, cy = (ev.clientY - pr.top) * k;
      const l = Math.min(sx, cx), t = Math.min(sy, cy), w = Math.abs(cx - sx), hh = Math.abs(cy - sy);
      Object.assign(box.style, { left: l + 'mm', top: t + 'mm', width: w + 'mm', height: hh + 'mm' });
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (!active) {
        if (!additive) { const n = ev.target.closest && ev.target.closest('[data-path]'); this.select(n && pageEl.contains(n) ? n.dataset.path : null); }
        return;
      }
      const r = box.getBoundingClientRect();
      box.remove();
      const hits = [];
      pageEl.querySelectorAll('.ps-float').forEach((f) => {
        const q = f.getBoundingClientRect();
        if (q.right >= r.left && q.left <= r.right && q.bottom >= r.top && q.top <= r.bottom && !hits.includes(f.dataset.path)) hits.push(f.dataset.path);
      });
      const base = (startMulti[0] || hits[0] || '').replace(/\.\d+$/, '');
      const all = startMulti.concat(hits.filter((p) => p.startsWith(base + '.') && !startMulti.includes(p) && this.can(p.split('.')[0])));
      this.multi = all;
      this.sel = all[all.length - 1] || null;
      if (this.sel && this.tabs.includes(this.sel.split('.')[0])) this.tab = this.sel.split('.')[0];
      this.highlight(); this.renderPanels(); this.renderToolbar();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    return true;
  }

  /** Resize handles of the selected free element (editor only). */
  _floatHandles() {
    this.pagesEl.querySelectorAll('.ps-fh').forEach((n) => n.remove());
    const s = this.sel;
    if (!isFloat(s) || this.multi.length > 1 || !this.can('position') || !this.canEdit(s) || this.opts.readOnly) return;
    const b = resolve(this.t, s);
    const dirs = b.type === 'line' ? ['w', 'e'] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    this.pagesEl.querySelectorAll(`.ps-float[data-path="${s}"]`).forEach((el) => {
      dirs.forEach((d) => {
        const hd = h('div', { class: 'ps-fh ps-fh-' + d, 'data-dir': d, title: this.tr('Drag to resize (Shift keeps the proportions)') });
        hd.addEventListener('pointerdown', (e) => this._resizeFloat(e, s, d, el, hd));
        el.parentElement.append(hd);
        hd._target = el;
      });
    });
    this._handlesFollow();
  }

  _handlesFollow() {
    this.pagesEl.querySelectorAll('.ps-fh').forEach((hd) => {
      const el = hd._target;
      const d = hd.dataset.dir;
      const l = parseFloat(el.style.left) || 0, t = parseFloat(el.style.top) || 0;
      const w = el.offsetWidth / PX_PER_MM, hh = el.offsetHeight / PX_PER_MM;
      hd.style.left = l + (d.includes('w') ? 0 : d.includes('e') ? w : w / 2) + 'mm';
      hd.style.top = t + (d.includes('n') ? 0 : d.includes('s') ? hh : hh / 2) + 'mm';
    });
  }

  _resizeFloat(e, path, dir, el, handle) {
    const b = resolve(this.t, path);
    const box = this.floatBox(path);
    const k = this._mmPerPx();
    const ratio = box.w / (box.h || 1);
    const x0 = e.clientX, y0 = e.clientY;
    const els = [...this.pagesEl.querySelectorAll(`.ps-float[data-path="${path}"]`)];
    let r = box;
    this._pointerDrag(e, handle, (ev) => {
      const dx = (ev.clientX - x0) * k, dy = (ev.clientY - y0) * k;
      let { x, y, w, h: hh } = box;
      if (dir.includes('e')) w = box.w + dx;
      if (dir.includes('w')) { w = box.w - dx; x = box.x + dx; }
      if (dir.includes('s')) hh = box.h + dy;
      if (dir.includes('n')) { hh = box.h - dy; y = box.y + dy; }
      w = Math.max(2, w); hh = Math.max(2, hh);
      if ((b.type === 'qrcode' || ev.shiftKey) && b.type !== 'line') {
        if (dir === 'n' || dir === 's') w = hh * ratio; else hh = w / ratio;
        if (dir.includes('n')) y = box.y + box.h - hh;
        if (dir.includes('w')) x = box.x + box.w - w;
      }
      r = { x: round(x, 1), y: round(y, 1), w: round(w, 1), h: round(hh, 1) };
      els.forEach((n) => Object.assign(n.style, { left: r.x + 'mm', top: r.y + 'mm', width: r.w + 'mm', height: b.type === 'line' ? '' : r.h + 'mm' }));
      this._handlesFollow();
      this._tip(ev, `${this.fmtMM(r.w)} × ${this.fmtMM(r.h)} mm`);
    }, () => {
      if (r === box) return;
      this.change(() => { b.x = r.x; b.y = r.y; b.width = r.w; if (b.type !== 'line') b.height = r.h; }, { panels: true });
    });
  }

  toggleMulti(path) {
    const base = path.replace(/\.\d+$/, '');
    let m = this.multi.filter((p) => p.replace(/\.\d+$/, '') === base);
    if (m.includes(path)) m = m.filter((p) => p !== path); else m.push(path);
    this.multi = m;
    this.sel = m[m.length - 1] || null;
    this.highlight(); this.renderPanels(); this.renderToolbar();
  }

  /** Aligns or distributes free elements; with one element, relative to its page or label. */
  alignFloats(paths, how) {
    const items = paths.map((p) => ({ b: resolve(this.t, p), r: this.floatBox(p) }));
    let ref;
    if (items.length === 1) { const f = this.floatFrame(paths[0]); ref = { l: 0, t: 0, r: f.w, b: f.h }; }
    else ref = items.reduce((a, it) => ({ l: Math.min(a.l, it.r.x), t: Math.min(a.t, it.r.y), r: Math.max(a.r, it.r.x + it.r.w), b: Math.max(a.b, it.r.y + it.r.h) }), { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity });
    this.change(() => {
      if (how === 'distH' || how === 'distV') {
        const hz = how === 'distH';
        const sorted = items.slice().sort((a, b) => (hz ? a.r.x - b.r.x : a.r.y - b.r.y));
        const total = sorted.reduce((s, it) => s + (hz ? it.r.w : it.r.h), 0);
        const gap = ((hz ? ref.r - ref.l : ref.b - ref.t) - total) / (sorted.length - 1);
        let pos = hz ? ref.l : ref.t;
        sorted.forEach((it) => { if (hz) it.b.x = round(pos, 1); else it.b.y = round(pos, 1); pos += (hz ? it.r.w : it.r.h) + gap; });
        return;
      }
      items.forEach(({ b, r }) => {
        if (how === 'left') b.x = round(ref.l, 1);
        if (how === 'centerH') b.x = round((ref.l + ref.r - r.w) / 2, 1);
        if (how === 'right') b.x = round(ref.r - r.w, 1);
        if (how === 'top') b.y = round(ref.t, 1);
        if (how === 'middle') b.y = round((ref.t + ref.b - r.h) / 2, 1);
        if (how === 'bottom') b.y = round(ref.b - r.h, 1);
      });
    }, { panels: true });
  }

  // ---------- rulers and guides
  drawRulers() {
    if (!this.rulers || !this.stage.classList.contains('rulers')) return;
    const first = this.pagesEl.querySelector('.ps-page');
    if (!first) return;
    const ppm = PX_PER_MM * (this.currentZoom || 1);
    const cs = getComputedStyle(this.el);
    const ink = cs.getPropertyValue('--ps-muted').trim() || '#64748b';
    const accent = cs.getPropertyValue('--ps-primary').trim() || '#2563eb';
    const minor = ppm >= 6 ? 1 : ppm >= 2.5 ? 2 : 5;
    const major = ppm >= 2.5 ? 10 : ppm >= 1 ? 20 : 50;
    const m = this.t.page.margins;
    const draw = (box, horizontal) => {
      const cv = box.firstChild;
      const dpr = window.devicePixelRatio || 1;
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H) return;
      cv.width = W * dpr; cv.height = H * dpr;
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      const c = cv.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      c.font = '9px system-ui, sans-serif';
      c.lineWidth = 1;
      const br = box.getBoundingClientRect();
      const pages = horizontal ? [first] : [...this.pagesEl.querySelectorAll('.ps-page')];
      for (const pg of pages) {
        const pr = pg.getBoundingClientRect();
        const origin = horizontal ? pr.left - br.left : pr.top - br.top;
        const len = (horizontal ? pr.width : pr.height) / ppm;
        if (origin > (horizontal ? W : H) || origin + len * ppm < 0) continue;
        // printable area
        const a = horizontal ? [num(m.left, 0), len - num(m.right, 0)] : [num(m.top, 0), len - num(m.bottom, 0)];
        c.fillStyle = 'rgba(0,0,0,.06)';
        if (horizontal) { c.fillRect(origin, 0, a[0] * ppm, H); c.fillRect(origin + a[1] * ppm, 0, (len - a[1]) * ppm, H); }
        else { c.fillRect(0, origin, W, a[0] * ppm); c.fillRect(0, origin + a[1] * ppm, W, (len - a[1]) * ppm); }
        c.strokeStyle = ink; c.fillStyle = ink;
        c.beginPath();
        for (let mm = 0; mm <= len + 0.01; mm += minor) {
          const p = Math.round(origin + mm * ppm) + 0.5;
          const size = mm % major === 0 ? 0.6 : mm % 5 === 0 ? 0.38 : 0.22;
          if (horizontal) { c.moveTo(p, H); c.lineTo(p, H - H * size); } else { c.moveTo(W, p); c.lineTo(W - W * size, p); }
        }
        c.stroke();
        for (let mm = 0; mm <= len + 0.01; mm += major) {
          const p = origin + mm * ppm;
          if (horizontal) c.fillText(String(mm), p + 2, 9);
          else { c.save(); c.translate(9, p + 2); c.rotate(Math.PI / 2); c.fillText(String(mm), 0, 0); c.restore(); }
        }
        // guides
        c.fillStyle = accent;
        const g = (this.t.guides || {})[horizontal ? 'x' : 'y'] || [];
        g.forEach((v) => { const p = origin + v * ppm; if (horizontal) c.fillRect(p - 1, H - 5, 2, 5); else c.fillRect(W - 5, p - 1, 5, 2); });
      }
    };
    draw(this.rulerX, true);
    draw(this.rulerY, false);
  }

  /** Creates (index null) or moves a guide; dropping it back on a ruler deletes it. */
  _guideDrag(e, axis, index) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const ppm = PX_PER_MM * (this.currentZoom || 1);
    const pageAt = (ev) => {
      const pages = [...this.pagesEl.querySelectorAll('.ps-page')];
      return pages.find((p) => { const r = p.getBoundingClientRect(); return ev.clientY >= r.top && ev.clientY <= r.bottom; }) || pages[0];
    };
    const line = h('div', { class: 'ps-guide ps-guide-' + axis, style: { position: 'fixed', zIndex: 2147483646, pointerEvents: 'none' } });
    const vr = this.viewer.getBoundingClientRect();
    Object.assign(line.style, axis === 'x' ? { top: vr.top + 'px', height: vr.height + 'px', bottom: 'auto' } : { left: vr.left + 'px', width: vr.width + 'px', right: 'auto' });
    this.el.append(line);
    let val = null;
    const move = (ev) => {
      const pr = pageAt(ev).getBoundingClientRect();
      val = round(axis === 'x' ? (ev.clientX - pr.left) / ppm : (ev.clientY - pr.top) / ppm, 1);
      if (axis === 'x') line.style.left = ev.clientX + 'px'; else line.style.top = ev.clientY + 'px';
      this._tip(ev, `${this.fmtMM(val)} mm`);
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      line.remove();
      this._tip(null);
      const inside = ev.clientX > vr.left && ev.clientX < vr.right && ev.clientY > vr.top && ev.clientY < vr.bottom;
      this.change((t) => {
        t.guides = t.guides || {};
        const list = (t.guides[axis] = t.guides[axis] || []);
        if (index != null) list.splice(index, 1);
        if (inside && val != null) list.push(val);
      });
    };
    move(e);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  _drawGuides() {
    const g = this.t.guides;
    if (!this.rulers || !g) return;
    this.pagesEl.querySelectorAll('.ps-page').forEach((pg) => {
      for (const axis of ['x', 'y']) {
        (g[axis] || []).forEach((v, i) => {
          const el = h('div', { class: 'ps-guide ps-guide-' + axis, style: axis === 'x' ? { left: v + 'mm' } : { top: v + 'mm' }, title: this.tr('Drag to move; drop it on the ruler to remove it') });
          el.addEventListener('pointerdown', (e) => this._guideDrag(e, axis, i));
          pg.append(el);
        });
      }
    });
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
    this.multi = this.multi.filter((p) => resolve(this.t, p) !== undefined);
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
    this._drawGuides();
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
        if (!el.classList.contains('ps-float') && this.canEdit(el.dataset.path) && !el.classList.contains('ps-pb')) el.setAttribute('draggable', 'true');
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
    this.drawRulers();
  }

  setZoom(delta) { this.zoom = round(clamp((this.currentZoom || 1) + delta, 0.2, 3)); this.applyZoom(); }

  highlight() {
    this.pagesEl.querySelectorAll('.ps-selected, .ps-multi').forEach((n) => n.classList.remove('ps-selected', 'ps-multi'));
    if (this.sel) this.pagesEl.querySelectorAll(`[data-path="${this.sel}"]`).forEach((n) => n.classList.add('ps-selected'));
    if (this.multi.length > 1) this.multi.forEach((p) => this.pagesEl.querySelectorAll(`[data-path="${p}"]`).forEach((n) => n.classList.add('ps-multi')));
    this._floatHandles();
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
    this.multi = path && isFloat(path) ? [path] : [];
    this.highlight();
    this.renderPanels();
    this.renderToolbar();
  }

  renderPanels() { if (this.tabs.length) this.renderLeft(); if (!this.opts.readOnly) this.renderRight(); }

  // ---------- writing directly on the page
  startInline(path, el) {
    const kind = kindOf(path);
    if (this.editing || (kind !== 'block' && kind !== 'float')) return;
    const b = resolve(this.t, path);
    if (!b || b.type !== 'text' || !this.can('text.content') || !this.can('text.inline') || !this.canEdit(path)) return;
    if (kind === 'block' && this.pagesEl.querySelectorAll(`.ps-body [data-path="${path}"]`).length > 1) {
      // the text continues on the next page: edit it in the side panel
      const ta = this.right.querySelector('textarea[data-id="text.content"]');
      if (ta) ta.focus();
      return;
    }
    this.pagesEl.querySelectorAll('[draggable="true"]').forEach((n) => n.setAttribute('draggable', 'false'));
    el.classList.remove('ps-shrink');
    applyTextStyle(el, b);
    // raw content, with {{variables}} visible while editing
    if (b.rich) el.replaceChildren(sanitizeFragment(b.value)); else el.textContent = b.value ?? '';
    el.contentEditable = 'true';
    el.spellcheck = false;
    el.classList.add('ps-inline');
    const sync = () => {
      const html = sanitizeHTML(el.innerHTML);
      const rich = hasFormatting(html);
      const v = rich ? html : el.innerText.replace(/\n$/, '');
      this.change(() => { b.value = v; if (rich) b.rich = true; else delete b.rich; }, { key: 'inline:' + path, silent: true });
      const ta = this.right.querySelector('textarea[data-id="text.content"]');
      if (ta) ta.value = v;
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.finishInline(); }
      else if ((e.ctrlKey || e.metaKey) && /^[biu]$/i.test(e.key) && !this.can('text.style')) e.preventDefault();
    };
    const onPaste = (e) => {
      // never paste markup: only plain text
      e.preventDefault();
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    };
    const onDrop = (e) => e.preventDefault();
    const onBlur = (e) => {
      // focus moved to the floating toolbar (e.g. its color picker): keep editing
      if (e && e.relatedTarget && this.toolbar.contains(e.relatedTarget)) return;
      this.finishInline();
    };
    el.addEventListener('input', sync);
    el.addEventListener('keydown', onKey);
    el.addEventListener('paste', onPaste);
    el.addEventListener('drop', onDrop);
    el.addEventListener('blur', onBlur);
    this.editing = {
      path, el, b, sync,
      insert: (s) => { el.focus(); document.execCommand('insertText', false, s); },
      cleanup: () => {
        el.removeEventListener('input', sync);
        el.removeEventListener('keydown', onKey);
        el.removeEventListener('paste', onPaste);
        el.removeEventListener('drop', onDrop);
        el.removeEventListener('blur', onBlur);
        el.contentEditable = 'false';
      },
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

  finishInline() {
    if (!this.editing) return;
    const ed = this.editing;
    this.editing = null;
    ed.cleanup();
    this._schedule(true);
  }

  /** True when the user selected part of the text being edited (formatting then applies to the selection only). */
  _rangeSelected() {
    if (!this.editing) return false;
    const s = getSelection();
    return s.rangeCount > 0 && !s.isCollapsed && this.editing.el.contains(s.anchorNode) && this.editing.el.contains(s.focusNode);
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

  /** Bold/italic/underline: on the selected words while editing, on the whole text otherwise. */
  _style(cmd, prop) {
    if (this._rangeSelected() && this.can('text.rich')) {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand(cmd);
      this.editing.sync();
      return;
    }
    this.setTextProp((x) => { x[prop] = !x[prop]; });
  }

  renderToolbar() {
    const tb = this.toolbar;
    const tr = this.tr;
    const s = this.sel;
    const kind = s && kindOf(s);
    const b = (kind === 'block' || kind === 'float') && this.multi.length <= 1 ? resolve(this.t, s) : null;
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
      const hint = this.editing && this.can('text.rich') ? ' — ' + tr('select words to format only them') : '';
      parts.push(btn(`<b>${tr('B')}</b>`, tr('Bold') + hint, () => this._style('bold', 'bold'), b.bold),
        btn(`<i>${tr('I')}</i>`, tr('Italic') + hint, () => this._style('italic', 'italic'), b.italic),
        btn(`<u>${tr('U')}</u>`, tr('Underline') + hint, () => this._style('underline', 'underline'), b.underline));
      if (this.editing && this.can('text.rich')) {
        parts.push(btn('T̶ₓ', tr('Clear the formatting of the selected words'), () => {
          if (!this._rangeSelected()) return;
          document.execCommand('removeFormat');
          this.editing.sync();
        }));
      }
      parts.push(sep());
    }
    if (this.can('text.color')) {
      let saved = null;
      const input = h('input', {
        type: 'color', class: 'ps-tb-color', value: safeColor(b.color) && /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#111111',
        title: tr(this.editing && this.can('text.rich') ? 'Color (of the selected words, or of the whole text)' : 'Text color'),
        onmousedown: () => { saved = this._rangeSelected() ? getSelection().getRangeAt(0).cloneRange() : null; },
        onchange: (e) => {
          const v = e.target.value;
          if (saved && this.editing && this.can('text.rich')) {
            this.editing.el.focus();
            const sl = getSelection();
            sl.removeAllRanges();
            sl.addRange(saved);
            document.execCommand('styleWithCSS', false, true);
            document.execCommand('foreColor', false, v);
            document.execCommand('styleWithCSS', false, false);
            this.editing.sync();
            saved = null;
          } else {
            if (this.editing) this.editing.el.focus();
            this.setTextProp((x) => { x.color = v; });
          }
        },
      });
      parts.push(input, sep());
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
      const menu = h('div', { class: 'ps-menu', hidden: true }, this.vars(s).map((v) => h('div', {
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
    if (d.float) {
      const frame = e.target.closest && e.target.closest(d.base === 'floating' ? '.ps-page' : '.ps-lbl');
      if (!frame || !this.pagesEl.contains(frame)) return null;
      const r = frame.getBoundingClientRect(), k = this._mmPerPx();
      return { float: true, base: d.base, x: round((e.clientX - r.left) * k, 1), y: round((e.clientY - r.top) * k, 1), el: frame, mode: 'inside' };
    }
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
    if (drop.float) { this.insertFloat(drop.base, drag.type, { x: drop.x, y: drop.y }); return; }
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

  /** Palette button for free elements: click to add, or drag it to the exact spot. */
  floatBtn(label, type, base) {
    const draggable = this.can('dragdrop');
    return h('button', {
      type: 'button', class: 'ps-btn ps-btn-sm', draggable: draggable ? 'true' : null,
      title: draggable ? this.tr('Click to add, or drag it to the exact spot on the page') : null,
      onclick: () => this.insertFloat(base, type),
      ondragstart: (e) => {
        this._drag = { isNew: true, float: true, base, type };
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
      this.watermarkFields(),
      this.backgroundFields(),
    ];
  }

  watermarkFields() {
    const wm = this.t.watermark || {};
    const set = (k) => (v) => { this.t.watermark = Object.assign({}, this.t.watermark, { [k]: v }); };
    return this.group('Watermark', [
      this.ctlText('watermark', 'Text (empty = none)', wm.text, set('text')),
      wm.text && [
        h('div', { class: 'ps-grid2' },
          this.ctlNum('watermark', 'Size', wm.fontSize ?? 60, set('fontSize'), { unit: 'pt', min: 6, step: 2 }),
          this.ctlNum('watermark', 'Angle', wm.angle ?? 45, set('angle'), { unit: '°', min: -90, max: 90, step: 5 }),
          this.ctlNum('watermark', 'Opacity', Math.round((wm.opacity ?? 0.15) * 100), (v) => set('opacity')(clamp(v, 0, 100) / 100), { unit: '%', min: 0, max: 100, step: 5 }),
          this.ctlColor('watermark', 'Color', wm.color || '#9ca3af', set('color'))),
        this.ctlSeg('watermark', 'Layer', wm.layer === 'back' ? 'back' : 'front', [['front', 'In front'], ['back', 'Behind']], (v) => set('layer')(v)),
      ],
    ]);
  }

  backgroundFields() {
    const bg = this.t.background || {};
    const set = (k) => (v) => { this.t.background = Object.assign({}, this.t.background, { [k]: v }); };
    return this.group('Background image', [
      this.can('background') && h('div', { class: 'ps-muted' }, this.tr('A scanned form or letterhead behind the content.')),
      this.ctlText('background', 'URL', /^data:/.test(bg.src || '') ? this.tr('(uploaded image)') : bg.src, set('src')),
      this.can('background') && h('div', { class: 'ps-actions' },
        this.uploadButton((url) => set('src')(url)),
        bg.src && this.btn(this.tr('Remove'), () => this.change(() => { delete this.t.background; }, { panels: true }), 'ps-btn-danger')),
      bg.src && [
        this.ctlNum('background', 'Opacity', Math.round((bg.opacity ?? 1) * 100), (v) => set('opacity')(clamp(v, 0, 100) / 100), { unit: '%', min: 0, max: 100, step: 5 }),
        this.ctlSeg('background', 'Fit', bg.fit || 'contain', [['contain', 'Contain'], ['cover', 'Cover'], ['stretch', 'Stretch']], set('fit')),
        this.ctlCheck('background', 'Print the background (unchecked: only a guide in the editor)', bg.print !== false, (v) => set('print')(v)),
      ],
    ]);
  }

  /** "Upload image…" button; the image is embedded as a data URL (size limited by config.maxUploadBytes). */
  uploadButton(onData) {
    const file = h('input', {
      type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml', style: { display: 'none' },
      onchange: (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(f.type)) { alert(this.tr('Choose a PNG, JPEG, GIF, WebP or SVG image.')); return; }
        if (f.size > config.maxUploadBytes) { alert(this.tr('The image is too large (maximum {n} MB).', { n: round(config.maxUploadBytes / 1048576, 1) })); return; }
        const r = new FileReader();
        r.onload = () => { if (safeURL(r.result)) this.change(() => onData(r.result), { panels: true }); };
        r.readAsDataURL(f);
      },
    });
    return h('span', null, file, this.btn(this.tr('Upload image…'), () => file.click()));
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
          this.paletteBtns(target, ['text', 'image', 'line', 'spacer', 'shape', 'barcode', 'qrcode'])),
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
          this.paletteBtns('body', ['text', 'image', 'line', 'spacer', 'shape', 'barcode', 'qrcode', 'pagebreak']),
          this.can('table') && arrays.map((a) => this.paletteBtn(tr('Table: {source}', { source: a }), 'table', 'body', () => this.newTable(a)))),
      ],
      this.t.labels && this.t.labels.enabled && h('div', { class: 'ps-lock' }, tr('Label mode is on: the content, header and footer are not printed.')),
    ];
  }

  /** Palette buttons for the given block types (each type can be turned off by its permission). */
  paletteBtns(container, types) {
    const tr = this.tr;
    return types.filter((t) => ['text', 'line', 'spacer', 'pagebreak'].includes(t) || this.can(t))
      .map((t) => this.paletteBtn(tr(BLOCK_LABELS[t]), t, container));
  }

  floatPalette(base) {
    const tr = this.tr;
    return h('div', { class: 'ps-btn-grid' }, ['text', 'image', 'line', 'shape', 'barcode', 'qrcode']
      .filter((t) => ['text', 'line'].includes(t) || this.can(t))
      .map((t) => this.floatBtn(tr(BLOCK_LABELS[t]), t, base)));
  }

  floatTree(base, items) {
    return h('div', { class: 'ps-tree' }, items.length
      ? items.map((b, i) => this.treeItem(`${base}.${i}`, this.blockLabel(b), 0, '◳'))
      : h('div', { class: 'ps-tree-item ps-muted' }, this.tr('No elements')));
  }

  tab_floating() {
    const tr = this.tr;
    const editable = this.can('structure') && this.canEdit('floating');
    return [
      h('div', { class: 'ps-muted' }, tr('Free elements are placed anywhere on the page (x/y in mm) and do not push the content. Use them for stamps, signatures, form fields or a logo in a fixed spot.')),
      this.title('Elements'),
      this.floatTree('floating', this.t.floating),
      editable && [this.title('Add'), this.floatPalette('floating')],
      h('div', { class: 'ps-muted' }, tr('Shift+click or drag a box on an empty area to select several. Drag the small squares to resize. Hold Alt while moving to ignore snapping.')),
      this.t.labels && this.t.labels.enabled && h('div', { class: 'ps-muted' }, tr('These elements are printed on every sheet of labels.')),
    ];
  }

  tab_labels() {
    const tr = this.tr;
    const L = this.t.labels || Object.assign({}, LABEL_DEFAULTS);
    const arrays = Object.keys(this.data).filter((k) => Array.isArray(this.data[k]));
    const lab = () => { if (!this.t.labels) this.t.labels = clone(LABEL_DEFAULTS); return this.t.labels; };
    const set = (k) => (v) => { lab()[k] = v; };
    const editable = this.can('structure') && this.canEdit('labels');
    return [
      this.ctlCheck('labels', 'Print a sheet of labels (one label per record)', L.enabled, (v) => {
        const l = lab();
        l.enabled = v;
        if (v && !l.source && arrays[0]) l.source = arrays[0];
        if (v && !l.elements.length) l.elements = [Object.assign(NEW_BLOCKS.text(tr), { value: '{{' + (flattenVars(listOf(this.data, l.source)[0] || {})[0] || 'name') + '}}', x: 3, y: 3, width: num(l.width, 60) - 6, height: 8 })];
      }),
      L.enabled && [
        this.ctlSelect('labels', 'Data source', L.source, arrays.map((a) => [a, a]), set('source')),
        this.can('labels') && this.field('Label sheet', h('select', {
          class: 'ps-select',
          onchange: (e) => {
            const p = LABEL_PRESETS[+e.target.value];
            if (!p) return;
            const v = p[1];
            this.change((t) => {
              Object.assign(lab(), { columns: v.columns, rows: v.rows, width: v.width, height: v.height, gapX: v.gapX, gapY: v.gapY });
              t.page.size = v.size; t.page.orientation = 'portrait';
              Object.assign(t.page.margins, { top: v.top, left: v.left });
            }, { panels: true });
          },
        }, h('option', { value: '' }, tr('Choose a common size…')), LABEL_PRESETS.map(([name], i) => h('option', { value: i }, name)))),
        h('div', { class: 'ps-grid2' },
          this.ctlNum('labels', 'Columns', L.columns, set('columns'), { min: 1, max: 50 }),
          this.ctlNum('labels', 'Rows', L.rows, set('rows'), { min: 1, max: 100 }),
          this.ctlNum('labels', 'Label width', L.width, set('width'), { unit: 'mm', min: 5, step: 0.1 }),
          this.ctlNum('labels', 'Label height', L.height, set('height'), { unit: 'mm', min: 5, step: 0.1 }),
          this.ctlNum('labels', 'Space between columns', L.gapX, set('gapX'), { unit: 'mm', min: 0, step: 0.1 }),
          this.ctlNum('labels', 'Space between rows', L.gapY, set('gapY'), { unit: 'mm', min: 0, step: 0.1 })),
        this.ctlNum('labels', 'Skip the first labels (already used)', L.skip ?? 0, set('skip'), { min: 0 }),
        this.ctlCheck('labels', 'Show label outlines in the editor', L.outline !== false, set('outline')),
        h('div', { class: 'ps-muted' }, tr('The first label starts at the top and left page margins (Page tab).')),
        this.title('Label content'),
        this.floatTree('labels.elements', L.elements || []),
        editable && this.floatPalette('labels.elements'),
        h('div', { class: 'ps-muted' }, tr('Use the fields of each record as variables, e.g. {{name}}. {{$index}} is the label number.')),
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
      if (sp === 'labels.elements') continue;
      const k = i === 1 ? null : kindOf(sp);
      let label = tr(SECTION_LABELS[sub[0]]);
      if (k === 'row') label = tr('Row {n}', { n: +last + 1 });
      else if (k === 'column') label = tr('Column {n}', { n: +last + 1 });
      else if (k === 'tablecol') { const c = resolve(this.t, sp); label = c.label || c.field; }
      else if (k === 'block' || k === 'float') label = tr(BLOCK_LABELS[resolve(this.t, sp).type]);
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
    if (this.multi.length > 1) {
      const st = this.right.scrollTop;
      this.right.replaceChildren(h('div', { class: 'ps-panel' },
        h('div', { class: 'ps-kind' }, tr('{n} elements selected', { n: this.multi.length })),
        this.alignTools(this.multi),
        this.can('structure') && h('div', { class: 'ps-actions' }, this.btn(tr('Delete'), () => this.removeMany(this.multi), 'ps-btn-danger')),
        h('div', { class: 'ps-muted' }, tr('Drag any of them to move the group; arrow keys move them together.'))));
      this.right.scrollTop = st;
      return;
    }
    if (kind === 'section') { titleText = tr(SECTION_LABELS[s]); body = this.sectionFields(s); }
    else if (kind === 'labels') { this.tab = 'labels'; titleText = tr('Labels'); body = this.tabs.includes('labels') ? [h('div', { class: 'ps-muted' }, tr('Label settings are in the Labels tab on the left.'))] : []; }
    else if (kind === 'float') {
      titleText = tr(BLOCK_LABELS[obj.type]);
      body = [this.floatActions(s), this['fields_' + obj.type] ? this['fields_' + obj.type](s, obj) : [], this.floatFields(s, obj), this.alignTools([s])];
    }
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

  floatActions(path) {
    if (!this.can('structure')) return null;
    const tr = this.tr;
    const { base, idx } = parentInfo(path);
    const arr = resolve(this.t, base);
    return h('div', { class: 'ps-actions' },
      this.btn(tr('Bring to front'), () => { this.change(() => arr.push(arr.splice(idx, 1)[0]), { panels: true }); this.select(`${base}.${arr.length - 1}`); }),
      this.btn(tr('Send to back'), () => { this.change(() => arr.unshift(arr.splice(idx, 1)[0]), { panels: true }); this.select(`${base}.0`); }),
      this.btn(tr('Duplicate'), () => {
        const copy = clone(arr[idx]);
        copy.x = round(num(copy.x, 0) + 3, 1); copy.y = round(num(copy.y, 0) + 3, 1);
        this.change(() => arr.push(copy), { panels: true });
        this.select(`${base}.${arr.length - 1}`);
      }),
      this.btn(tr('Delete'), () => this.remove(path), 'ps-btn-danger'));
  }

  floatFields(path, b) {
    const tr = this.tr;
    return this.group('Position and size', [
      h('div', { class: 'ps-grid2' },
        this.ctlNum('position', 'X', b.x ?? 0, (v) => { b.x = v; }, { unit: 'mm', step: 0.5 }),
        this.ctlNum('position', 'Y', b.y ?? 0, (v) => { b.y = v; }, { unit: 'mm', step: 0.5 }),
        this.ctlNum('position', 'Width', b.width ?? '', (v) => { b.width = v; }, { unit: 'mm', min: 1, step: 0.5 }),
        b.type !== 'line' && this.ctlNum('position', 'Height', b.height ?? '', (v) => { b.height = v; }, { unit: 'mm', min: 1, step: 0.5 })),
      path.startsWith('floating.') && this.ctlSelect('position', 'Show on', b.pages || 'all',
        [['all', tr('Every page')], ['first', tr('First page only')], ['last', tr('Last page only')], ['notFirst', tr('Every page but the first')]],
        (v) => { if (v === 'all') delete b.pages; else b.pages = v; }),
      this.can('position') && h('div', { class: 'ps-muted' }, tr('Drag it on the page; drag the small squares to resize. Arrow keys move it 0.5 mm (Shift = 2 mm).')),
    ]);
  }

  /** Align/distribute buttons; with one element they align it on its page (or label). */
  alignTools(paths) {
    if (!this.can('position') || !paths.every((p) => this.canEdit(p))) return null;
    const tr = this.tr;
    const b = (icon, title, how) => h('button', { type: 'button', class: 'ps-btn ps-btn-sm', title: tr(title), html: icon, onclick: () => this.alignFloats(paths, how) });
    const one = paths.length === 1;
    return this.group(one ? (paths[0].startsWith('labels.') ? 'Align in the label' : 'Align on the page') : 'Align', [
      h('div', { class: 'ps-align-grid' },
        b(ICONS.aLeft, 'Align left edges', 'left'), b(ICONS.aCenterH, 'Center horizontally', 'centerH'), b(ICONS.aRight, 'Align right edges', 'right'),
        b(ICONS.aTop, 'Align top edges', 'top'), b(ICONS.aMiddle, 'Center vertically', 'middle'), b(ICONS.aBottom, 'Align bottom edges', 'bottom')),
      paths.length >= 3 && h('div', { class: 'ps-actions' },
        b(ICONS.distH, 'Distribute horizontally (equal spacing)', 'distH'), b(ICONS.distV, 'Distribute vertically (equal spacing)', 'distV')),
    ]);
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
        h('div', { class: 'ps-btn-grid' }, this.paletteBtns(path, ['text', 'image', 'line', 'spacer', 'shape', 'barcode', 'qrcode'])),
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
    if (this.can('text.content') && b.rich) {
      out.push(h('div', { class: 'ps-muted' }, tr('This text has mixed formatting: edit it directly on the page (double-click). Select words and use the toolbar for bold, italic, color…')));
      if (this.can('text.rich')) out.push(h('div', { class: 'ps-actions' }, this.btn(tr('Remove formatting'), () => this.change(() => { b.value = richToText(b.value); delete b.rich; }, { panels: true }))));
    } else if (this.can('text.content')) {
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
    const float = isFloat(path);
    const logoVar = flattenVars(this.data).find((k) => /logo/i.test(k));
    return [
      this.can('image.source') && [
        this.ctlText('image.source', this.can('variables') ? 'URL or variable' : 'URL', /^data:/.test(b.src || '') ? tr('(uploaded image)') : b.src, (v) => { b.src = v; }),
        h('div', { class: 'ps-actions' }, this.uploadButton((url) => { b.src = url; }),
          this.can('variables') && logoVar && this.btn(tr('Use {v}', { v: `{{${logoVar}}}` }), () => this.change(() => { b.src = `{{${logoVar}}}`; }, { panels: true }))),
      ],
      !float && this.ctlNum('image.size', 'Height', b.height, (v) => { b.height = v; }, { unit: 'mm', min: 2, step: 0.5 }),
      !float && this.alignSeg('image.align', b, true),
    ];
  }

  fields_line(path, b) {
    return [
      this.ctlNum('line', 'Thickness', b.thickness, (v) => { b.thickness = v; }, { unit: 'pt', min: 0.25, step: 0.25 }),
      this.ctlSeg('line', 'Style', b.style || 'solid', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], (v) => { b.style = v; }),
      this.ctlColor('line', 'Color', b.color, (v) => { b.color = v; }),
      !isFloat(path) && this.ctlNum('line', 'Vertical margin', b.margin ?? 1, (v) => { b.margin = v; }, { unit: 'mm', min: 0, step: 0.5 }),
    ];
  }

  fields_shape(path, b) {
    const float = isFloat(path);
    return [
      this.ctlSeg('shape', 'Shape', b.shape || 'rect', [['rect', 'Rectangle'], ['rounded', 'Rounded'], ['ellipse', 'Ellipse']], (v) => { b.shape = v; }),
      b.shape === 'rounded' && this.ctlNum('shape', 'Corner radius', b.radius ?? 3, (v) => { b.radius = v; }, { unit: 'mm', min: 0, step: 0.5 }),
      this.ctlCheck('shape', 'Fill', !!b.fill, (v) => { if (v) b.fill = '#f3f4f6'; else delete b.fill; }),
      b.fill && this.ctlColor('shape', 'Fill color', b.fill, (v) => { b.fill = v; }),
      this.ctlNum('shape', 'Border thickness', b.borderWidth ?? 0.75, (v) => { b.borderWidth = v; }, { unit: 'pt', min: 0, step: 0.25 }),
      this.ctlSeg('shape', 'Border style', b.borderStyle || 'solid', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], (v) => { b.borderStyle = v; }),
      this.ctlColor('shape', 'Border color', b.borderColor || '#333333', (v) => { b.borderColor = v; }),
      !float && h('div', { class: 'ps-grid2' },
        this.ctlNum('shape', 'Height', b.height ?? 10, (v) => { b.height = v; }, { unit: 'mm', min: 1, step: 0.5 }),
        this.ctlNum('shape', 'Width (0 = full)', b.width ?? 0, (v) => { if (v > 0) b.width = v; else delete b.width; }, { unit: 'mm', min: 0, step: 0.5 })),
      !float && b.width && this.alignSeg('shape', b, false),
      h('div', { class: 'ps-muted' }, this.tr('Tip: a rectangle with a light fill behind a text makes a highlighted box; an empty one makes a form field.')),
    ];
  }

  /** Text field for a code value, with a variable picker. */
  codeValue(id, b) {
    const tr = this.tr;
    const inp = this.ctlText(id, this.can('variables') ? 'Value or variable' : 'Value', b.value, (v) => { b.value = v; });
    return [inp, this.can(id) && this.can('variables') && h('select', {
      class: 'ps-select',
      onchange: (e) => { if (e.target.value) this.change(() => { b.value = '{{' + e.target.value + '}}'; }, { panels: true }); },
    }, h('option', { value: '' }, tr('Use a variable…')), this.vars().map((v) => h('option', { value: v }, `{{${v}}}`)))];
  }

  fields_barcode(path, b) {
    const float = isFloat(path);
    return [
      this.ctlSelect('barcode', 'Format', b.format || 'code128', BARCODE_FORMATS.map((x) => [x, BARCODE_INFO[x][0]]), (v) => { b.format = v; }),
      this.codeValue('barcode', b),
      h('div', { class: 'ps-muted' }, this.tr((BARCODE_INFO[b.format] || BARCODE_INFO.code128)[1])),
      !float && h('div', { class: 'ps-grid2' },
        this.ctlNum('barcode', 'Bar height', b.height ?? 15, (v) => { b.height = v; }, { unit: 'mm', min: 3, step: 0.5 }),
        this.ctlNum('barcode', 'Bar width', b.moduleWidth ?? 0.33, (v) => { b.moduleWidth = v; }, { unit: 'mm', min: 0.15, step: 0.01 })),
      this.ctlCheck('barcode', 'Show the digits below', b.showText !== false, (v) => { b.showText = v; }),
      this.ctlColor('barcode', 'Color', b.color || '#000000', (v) => { b.color = v; }),
      !float && this.alignSeg('barcode', b, false),
    ];
  }

  fields_qrcode(path, b) {
    const float = isFloat(path);
    return [
      this.codeValue('qrcode', b),
      !float && this.ctlNum('qrcode', 'Size', b.size ?? 25, (v) => { b.size = v; }, { unit: 'mm', min: 5, step: 0.5 }),
      this.ctlSelect('qrcode', 'Error correction', b.ecc || 'M', [['L', this.tr('Low (7%)')], ['M', this.tr('Medium (15%)')], ['Q', this.tr('High (25%)')], ['H', this.tr('Highest (30%)')]], (v) => { b.ecc = v; }),
      this.ctlColor('qrcode', 'Color', b.color || '#000000', (v) => { b.color = v; }),
      !float && this.alignSeg('qrcode', b, false),
      h('div', { class: 'ps-muted' }, this.tr('Keep a white margin around it and print it at least 15 mm wide so phones can read it.')),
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

  /** Adds a free-position element (at = {x, y} in mm, or a spot near the top-left). */
  insertFloat(base, type, at) {
    if (base.startsWith('labels') && !this.t.labels) this.t.labels = clone(LABEL_DEFAULTS);
    const arr = resolve(this.t, base);
    if (!Array.isArray(arr) || !NEW_BLOCKS[type]) return;
    const [w, hh] = FLOAT_SIZE[type] || [40, 20];
    const b = NEW_BLOCKS[type](this.tr);
    delete b.margin; delete b.size; delete b.height;
    const m = this.t.page.margins;
    const off = (arr.length % 8) * 4;
    const inLabel = base.startsWith('labels');
    Object.assign(b, {
      x: round(at ? at.x : (inLabel ? 2 : num(m.left, 10)) + off, 1),
      y: round(at ? at.y : (inLabel ? 2 : num(m.top, 10)) + off, 1),
      width: inLabel ? Math.min(w, Math.max(5, num(this.t.labels.width, 60) - 4)) : w,
    });
    if (type !== 'line') b.height = inLabel ? Math.min(hh, Math.max(3, num(this.t.labels.height, 30) - 4)) : hh;
    this.change(() => arr.push(b));
    this.select(`${base}.${arr.length - 1}`);
  }

  /** Deletes several elements (highest index first, so the paths stay valid). */
  removeMany(paths) {
    const list = paths.slice().sort((a, b) => {
      const pa = parentInfo(a), pb = parentInfo(b);
      return pa.base === pb.base ? pb.idx - pa.idx : 0;
    });
    this.change(() => list.forEach((p) => { const { arr, idx } = this._parent(p); if (arr && arr[idx]) arr.splice(idx, 1); }));
    this.multi = [];
    this.select(null);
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
    const copy = clone(arr[idx]);
    if (isFloat(path)) {
      copy.x = round(num(copy.x, 0) + 3, 1); copy.y = round(num(copy.y, 0) + 3, 1);
      this.change(() => arr.push(copy));
      this.select(`${base}.${arr.length - 1}`);
      return;
    }
    this.change(() => arr.splice(idx + 1, 0, copy));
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
      else if (kind === 'xlsx') download(await toXLSX(this.t, this.data, officeOpts(o)), this.opts.fileName + '.xlsx');
      else if (kind === 'docx') download(await toDOCX(this.t, this.data, officeOpts(o)), this.opts.fileName + '.docx');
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
  toXLSX(o) { return toXLSX(this.t, this.data, officeOpts(Object.assign({}, this.renderOpts, o))); }
  toDOCX(o) { return toDOCX(this.t, this.data, officeOpts(Object.assign({}, this.renderOpts, o))); }

  close() {
    if (this.dirty && this.opts.onSave && this.can('save') && !confirm(this.tr('There are unsaved changes. Close anyway?'))) return;
    this.destroy();
    if (this.opts.onClose) this.opts.onClose(this.getTemplate());
  }

  destroy() {
    if (this.editing) this.finishInline();
    if (this._closeMenus) document.removeEventListener('pointerdown', this._closeMenus);
    document.removeEventListener('keydown', this._onKey);
    document.removeEventListener('dragend', this._onDragEnd);
    window.removeEventListener('resize', this._onResize);
    if (!this.opts.container) document.body.style.overflow = this._overflow;
    this.el.remove();
  }
}

// ------------------------------------------------------------------ public API
export default {
  version: VERSION,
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
  /** Excel workbook (Blob) with the header, the tables (real numbers, dates and SUM formulas) and the footer. */
  toXLSX: (t, data, opts) => toXLSX(t, data, officeOpts(opts)),
  /** Word document (Blob): text, images, tables and page numbers, editable in Word or LibreOffice. */
  toDOCX: (t, data, opts) => toDOCX(t, data, officeOpts(opts)),
  /** QR code as an SVG element (ecc: L, M, Q or H). */
  qrcode: (text, opts) => qrSVG(text, opts),
  /** 1D barcode: { svg, text, modules }. Formats: code128, ean13, ean8, upca. */
  barcode: (value, format, opts) => barcodeSVG(value, format, opts),
  /** Removes everything but basic formatting from an HTML string (the same rules used for rich text). */
  sanitizeHTML,
  LABEL_PRESETS,
  BARCODE_FORMATS,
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
