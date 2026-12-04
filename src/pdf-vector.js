// Vector PDF: walks the laid-out pages (same DOM the printer gets) and redraws them with jsPDF primitives.
// Text stays real text (selectable and searchable), lines and barcodes stay sharp.

const K = 25.4 / 96; // mm per CSS px

/** Characters the 14 standard PDF fonts can show (Latin-1 + the Windows-1252 extras). */
const WIN_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const pdfText = (s) => s.replace(/[^\u0000-ÿ]/g, (c) => (WIN_EXTRA.includes(c) ? c : c === '−' ? '-' : '?')); // eslint-disable-line no-control-regex

function parseColor(c) {
  const m = String(c || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/);
  if (!m) return null;
  let a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
  if (!(a > 0)) a = 0;
  return { r: +m[1], g: +m[2], b: +m[3], a };
}

function pdfFont(family, weight, style) {
  const f = family.toLowerCase();
  const name = /courier|mono/.test(f) ? 'courier' : /times|georgia|serif/.test(f) && !/sans-serif/.test(f) ? 'times' : 'helvetica';
  const bold = parseInt(weight, 10) >= 600 || weight === 'bold';
  const italic = style === 'italic' || style === 'oblique';
  return [name, bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal'];
}

const intersect = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });

class PageDrawer {
  constructor(pdf, pageEl) {
    this.pdf = pdf;
    this.origin = pageEl.getBoundingClientRect();
    this.ascents = {};
    this.images = new Map();
    this.opacity = 1;
  }

  X(px) { return (px - this.origin.left) * K; }
  Y(px) { return (px - this.origin.top) * K; }

  setOpacity(o) {
    if (Math.abs(o - this.opacity) < 0.001) return;
    this.opacity = o;
    const pdf = this.pdf;
    if (pdf.GState && pdf.setGState) pdf.setGState(new pdf.GState({ opacity: o, 'stroke-opacity': o }));
  }

  /** Distance from the top of a text's content box to its baseline, measured with the real font. */
  ascent(cs, doc) {
    const key = [cs.fontFamily, cs.fontSize, cs.fontWeight, cs.fontStyle].join('|');
    if (key in this.ascents) return this.ascents[key];
    const probe = doc.createElement('div');
    probe.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;line-height:normal;font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle}`;
    const span = doc.createElement('span');
    span.textContent = 'Hg';
    const mark = doc.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    probe.append(span, mark);
    doc.body.append(probe);
    const v = mark.getBoundingClientRect().bottom - span.getBoundingClientRect().top;
    probe.remove();
    return (this.ascents[key] = v);
  }

  async run(el) {
    await this.walk(el, 1, { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 });
    this.setOpacity(1);
  }

  async walk(el, parentOpacity, clip) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    const opacity = parentOpacity * (+cs.opacity || 0);
    if (opacity <= 0.001) return;
    const r = el.getBoundingClientRect();
    const visible = cs.visibility !== 'hidden';
    if (visible && r.width > 0 && r.height > 0 && r.right > clip.left && r.left < clip.right && r.bottom > clip.top && r.top < clip.bottom) {
      this.box(el, cs, r, opacity);
      const tag = el.tagName.toLowerCase();
      if (tag === 'img') { await this.image(el, r, opacity); return; }
      if (tag === 'svg') { this.svg(el, r, opacity); return; }
      if (el.dataset && el.dataset.psWatermark != null) { this.watermark(el, cs, r, opacity); return; }
    }
    let inner = clip;
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') inner = intersect(clip, r);
    for (const n of el.childNodes) {
      if (n.nodeType === 1) await this.walk(n, opacity, inner);
      else if (n.nodeType === 3 && visible) this.text(n, cs, opacity, inner);
    }
  }

  box(el, cs, r, opacity) {
    const pdf = this.pdf;
    const x = this.X(r.left), y = this.Y(r.top), w = r.width * K, h = r.height * K;
    const rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2) * K;
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a > 0) {
      this.setOpacity(opacity * bg.a);
      pdf.setFillColor(bg.r, bg.g, bg.b);
      if (rad > 0) pdf.roundedRect(x, y, w, h, rad, rad, 'F'); else pdf.rect(x, y, w, h, 'F');
    }
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => ({
      s, w: parseFloat(cs[`border${s}Width`]) || 0, style: cs[`border${s}Style`], c: parseColor(cs[`border${s}Color`]),
    })).filter((b) => b.w > 0 && b.style !== 'none' && b.style !== 'hidden' && b.c && b.c.a > 0);
    if (!sides.length) return;
    const dash = (b) => (b.style === 'dashed' ? [b.w * K * 3, b.w * K * 2] : b.style === 'dotted' ? [b.w * K, b.w * K] : null);
    const uniform = sides.length === 4 && sides.every((b) => b.w === sides[0].w && b.style === sides[0].style && b.c.r === sides[0].c.r && b.c.g === sides[0].c.g && b.c.b === sides[0].c.b);
    if (uniform && rad > 0) {
      const b = sides[0], bw = b.w * K;
      this.setOpacity(opacity * b.c.a);
      pdf.setDrawColor(b.c.r, b.c.g, b.c.b);
      pdf.setLineWidth(bw);
      pdf.setLineDashPattern(dash(b) || [], 0);
      pdf.roundedRect(x + bw / 2, y + bw / 2, w - bw, h - bw, Math.max(0, rad - bw / 2), Math.max(0, rad - bw / 2), 'S');
      pdf.setLineDashPattern([], 0);
      return;
    }
    for (const b of sides) {
      const bw = b.w * K;
      this.setOpacity(opacity * b.c.a);
      pdf.setDrawColor(b.c.r, b.c.g, b.c.b);
      pdf.setLineWidth(bw);
      pdf.setLineDashPattern(dash(b) || [], 0);
      if (b.s === 'Top') pdf.line(x, y + bw / 2, x + w, y + bw / 2);
      else if (b.s === 'Bottom') pdf.line(x, y + h - bw / 2, x + w, y + h - bw / 2);
      else if (b.s === 'Left') pdf.line(x + bw / 2, y, x + bw / 2, y + h);
      else pdf.line(x + w - bw / 2, y, x + w - bw / 2, y + h);
    }
    pdf.setLineDashPattern([], 0);
  }

  async imageData(img) {
    const src = img.currentSrc || img.src;
    if (this.images.has(src)) return this.images.get(src);
    let out = null;
    try {
      const nw = img.naturalWidth || 300, nh = img.naturalHeight || 150;
      const k = Math.min(1, 2000 / Math.max(nw, nh));
      const c = img.ownerDocument.createElement('canvas');
      c.width = Math.max(1, Math.round(nw * k * (/svg/i.test(src) ? 4 : 1)));
      c.height = Math.max(1, Math.round(nh * k * (/svg/i.test(src) ? 4 : 1)));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      out = { url: c.toDataURL('image/png'), nw, nh };
    } catch {
      out = null; // cross-origin image without CORS: skipped
    }
    this.images.set(src, out);
    return out;
  }

  async image(img, r, opacity) {
    if (!img.complete || !img.naturalWidth) return;
    const d = await this.imageData(img);
    if (!d) return;
    // object-fit: contain inside the <img> box
    const k = Math.min(r.width / d.nw, r.height / d.nh);
    const fit = getComputedStyle(img).objectFit;
    let w = r.width, h = r.height, x = r.left, y = r.top;
    let url = d.url;
    if (fit === 'contain') { w = d.nw * k; h = d.nh * k; x += (r.width - w) / 2; y += (r.height - h) / 2; }
    else if (fit === 'cover') url = this.coverCrop(img, d, r.width / r.height) || url;
    this.setOpacity(opacity);
    this.pdf.addImage(url, 'PNG', this.X(x), this.Y(y), w * K, h * K, undefined, 'FAST');
  }

  /** object-fit: cover: crops the centre of the image to the box's aspect ratio. */
  coverCrop(img, d, aspect) {
    try {
      let sw = d.nw, sh = d.nw / aspect;
      if (sh > d.nh) { sh = d.nh; sw = d.nh * aspect; }
      const k = Math.min(1, 2000 / Math.max(sw, sh));
      const c = img.ownerDocument.createElement('canvas');
      c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
      c.getContext('2d').drawImage(img, (d.nw - sw) / 2, (d.nh - sh) / 2, sw, sh, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  svg(svg, r, opacity) {
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !vb[2] || !vb[3]) return;
    let sx = r.width / vb[2], sy = r.height / vb[3];
    let left = r.left, top = r.top;
    if (!/^none/.test(svg.getAttribute('preserveAspectRatio') || '')) {
      // default "xMidYMid meet": uniform scale, centred
      const s = Math.min(sx, sy);
      left += (r.width - vb[2] * s) / 2; top += (r.height - vb[3] * s) / 2;
      sx = sy = s;
    }
    this.setOpacity(opacity);
    let last = '';
    for (const rect of svg.querySelectorAll('rect')) {
      const c = parseColor(getComputedStyle(rect).fill);
      if (!c || c.a === 0) continue;
      const key = c.r + ',' + c.g + ',' + c.b;
      if (key !== last) { this.pdf.setFillColor(c.r, c.g, c.b); last = key; }
      const x = left + (+rect.getAttribute('x') - vb[0]) * sx, y = top + (+rect.getAttribute('y') - vb[1]) * sy;
      this.pdf.rect(this.X(x), this.Y(y), +rect.getAttribute('width') * sx * K, +rect.getAttribute('height') * sy * K, 'F');
    }
  }

  watermark(el, cs, r, opacity) {
    const t = el.textContent.trim();
    if (!t) return;
    const pdf = this.pdf;
    const [fam, style] = pdfFont(cs.fontFamily, cs.fontWeight, cs.fontStyle);
    const c = parseColor(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    pdf.setFont(fam, style);
    pdf.setFontSize(parseFloat(cs.fontSize) * 0.75);
    pdf.setTextColor(c.r, c.g, c.b);
    this.setOpacity(opacity * c.a);
    const angle = +el.dataset.psWatermark || 0;
    const cx = this.X(r.left + r.width / 2), cy = this.Y(r.top + r.height / 2);
    const tw = pdf.getTextWidth(pdfText(t));
    const rad = (angle * Math.PI) / 180;
    // jsPDF rotates around the text origin (counter-clockwise); start so the text is centred
    const x0 = cx - (Math.cos(rad) * tw) / 2, y0 = cy + (Math.sin(rad) * tw) / 2;
    pdf.text(pdfText(t), x0, y0, { angle, baseline: 'middle' });
  }

  text(node, cs, opacity, clip) {
    const data = node.data;
    if (!data.trim()) return;
    const doc = node.ownerDocument;
    const fontPx = parseFloat(cs.fontSize) || 13;
    const c = parseColor(cs.color);
    if (!c || c.a === 0) return;
    const pdf = this.pdf;
    const [fam, style] = pdfFont(cs.fontFamily, cs.fontWeight, cs.fontStyle);
    pdf.setFont(fam, style);
    pdf.setFontSize(fontPx * 0.75);
    pdf.setTextColor(c.r, c.g, c.b);
    this.setOpacity(opacity * c.a);
    const asc = this.ascent(cs, doc);
    const deco = cs.textDecorationLine || cs.textDecoration || '';
    const lines = new Map();
    const range = doc.createRange();
    const re = /\S+/g;
    let m;
    while ((m = re.exec(data))) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const rects = [...range.getClientRects()].filter((q) => q.width > 0);
      if (!rects.length) continue;
      // a word broken across lines (overflow-wrap) yields several rects: split it by character
      const pieces = rects.length === 1 ? [[m[0], rects[0]]] : this.splitWord(node, m.index, m[0], range);
      for (const [word, q] of pieces) {
        if (q.left < clip.left - 1 || q.right > clip.right + 1 || q.top < clip.top - 1 || q.bottom > clip.bottom + 1) continue;
        pdf.text(pdfText(word), this.X(q.left), this.Y(q.top + asc), { baseline: 'alphabetic' });
        if (/underline|line-through/.test(deco)) {
          const key = Math.round(q.top);
          const ln = lines.get(key) || { left: q.left, right: q.right, top: q.top };
          ln.left = Math.min(ln.left, q.left); ln.right = Math.max(ln.right, q.right);
          lines.set(key, ln);
        }
      }
    }
    if (lines.size) {
      pdf.setDrawColor(c.r, c.g, c.b);
      pdf.setLineWidth(Math.max(0.1, fontPx * 0.06 * K));
      for (const ln of lines.values()) {
        if (/underline/.test(deco)) { const y = this.Y(ln.top + asc + fontPx * 0.12); pdf.line(this.X(ln.left), y, this.X(ln.right), y); }
        if (/line-through/.test(deco)) { const y = this.Y(ln.top + asc - fontPx * 0.3); pdf.line(this.X(ln.left), y, this.X(ln.right), y); }
      }
    }
  }

  splitWord(node, start, word, range) {
    const out = [];
    let cur = '', box = null;
    for (let i = 0; i < word.length; i++) {
      range.setStart(node, start + i);
      range.setEnd(node, start + i + 1);
      const q = range.getBoundingClientRect();
      if (box && Math.abs(q.top - box.top) > 1) { out.push([cur, box]); cur = ''; box = null; }
      cur += word[i];
      box = box ? { left: box.left, top: box.top, right: q.right, bottom: Math.max(box.bottom, q.bottom) } : { left: q.left, top: q.top, right: q.right, bottom: q.bottom };
    }
    if (cur) out.push([cur, box]);
    return out;
  }
}

/** Draws each rendered page element into a new jsPDF document. */
export async function pagesToVectorPDF(jsPDF, pageEls, dims, opts = {}) {
  const orient = dims.w > dims.h ? 'l' : 'p';
  const pdf = new jsPDF({ orientation: orient, unit: 'mm', format: [dims.w, dims.h], compress: opts.compress !== false });
  if (opts.title) pdf.setProperties({ title: String(opts.title), creator: 'PrintStudio' });
  for (let i = 0; i < pageEls.length; i++) {
    if (i) pdf.addPage([dims.w, dims.h], orient);
    await new PageDrawer(pdf, pageEls[i]).run(pageEls[i]);
  }
  return pdf;
}
