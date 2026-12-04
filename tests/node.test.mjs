// Runs with `node --test`: checks the published files load without a DOM (SSR / Node) and stay consistent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

test('CommonJS build loads without a DOM', () => {
  const PS = require('../dist/print-studio.js');
  assert.equal(typeof PS.open, 'function');
  assert.equal(PS.version, pkg.version);
  const t = PS.compose(PS.defaultTemplate(), { page: { size: 'Letter' } });
  assert.equal(t.page.size, 'Letter');
  assert.deepEqual(PS.pageDims({ size: 'A4', orientation: 'landscape' }), { w: 297, h: 210 });
});

test('ES module build loads without a DOM', async () => {
  const { default: PS } = await import('../dist/print-studio.mjs');
  assert.equal(PS.version, pkg.version);
  for (const fn of ['open', 'render', 'viewer', 'toHTML', 'print', 'toPDF', 'toImages', 'toXLSX', 'toDOCX', 'qrcode', 'barcode', 'sanitizeHTML', 'compose', 'normalize']) {
    assert.equal(typeof PS[fn], 'function', fn);
  }
  assert.deepEqual(PS.BARCODE_FORMATS, ['code128', 'ean13', 'ean8', 'upca']);
});

test('pt-BR locale loads in both formats and matches', async () => {
  const cjs = require('../locales/pt-BR.js');
  const { default: esm } = await import('../dist/locales/pt-BR.mjs');
  assert.equal(cjs.Print, 'Imprimir');
  assert.deepEqual(esm, cjs);
});

test('the SRI hashes match the jsPDF and html2canvas versions installed from npm', async () => {
  const { default: PS } = await import('../dist/print-studio.mjs');
  const files = { jspdf: 'jspdf/dist/jspdf.umd.min.js', html2canvas: 'html2canvas/dist/html2canvas.min.js' };
  for (const [name, file] of Object.entries(files)) {
    const lib = PS.config.libs[name];
    const version = require(`${name}/package.json`).version;
    assert.ok(lib.url.includes(`/${version}/`), `${name} URL should point to ${version}`);
    const hash = 'sha512-' + createHash('sha512').update(readFileSync(require.resolve(file))).digest('base64');
    assert.equal(lib.integrity, hash, name);
  }
});

test('templates cannot pollute Object.prototype (compose/normalize in Node)', async () => {
  const { default: PS } = await import('../dist/print-studio.mjs');
  const evil = JSON.parse('{"__proto__":{"polluted":1},"page":{"__proto__":{"p2":1},"size":"A4"},"constructor":{"prototype":{"p3":1}}}');
  PS.compose(PS.defaultTemplate(), evil);
  PS.normalize(evil);
  assert.equal({}.polluted, undefined);
  assert.equal({}.p2, undefined);
  assert.equal({}.p3, undefined);
});

test('custom page sizes are clamped', async () => {
  const { default: PS } = await import('../dist/print-studio.mjs');
  assert.deepEqual(PS.pageDims({ size: 'custom', width: 1e9, height: -5 }), { w: 5000, h: 10 });
});
