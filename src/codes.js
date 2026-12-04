// QR Code and 1D barcode generators (no dependencies).
// Both return a grid / bar pattern; renderers turn it into SVG.

// ------------------------------------------------------------------ QR Code (ISO/IEC 18004)
const ECC_CODEWORDS = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const ECC_BLOCKS = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
const ECL_BITS = { L: 1, M: 0, Q: 3, H: 2 };
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

const rawModules = (ver) => {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
};
const dataCodewords = (ver, ecl) => Math.floor(rawModules(ver) / 8) - ECC_CODEWORDS[ecl][ver] * ECC_BLOCKS[ecl][ver];

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  const r = new Array(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = gfMul(r[j], root);
      if (j + 1 < r.length) r[j] ^= r[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return r;
}

function rsRemainder(data, divisor) {
  const r = divisor.map(() => 0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    divisor.forEach((c, i) => { r[i] ^= gfMul(c, f); });
  }
  return r;
}

function utf8(str) {
  if (typeof TextEncoder !== 'undefined') return [...new TextEncoder().encode(str)];
  return [...unescape(encodeURIComponent(str))].map((c) => c.charCodeAt(0));
}

/** Picks the most compact single mode for the text. */
function makeSegment(text) {
  if (/^\d*$/.test(text)) {
    const bits = [];
    for (let i = 0; i < text.length; i += 3) {
      const chunk = text.substr(i, 3);
      bits.push([+chunk, chunk.length * 3 + 1]);
    }
    return { mode: 1, cc: [10, 12, 14], count: text.length, bits };
  }
  if ([...text].every((c) => ALNUM.includes(c))) {
    const bits = [];
    for (let i = 0; i < text.length; i += 2) {
      if (i + 1 < text.length) bits.push([ALNUM.indexOf(text[i]) * 45 + ALNUM.indexOf(text[i + 1]), 11]);
      else bits.push([ALNUM.indexOf(text[i]), 6]);
    }
    return { mode: 2, cc: [9, 11, 13], count: text.length, bits };
  }
  const bytes = utf8(text);
  return { mode: 4, cc: [8, 16, 16], count: bytes.length, bits: bytes.map((b) => [b, 8]) };
}

const ccIndex = (ver) => (ver <= 9 ? 0 : ver <= 26 ? 1 : 2);
const segBits = (seg, ver) => 4 + seg.cc[ccIndex(ver)] + seg.bits.reduce((s, b) => s + b[1], 0);

/**
 * Encodes text as a QR Code. Returns { size, modules } where modules[y][x] is true for dark.
 * ecc: 'L' | 'M' | 'Q' | 'H' (default 'M').
 */
export function qrMatrix(text, ecc = 'M') {
  const ecl = ECC_BLOCKS[ecc] ? ecc : 'M';
  const seg = makeSegment(String(text ?? ''));
  let ver = 1;
  for (; ver <= 40; ver++) {
    if (seg.count < 1 << seg.cc[ccIndex(ver)] && segBits(seg, ver) <= dataCodewords(ver, ecl) * 8) break;
  }
  if (ver > 40) throw new Error('Text too long for a QR Code');

  // data bits
  const bb = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1); };
  push(seg.mode, 4);
  push(seg.count, seg.cc[ccIndex(ver)]);
  for (const [v, l] of seg.bits) push(v, l);
  const capacity = dataCodewords(ver, ecl) * 8;
  push(0, Math.min(4, capacity - bb.length));
  push(0, (8 - (bb.length % 8)) % 8);
  for (let pad = 0xec; bb.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = [];
  for (let i = 0; i < bb.length; i += 8) data.push(parseInt(bb.slice(i, i + 8).join(''), 2));

  // error correction + interleaving
  const numBlocks = ECC_BLOCKS[ecl][ver];
  const eccLen = ECC_CODEWORDS[ecl][ver];
  const rawCw = Math.floor(rawModules(ver) / 8);
  const numShort = numBlocks - (rawCw % numBlocks);
  const shortLen = Math.floor(rawCw / numBlocks);
  const div = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
    k += dat.length;
    const e = rsRemainder(dat, div);
    if (i < numShort) dat.push(0);
    blocks.push(dat.concat(e));
  }
  const codewords = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= numShort) codewords.push(b[i]); });
  }

  // function patterns
  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, d) => { mod[y][x] = d; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x >= 0 && x < size && y >= 0 && y < size) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); }
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  if (ver > 1) {
    const n = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    const pos = [6];
    for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
    pos.forEach((ax, i) => pos.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  const drawFormat = (mask) => {
    const d = (ECL_BITS[ecl] << 3) | mask;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const bits = ((d << 10) | r) ^ 0x5412;
    const bit = (i) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const bits = (ver << 12) | r;
    for (let i = 0; i < 18; i++) {
      const b = ((bits >>> i) & 1) !== 0, a = size - 11 + (i % 3), c = Math.floor(i / 3);
      set(a, c, b); set(c, a, b);
    }
  }

  // data modules (zigzag)
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
      if (!fn[y][x] && i < codewords.length * 8) { mod[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0; i++; }
    }
  }

  // masking: try all 8 and keep the lowest penalty
  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const applyMask = (m) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x];
  };
  let best = 0, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    applyMask(m); drawFormat(m);
    const s = penalty(mod, size);
    if (s < bestScore) { best = m; bestScore = s; }
    applyMask(m);
  }
  applyMask(best); drawFormat(best);
  return { size, modules: mod, version: ver };
}

function penalty(mod, size) {
  let score = 0, dark = 0;
  const line = (get) => {
    let run = 1, s = 0;
    const seq = [];
    for (let i = 0; i < size; i++) seq.push(get(i) ? 1 : 0);
    for (let i = 1; i < size; i++) {
      if (seq[i] === seq[i - 1]) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
    }
    const str = seq.join('');
    for (const p of ['00001011101', '10111010000']) for (let k = str.indexOf(p); k >= 0; k = str.indexOf(p, k + 1)) s += 40;
    return s;
  };
  for (let y = 0; y < size; y++) score += line((x) => mod[y][x]);
  for (let x = 0; x < size; x++) score += line((y) => mod[y][x]);
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    const c = mod[y][x];
    if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) score += 3;
  }
  for (const row of mod) for (const c of row) if (c) dark++;
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

// ------------------------------------------------------------------ 1D barcodes
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 ' +
  '111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 ' +
  '141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 ' +
  '311141 411131 211412 211214 211232 2331112').split(' ');

const widthsToBits = (w) => [...w].map((n, i) => (i % 2 ? '0' : '1').repeat(+n)).join('');

/** Code 128 (sets B and C, switching to C for runs of digits). */
function code128(text) {
  const s = String(text);
  if (!/^[\x20-\x7e]*$/.test(s)) throw new Error('Code 128 supports printable ASCII only');
  const codes = [];
  const digitsAt = (i) => { let n = 0; while (i + n < s.length && /\d/.test(s[i + n])) n++; return n; };
  let set = null, i = 0;
  while (i < s.length) {
    const d = digitsAt(i);
    const useC = d >= 4 || (d >= 2 && (set === 'C' || d === s.length));
    if (useC) {
      if (set !== 'C') { codes.push(set ? 99 : 105); set = 'C'; }
      const pairs = Math.floor(d / 2);
      for (let k = 0; k < pairs; k++) { codes.push(+s.substr(i, 2)); i += 2; }
    } else {
      if (set !== 'B') { codes.push(set ? 100 : 104); set = 'B'; }
      codes.push(s.charCodeAt(i) - 32);
      i++;
    }
  }
  if (!codes.length) codes.push(104);
  const sum = codes.reduce((acc, c, k) => acc + c * (k || 1), 0) % 103;
  codes.push(sum, 106);
  return codes.map((c) => widthsToBits(C128[c])).join('');
}

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = EAN_L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).reverse().join(''));
const EAN_R = EAN_L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** GTIN check digit for the given digits (without the check digit). */
export function eanCheckDigit(digits) {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => { sum += +d * (i % 2 === 0 ? 3 : 1); });
  return String((10 - (sum % 10)) % 10);
}

function ean(text, len) {
  let s = String(text).replace(/\s/g, '');
  if (!/^\d+$/.test(s)) throw new Error('EAN/UPC codes contain digits only');
  if (s.length === len - 1) s += eanCheckDigit(s);
  if (s.length !== len) throw new Error(`Expected ${len - 1} or ${len} digits`);
  if (eanCheckDigit(s.slice(0, -1)) !== s.slice(-1)) throw new Error('Invalid check digit');
  if (len === 8) {
    return { bits: '101' + [...s.slice(0, 4)].map((d) => EAN_L[d]).join('') + '01010' + [...s.slice(4)].map((d) => EAN_R[d]).join('') + '101', text: s };
  }
  const par = EAN_PARITY[s[0]];
  const left = [...s.slice(1, 7)].map((d, i) => (par[i] === 'L' ? EAN_L : EAN_G)[d]).join('');
  return { bits: '101' + left + '01010' + [...s.slice(7)].map((d) => EAN_R[d]).join('') + '101', text: s };
}

export const BARCODE_FORMATS = ['code128', 'ean13', 'ean8', 'upca'];

/**
 * Encodes a 1D barcode. Returns { bits, text, quiet } where bits is a string of '1' (bar) and '0' (space)
 * modules and quiet is the recommended quiet zone in modules on each side.
 */
export function barcodeBits(value, format = 'code128') {
  switch (format) {
    case 'ean13': return Object.assign(ean(value, 13), { quiet: 11 });
    case 'ean8': return Object.assign(ean(value, 8), { quiet: 7 });
    case 'upca': {
      const r = ean('0' + String(value).replace(/\s/g, ''), 13);
      return { bits: r.bits, text: r.text.slice(1), quiet: 9 };
    }
    default: return { bits: code128(value), text: String(value), quiet: 10 };
  }
}

// ------------------------------------------------------------------ SVG output
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(w, h, color, rects) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  for (const [x, y, rw, rh] of rects) {
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', rw); r.setAttribute('height', rh);
    r.setAttribute('fill', color);
    svg.append(r);
  }
  return svg;
}

/** QR Code as an <svg> element (one rect per horizontal run of dark modules). */
export function qrSVG(text, { ecc = 'M', color = '#000000', margin = 4 } = {}) {
  const { size, modules } = qrMatrix(text, ecc);
  const rects = [];
  modules.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (x + w < size && row[x + w]) w++;
      rects.push([x + margin, y + margin, w, 1]);
      x += w - 1;
    }
  });
  return svgEl(size + margin * 2, size + margin * 2, color, rects);
}

/** 1D barcode as an <svg> element; `quiet` adds the quiet zones. */
export function barcodeSVG(value, format, { color = '#000000', quiet = true } = {}) {
  const r = barcodeBits(value, format);
  const q = quiet ? r.quiet : 0;
  const rects = [];
  for (let x = 0; x < r.bits.length; x++) {
    if (r.bits[x] !== '1') continue;
    let w = 1;
    while (r.bits[x + w] === '1') w++;
    rects.push([x + q, 0, w, 1]);
    x += w - 1;
  }
  return { svg: svgEl(r.bits.length + q * 2, 1, color, rects), text: r.text, modules: r.bits.length + q * 2 };
}
