import { test, expect } from '@playwright/test';
import { openHarness } from './helpers.mjs';

let errors;
test.beforeEach(async ({ page }) => { errors = await openHarness(page); });
test.afterEach(() => { if (errors) expect(errors).toEqual([]); });

const open = (page, opts = '{}') => page.evaluate(`window.ed = PrintStudio.open(Object.assign({ template: fixture.fullTemplate(), data: fixture.bigData(20), fileName: 't' }, ${opts})); 1`);
const tpl = (page) => page.evaluate(() => ed.getTemplate());
const center = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

test('opens with every tab and closes cleanly', async ({ page }) => {
  await open(page);
  await expect(page.locator('.ps-tabs .ps-tab')).toHaveText(['Page', 'Header', 'Footer', 'Content', 'Free', 'Labels']);
  await expect(page.locator('.ps-root .ps-page').first()).toBeVisible();
  await page.evaluate(() => ed.destroy());
  await expect(page.locator('.ps-root')).toHaveCount(0);
  // listeners were removed: pressing keys or clicking does nothing (and throws nothing)
  await page.keyboard.press('Delete');
  await page.mouse.click(10, 10);
});

test('barcode and QR code can be hidden with permissions', async ({ page }) => {
  await open(page, "{ disable: ['barcode', 'qrcode'] }");
  await page.locator('.ps-tab', { hasText: 'Content' }).click();
  await expect(page.locator('.ps-left button', { hasText: 'Shape' })).toBeVisible();
  await expect(page.locator('.ps-left button', { hasText: 'Barcode' })).toHaveCount(0);
  await expect(page.locator('.ps-left button', { hasText: 'QR Code' })).toHaveCount(0);
  await page.locator('.ps-tab', { hasText: 'Free' }).click();
  await expect(page.locator('.ps-left button', { hasText: 'QR Code' })).toHaveCount(0);
});

test('add a free element, move it with the mouse, undo', async ({ page }) => {
  await open(page, "{ snap: false }");
  await page.locator('.ps-tab', { hasText: 'Free' }).click();
  await page.locator('.ps-left button', { hasText: 'Shape' }).click();
  const before = (await tpl(page)).floating.at(-1);
  expect(before).toMatchObject({ type: 'shape', x: 22, y: 22, width: 40, height: 20 });
  const el = page.locator('.ps-page').first().locator('.ps-float[data-path="floating.3"]');
  const [x, y] = await center(el);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 20, { steps: 5 });
  await page.mouse.move(x + 80, y + 40, { steps: 5 });
  await page.mouse.up();
  const after = (await tpl(page)).floating.at(-1);
  expect(after.x).toBeGreaterThan(before.x + 10);
  expect(after.y).toBeGreaterThan(before.y + 5);
  // arrow keys nudge
  await page.keyboard.press('ArrowLeft');
  expect((await tpl(page)).floating.at(-1).x).toBeCloseTo(after.x - 0.5, 5);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await tpl(page)).floating.at(-1).x).toBe(before.x);
});

test('resize a free element with its handle', async ({ page }) => {
  await open(page, "{ snap: false }");
  await page.locator('.ps-page').first().locator('.ps-float[data-path="floating.1"]').click();
  const handle = page.locator('.ps-page').first().locator('.ps-fh-se');
  const [x, y] = await center(handle);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 30, { steps: 6 });
  await page.mouse.up();
  const f = (await tpl(page)).floating[1];
  expect(f.width).toBeGreaterThan(45);
  expect(f.height).toBeGreaterThan(22);
});

test('multi-selection: shift+click, align and distribute, delete', async ({ page }) => {
  await open(page);
  const p1 = page.locator('.ps-page').first();
  await p1.locator('.ps-float[data-path="floating.0"]').click();
  await p1.locator('.ps-float[data-path="floating.1"]').click({ modifiers: ['Shift'] });
  await expect(page.locator('.ps-right')).toContainText('2 elements selected');
  await page.locator('.ps-right button[title="Align left edges"]').click();
  let t = await tpl(page);
  expect(t.floating[0].x).toBe(t.floating[1].x);
  await page.locator('.ps-right button[title="Align top edges"]').click();
  t = await tpl(page);
  expect(t.floating[0].y).toBe(t.floating[1].y);
  await page.keyboard.press('Delete');
  t = await tpl(page);
  expect(t.floating.map((f) => f.type)).toEqual(['qrcode']);
});

test('marquee selection on an empty area', async ({ page }) => {
  await open(page);
  const pg = page.locator('.ps-page').first();
  const box = await pg.boundingBox();
  // drag from below the content (free space at the bottom-left of page 1 is covered by the table, so use the right margin)
  await page.mouse.move(box.x + box.width - 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height - 2, { steps: 8 });
  await page.mouse.up();
  const multi = await page.evaluate(() => ed.multi.slice().sort());
  expect(multi).toEqual(['floating.0', 'floating.1']);
});

test('drag a guide from the ruler and snap to it', async ({ page }) => {
  await open(page);
  const ruler = page.locator('.ps-ruler-x');
  const rb = await ruler.boundingBox();
  const pg = await page.locator('.ps-page').first().boundingBox();
  await page.mouse.move(pg.x + 100, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(pg.x + 100, pg.y + 300, { steps: 6 });
  await page.mouse.up();
  const g = (await tpl(page)).guides;
  expect(g.y.length).toBe(1);
  await expect(page.locator('.ps-guide-y')).not.toHaveCount(0);
});

test('labels tab: enable, choose a preset, add an element', async ({ page }) => {
  await open(page);
  await page.locator('.ps-tab', { hasText: 'Labels' }).click();
  await page.locator('.ps-left label', { hasText: 'Print a sheet of labels' }).click();
  await page.locator('.ps-left select').nth(1).selectOption({ index: 2 });
  let t = await tpl(page);
  expect(t.labels).toMatchObject({ enabled: true, source: 'items', columns: 2, rows: 7 });
  expect(t.labels.elements.length).toBe(1);
  await page.locator('.ps-left button', { hasText: 'QR Code' }).click();
  t = await tpl(page);
  expect(t.labels.elements[1].type).toBe('qrcode');
  await expect(page.locator('.ps-root .ps-lbl').first()).toBeVisible();
  expect(await page.locator('.ps-root .ps-lbl').count()).toBe(20);
});

test('rich text: bold on selected words, paste is plain text', async ({ page }) => {
  await open(page, `{ template: PrintStudio.normalize({ page: { size: 'A4' }, body: [{ type: 'text', value: 'Hello world' }] }) }`);
  const text = page.locator('.ps-page .ps-body .ps-text').first();
  await text.dblclick();
  await expect(text).toHaveAttribute('contenteditable', 'true');
  // select "Hello"
  await page.evaluate(() => {
    const el = document.querySelector('.ps-inline');
    const node = el.firstChild;
    const r = document.createRange();
    r.setStart(node, 0); r.setEnd(node, 5);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await page.keyboard.press('Control+b');
  await page.keyboard.press('End');
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/html', '<img src=x onerror="window.__xss=1"><b>bold</b>');
    dt.setData('text/plain', ' pasted');
    document.querySelector('.ps-inline').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.keyboard.press('Escape');
  const b = (await tpl(page)).body[0];
  expect(b.rich).toBe(true);
  expect(b.value).toMatch(/^<b>Hello<\/b> world ?pasted$/);
  expect(b.value).not.toContain('img');
  // remove formatting from the panel
  await page.locator('.ps-page .ps-body .ps-text').first().click();
  await page.locator('.ps-right button', { hasText: 'Remove formatting' }).click();
  const b2 = (await tpl(page)).body[0];
  expect(b2.rich).toBeUndefined();
  expect(b2.value).toMatch(/^Hello world ?pasted$/);
});

test('export menu downloads Excel and Word files', async ({ page }) => {
  await open(page);
  for (const [label, ext] of [['Excel', 'xlsx'], ['Word', 'docx']]) {
    await page.locator('.ps-dd > button').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.ps-menu div', { hasText: label }).click()]);
    expect(dl.suggestedFilename()).toBe('t.' + ext);
  }
});

test('read-only mode cannot change the template', async ({ page }) => {
  await open(page, '{ readOnly: true }');
  const before = JSON.stringify(await tpl(page));
  await page.locator('.ps-page').first().locator('.ps-float').first().dblclick();
  await page.keyboard.press('Delete');
  expect(JSON.stringify(await tpl(page))).toBe(before);
});
