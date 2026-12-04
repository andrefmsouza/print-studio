import { readFileSync } from 'node:fs';

const local = {
  'jspdf.umd.min.js': 'node_modules/jspdf/dist/jspdf.umd.min.js',
  'html2canvas.min.js': 'node_modules/html2canvas/dist/html2canvas.min.js',
};

/** Opens the harness page; CDN requests are answered with the identical files from node_modules (SRI still applies). */
export async function openHarness(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.route('https://cdnjs.cloudflare.com/**', (route) => {
    const name = route.request().url().split('/').pop();
    if (!local[name]) return route.abort();
    return route.fulfill({ body: readFileSync(local[name]), contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto('/tests/harness.html');
  await page.waitForFunction(() => window.PrintStudio && window.jsQR);
  await page.addScriptTag({ type: 'module', content: "import * as f from '/tests/fixture.mjs'; window.fixture = f;" });
  await page.waitForFunction(() => window.fixture);
  return errors;
}
