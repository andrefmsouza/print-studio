// Rich text: a small, strict whitelist of inline formatting.
// Everything else (scripts, event handlers, links, images, unknown styles) is removed.

const TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', SUB: 'sub', SUP: 'sup', BR: 'br', SPAN: 'span', FONT: 'span', DIV: 'div', P: 'div' };
/** Elements whose content is dropped entirely. */
const DROP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'TITLE', 'HEAD', 'META', 'LINK', 'SVG', 'MATH', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'INPUT', 'BUTTON']);

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\)|[a-z]{3,20})$/i;
const STYLES = {
  color: COLOR,
  'background-color': COLOR,
  'font-weight': /^(bold|bolder|normal|[1-9]00)$/,
  'font-style': /^(italic|normal)$/,
  'text-decoration-line': /^(none|underline|line-through)( (underline|line-through))?$/,
  'font-size': /^\d{1,3}(\.\d{1,3})?(pt|px|em|%)$/,
};

/** Returns a safe color string or '' (used for every color that ends up in a style). */
export function safeColor(v) {
  return typeof v === 'string' && COLOR.test(v.trim()) ? v.trim() : '';
}

function copy(src, dst) {
  for (const node of src.childNodes) {
    if (node.nodeType === 3) { dst.append(node.data); continue; }
    if (node.nodeType !== 1) continue; // comments, processing instructions...
    const tag = node.tagName.toUpperCase();
    if (DROP.has(tag)) continue;
    const mapped = TAGS[tag];
    if (!mapped) { copy(node, dst); continue; } // unknown element: keep its text only
    const el = dst.ownerDocument.createElement(mapped);
    if (mapped !== 'br') {
      const st = node.style;
      if (st) {
        for (const prop of Object.keys(STYLES)) {
          const v = st.getPropertyValue(prop).trim();
          if (v && STYLES[prop].test(v)) el.style.setProperty(prop, v);
        }
        const td = st.getPropertyValue('text-decoration').trim();
        if (td && !el.style.getPropertyValue('text-decoration-line')) {
          const m = td.match(/underline|line-through/g);
          if (m) el.style.setProperty('text-decoration-line', m.join(' '));
        }
      }
      if (tag === 'FONT') {
        const c = safeColor(node.getAttribute('color') || '');
        if (c) el.style.setProperty('color', c);
      }
      copy(node, el);
    }
    dst.append(el);
  }
  return dst;
}

/** Parses untrusted HTML into an inert fragment (nothing runs, nothing loads). */
function parse(html) {
  const doc = document.implementation.createHTMLDocument('');
  const box = doc.createElement('div');
  box.innerHTML = String(html ?? '');
  return box;
}

/** Sanitizes rich text and returns a DocumentFragment owned by `document`. */
export function sanitizeFragment(html) {
  const out = document.createElement('div');
  copy(parse(html), out);
  const frag = document.createDocumentFragment();
  frag.append(...out.childNodes);
  return frag;
}

/** Sanitizes rich text and returns the safe HTML string. */
export function sanitizeHTML(html) {
  const out = document.createElement('div');
  copy(parse(html), out);
  return out.innerHTML;
}

/** True when the HTML has any formatting element (otherwise it can be stored as plain text). */
export function hasFormatting(html) {
  return /<(b|i|u|s|sub|sup|span)[\s>]/i.test(html);
}

/** Plain text of a rich value (line breaks kept). */
export function richToText(html) {
  const box = parse(String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p)>/gi, '\n'));
  return box.textContent.replace(/\n$/, '');
}

/** Escapes text for HTML. */
export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Flattens sanitized rich text into paragraphs of styled runs (used by the Word export).
 * Returns [[{ text, bold, italic, underline, strike, color, size, sub, sup, br }]].
 */
export function richToRuns(html) {
  const paras = [[]];
  const walk = (node, st) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { if (n.data) paras[paras.length - 1].push(Object.assign({ text: n.data }, st)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      if (tag === 'br') { paras[paras.length - 1].push({ br: true }); continue; }
      const s = Object.assign({}, st);
      if (tag === 'b') s.bold = true;
      if (tag === 'i') s.italic = true;
      if (tag === 'u') s.underline = true;
      if (tag === 's') s.strike = true;
      if (tag === 'sub') s.sub = true;
      if (tag === 'sup') s.sup = true;
      const css = n.style;
      if (css) {
        if (css.color) s.color = css.color;
        if (/bold|[6-9]00/.test(css.fontWeight)) s.bold = true;
        if (css.fontStyle === 'italic') s.italic = true;
        if (/underline/.test(css.textDecorationLine)) s.underline = true;
        if (/line-through/.test(css.textDecorationLine)) s.strike = true;
        if (/pt$/.test(css.fontSize)) s.size = parseFloat(css.fontSize);
      }
      if (tag === 'div' && paras[paras.length - 1].length) paras.push([]);
      walk(n, s);
      if (tag === 'div') paras.push([]);
    }
  };
  walk(sanitizeFragment(html), {});
  while (paras.length > 1 && !paras[paras.length - 1].length) paras.pop();
  return paras;
}
