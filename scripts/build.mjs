// Builds the distributable files from the ES modules in src/:
//   dist/print-studio.mjs      ES module (default export)
//   dist/print-studio.js       UMD (script tag -> window.PrintStudio, CommonJS, AMD), unminified
//   dist/print-studio.min.js   UMD, minified
//   dist/locales/pt-BR.mjs     ES module (default export: the translation dictionary)
import { build } from 'esbuild';
import { mkdir, rm, stat, readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const src = await readFile('src/print-studio.js', 'utf8');
const m = src.match(/const VERSION = '([^']+)'/);
if (!m || m[1] !== pkg.version) throw new Error(`VERSION in src (${m && m[1]}) differs from package.json (${pkg.version})`);

await rm('dist', { recursive: true, force: true });
await mkdir('dist/locales', { recursive: true });

const common = { entryPoints: ['src/print-studio.js'], bundle: true, target: 'es2020', legalComments: 'inline', charset: 'utf8' };

await build({ ...common, outfile: 'dist/print-studio.mjs', format: 'esm' });

// UMD: a CommonJS bundle inside a small wrapper that exposes the default export.
const umd = {
  banner: `(function (root, factory) {
  if (typeof define === 'function' && define.amd) define([], factory);
  else if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrintStudio = factory();
})(typeof self !== 'undefined' ? self : this, function () {
var module = { exports: {} }, exports = module.exports;`,
  footer: `return module.exports.default;
});`,
};
await build({ ...common, outfile: 'dist/print-studio.js', format: 'cjs', banner: { js: umd.banner }, footer: { js: umd.footer } });
await build({ ...common, outfile: 'dist/print-studio.min.js', format: 'cjs', minify: true, banner: { js: umd.banner }, footer: { js: umd.footer } });

await build({ entryPoints: ['locales/pt-BR.js'], outfile: 'dist/locales/pt-BR.mjs', bundle: true, format: 'esm', target: 'es2020', legalComments: 'inline', charset: 'utf8' });

for (const f of ['dist/print-studio.mjs', 'dist/print-studio.js', 'dist/print-studio.min.js', 'dist/locales/pt-BR.mjs']) {
  const { size } = await stat(f);
  console.log(`${f.padEnd(28)} ${(size / 1024).toFixed(1)} kB`);
}
