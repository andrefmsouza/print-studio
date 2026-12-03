// Builds the distributable files:
//   dist/print-studio.js       UMD (script tag, CommonJS, AMD), unminified
//   dist/print-studio.min.js   UMD, minified
//   dist/print-studio.mjs      ES module (default export)
//   dist/locales/pt-BR.mjs     ES module (default export: the translation dictionary)
import { build } from 'esbuild';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist/locales', { recursive: true });

await copyFile('src/print-studio.js', 'dist/print-studio.js');

await build({
  entryPoints: ['src/print-studio.js'],
  outfile: 'dist/print-studio.min.js',
  minify: true,
  target: 'es2020',
  legalComments: 'inline',
});

await build({
  entryPoints: ['src/print-studio.js'],
  outfile: 'dist/print-studio.mjs',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  legalComments: 'inline',
});

await build({
  entryPoints: ['locales/pt-BR.js'],
  outfile: 'dist/locales/pt-BR.mjs',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  legalComments: 'inline',
});

for (const f of ['dist/print-studio.js', 'dist/print-studio.min.js', 'dist/print-studio.mjs', 'dist/locales/pt-BR.mjs']) {
  const { size } = await stat(f);
  console.log(`${f.padEnd(28)} ${(size / 1024).toFixed(1)} kB`);
}
