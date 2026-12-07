import { test, expect } from '@playwright/test';
import { openHarness } from './helpers.mjs';

let errors;
test.beforeEach(async ({ page }) => { errors = await openHarness(page); });
test.afterEach(() => { if (errors) expect(errors).toEqual([]); });

test.describe('QR code', () => {
  test('decodes back to the same text (several lengths, modes and ECC levels)', async ({ page }) => {
    const samples = [
      ['1234567890', 'M'],
      ['HELLO WORLD 2026', 'Q'],
      ['https://example.com/order?id=42&x=ção', 'M'],
      ['a'.repeat(120), 'L'],
      ['Nota fiscal 0001 — R$ 1.234,56 — chave ' + '9'.repeat(44), 'H'],
      ['x'.repeat(600), 'L'],
    ];
    const results = await page.evaluate(async (samples) => {
      const decode = async (text, ecc) => {
        const svg = PrintStudio.qrcode(text, { ecc });
        const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
        const img = new Image();
        img.src = url;
        await img.decode();
        const n = 8 * svg.viewBox.baseVal.width;
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, n, n);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, n, n);
        const r = window.jsQR(ctx.getImageData(0, 0, n, n).data, n, n);
        return r ? r.data : null;
      };
      const out = [];
      for (const [t, e] of samples) out.push(await decode(t, e));
      return out;
    }, samples);
    expect(results).toEqual(samples.map((s) => s[0]));
  });

  test('rejects text that is too long', async ({ page }) => {
    const msg = await page.evaluate(() => { try { PrintStudio.qrcode('x'.repeat(5000), { ecc: 'H' }); return 'no error'; } catch (e) { return e.message; } });
    expect(msg).not.toBe('no error');
  });
});

test.describe('Barcodes', () => {
  test('EAN/UPC check digits and structure', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const c = await import('/src/codes.js');
      const ean13 = c.barcodeBits('789123456789', 'ean13');
      const ean8 = c.barcodeBits('9638507', 'ean8');
      const upca = c.barcodeBits('03600029145', 'upca');
      let bad = null;
      try { c.barcodeBits('7891234567890', 'ean13'); } catch (e) { bad = e.message; }
      return {
        d13: c.eanCheckDigit('789123456789'), t13: ean13.text, l13: ean13.bits.length,
        t8: ean8.text, l8: ean8.bits.length, tu: upca.text, lu: upca.bits.length,
        guards: ean13.bits.startsWith('101') && ean13.bits.endsWith('101') && ean13.bits.slice(45, 50) === '01010',
        bad,
      };
    });
    expect(String(r.d13)).toBe('5');
    expect(r.t13).toBe('7891234567895');
    expect(r.l13).toBe(95);
    expect(r.t8).toBe('96385074');
    expect(r.l8).toBe(67);
    expect(r.tu).toBe('036000291452');
    expect(r.lu).toBe(95);
    expect(r.guards).toBe(true);
    expect(r.bad).toBeTruthy(); // wrong check digit
  });

  test('Code 128 has a valid checksum and stop pattern', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const c = await import('/src/codes.js');
      // Code 128 patterns (bar/space widths) indexed by symbol value, to decode the bits back.
      const W = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232'];
      const toBits = (w) => [...w].map((n, i) => (i % 2 ? '0' : '1').repeat(+n)).join('');
      const table = new Map(W.map((w, i) => [toBits(w), i]));
      const check = (value) => {
        const { bits } = c.barcodeBits(value, 'code128');
        const body = bits.slice(0, -13);
        const syms = [];
        for (let i = 0; i < body.length; i += 11) syms.push(table.get(body.slice(i, i + 11)));
        const data = syms.slice(0, -1);
        const sum = data.reduce((s, v, i) => s + v * (i || 1), 0) % 103;
        return { ok: bits.endsWith('1100011101011') && !syms.includes(undefined) && sum === syms[syms.length - 1], start: syms[0] };
      };
      return [check('ABC-123'), check('12345678'), check('Pedido 42 / lote 0007'), check('0')];
    });
    for (const x of r) expect(x.ok).toBe(true);
    expect(r[1].start).toBe(105); // all digits: starts in set C
    expect(r[0].start).toBe(104); // set B
  });
});

test.describe('Security', () => {
  test('rich text sanitizer removes scripts, handlers and unsafe styles', async ({ page }) => {
    const out = await page.evaluate(() => {
      window.__xss = 0;
      const attacks = [
        '<img src=x onerror="window.__xss=1">',
        '<script>window.__xss=1</script>',
        '<b onclick="window.__xss=1" onmouseover="window.__xss=1">x</b>',
        '<a href="javascript:window.__xss=1">x</a>',
        '<svg onload="window.__xss=1"><circle/></svg>',
        '<iframe src="javascript:window.__xss=1"></iframe>',
        '<span style="background-image:url(javascript:alert(1));color:red">x</span>',
        '<span style="color:expression(alert(1))">x</span>',
        '<style>*{background:url(//evil)}</style>',
        '<math><mtext><table><mglyph><style><img src=x onerror="window.__xss=1">',
        '<div><form action="//evil"><input name=a></form></div>',
        '<object data="data:text/html,<script>window.__xss=1</script>"></object>',
        '<!--><img src=x onerror="window.__xss=1">-->',
      ];
      return attacks.map((a) => PrintStudio.sanitizeHTML(a));
    });
    for (const s of out) {
      expect(s).not.toMatch(/<(script|img|svg|iframe|style|object|form|input|a|math)\b/i);
      expect(s).not.toMatch(/\son\w+\s*=/i);
      expect(s).not.toMatch(/javascript:|expression\(|url\(/i);
    }
    expect(out[6]).toContain('color: red');
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__xss)).toBe(0);
  });

  test('data values are never interpreted as HTML (rich text, plain text, tables, toHTML)', async ({ page }) => {
    const r = await page.evaluate(() => {
      window.__xss = 0;
      const evil = '<img src=x onerror="window.__xss=1">';
      const t = PrintStudio.normalize({
        page: { size: 'A4' },
        body: [
          { type: 'text', rich: true, value: '<b>{{name}}</b>' },
          { type: 'text', value: '{{name}}' },
          { type: 'table', source: 'rows', columns: [{ field: 'name', label: evil }] },
          { type: 'image', src: '{{logo}}', height: 10 },
        ],
      });
      const data = { name: evil, rows: [{ name: evil }], logo: 'javascript:window.__xss=1' };
      const host = document.createElement('div');
      document.body.append(host);
      PrintStudio.render(t, data, host);
      const html = PrintStudio.toHTML(t, data);
      const res = { imgs: host.querySelectorAll('img').length, html };
      host.remove();
      return res;
    });
    expect(r.imgs).toBe(0);
    expect(r.html).not.toContain('<img src="x"');
    expect(r.html).not.toMatch(/<img[^>]*onerror/);
    expect(r.html).toContain('&lt;img');
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__xss)).toBe(0);
  });

  test('safeURL only accepts http(s), blob, relative and data:image', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { safeURL } = await import('/src/util.js');
      return {
        ok: ['https://a.com/x.png', 'http://a.com/x.png', 'logo.png', '/img/x.png', 'blob:https://a.com/1', 'data:image/png;base64,AAAA'].map(safeURL),
        bad: ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>', 'data:image/svg+xml;base64,PHN2Zz4=', 'vbscript:x', 'file:///etc/passwd', 'data:application/pdf;base64,AAAA'].map(safeURL),
      };
    });
    expect(r.ok.every(Boolean)).toBe(true);
    // data:image/svg+xml is allowed only inside <img> (scripts never run there); everything else is refused
    expect(r.bad.filter((u, i) => i !== 4)).toEqual(['', '', '', '', '', '', '']);
  });

  test('colors and CSS values cannot inject CSS', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { safeColor } = await import('/src/richtext.js');
      return ['#fff', '#112233', 'red', 'rgb(1,2,3)', 'rgba(1, 2, 3, 0.5)', 'red;background:url(x)', 'url(javascript:1)', 'expression(alert(1))', '#fff}body{x:y'].map(safeColor);
    });
    expect(r.slice(0, 5).every(Boolean)).toBe(true);
    expect(r.slice(5)).toEqual(['', '', '', '']);
  });

  test('templates and data cannot pollute Object.prototype', async ({ page }) => {
    const r = await page.evaluate(() => {
      const evil = JSON.parse('{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted2": 1}}, "page": {"size": "A4", "__proto__": {"polluted3": 1}}}');
      PrintStudio.compose(PrintStudio.defaultTemplate(), evil);
      PrintStudio.normalize(evil);
      const t = PrintStudio.normalize({ page: { size: 'A4' }, body: [{ type: 'text', value: '[{{__proto__}}][{{constructor.name}}][{{a.__proto__.x}}][{{toString}}]' }] });
      const host = document.createElement('div');
      PrintStudio.render(t, { a: {} }, host);
      return { polluted: [({}).polluted, ({}).polluted2, ({}).polluted3], text: host.querySelector('.ps-text').textContent };
    });
    expect(r.polluted).toEqual([undefined, undefined, undefined]);
    expect(r.text).toBe('[][][][]');
  });

  test('CDN libraries are loaded with Subresource Integrity', async ({ page }) => {
    await page.evaluate(() => PrintStudio.toPDF(PrintStudio.defaultTemplate(), {}));
    const scripts = await page.evaluate(() => [...document.querySelectorAll('script[src^="https:"]')].map((s) => ({ integrity: s.integrity, cross: s.crossOrigin, ref: s.referrerPolicy })));
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) {
      expect(s.integrity).toMatch(/^sha512-/);
      expect(s.cross).toBe('anonymous');
      expect(s.ref).toBe('no-referrer');
    }
  });

  test('a tampered CDN file is refused', async ({ page }) => {
    await page.route('https://cdnjs.cloudflare.com/**', (route) => route.fulfill({ body: 'window.jspdf={jsPDF:function(){}}', contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' } }));
    const msg = await page.evaluate(() => PrintStudio.toPDF(PrintStudio.defaultTemplate(), {}).then(() => 'loaded', (e) => e.message));
    expect(msg).not.toBe('loaded');
    expect(await page.evaluate(() => typeof window.jspdf)).toBe('undefined');
  });
});

test.describe('Pagination', () => {
  test('a long text continues on the next pages without losing words', async ({ page }) => {
    const r = await page.evaluate(() => {
      const words = Array.from({ length: 2500 }, (_, i) => 'w' + i);
      const t = PrintStudio.normalize({ page: { size: 'A5' }, body: [{ type: 'text', value: 'Intro' }, { type: 'text', value: words.join(' ') }] });
      const host = document.createElement('div');
      document.body.append(host);
      const info = PrintStudio.render(t, {}, host);
      const parts = [...host.querySelectorAll('.ps-body .ps-text')].slice(1).map((e) => e.textContent.trim());
      const overflow = [...host.querySelectorAll('.ps-body')].some((b) => b.scrollHeight > b.clientHeight + 1);
      host.remove();
      return { pages: info.pages, joined: parts.join(' ').split(/\s+/), expected: words, overflow };
    });
    expect(r.pages).toBeGreaterThan(3);
    expect(r.joined).toEqual(r.expected);
    expect(r.overflow).toBe(false);
  });

  test('keepTogether moves the whole text to the next page instead of splitting it', async ({ page }) => {
    const r = await page.evaluate(() => {
      const t = PrintStudio.normalize({ page: { size: 'A5' }, body: [{ type: 'spacer', height: 150 }, { type: 'text', keepTogether: true, value: 'word '.repeat(400) }] });
      const host = document.createElement('div');
      document.body.append(host);
      const info = PrintStudio.render(t, {}, host);
      return { pages: info.pages, parts: host.querySelectorAll('.ps-body .ps-text').length };
    });
    expect(r.pages).toBe(2);
    expect(r.parts).toBe(1);
  });

  test('a table row taller than a page is split across pages', async ({ page }) => {
    const r = await page.evaluate(() => {
      const long = Array.from({ length: 1500 }, (_, i) => 't' + i).join(' ');
      const rows = [{ id: 1, text: 'short' }, { id: 2, text: long }, { id: 3, text: 'after' }];
      const t = PrintStudio.normalize({ page: { size: 'A5' }, body: [{ type: 'table', source: 'rows', repeatHeader: true, columns: [{ field: 'id', label: 'ID', width: 10 }, { field: 'text', label: 'Text', width: 90 }] }] });
      const host = document.createElement('div');
      document.body.append(host);
      const info = PrintStudio.render(t, { rows }, host);
      const cells = [...host.querySelectorAll('tbody tr')].map((tr) => tr.children[1].textContent.trim()).filter((s) => s !== 'short' && s !== 'after');
      const overflow = [...host.querySelectorAll('.ps-body')].some((b) => b.scrollHeight > b.clientHeight + 1);
      const heads = host.querySelectorAll('thead').length;
      host.remove();
      return { pages: info.pages, joined: cells.join(' ').split(/\s+/), expected: long.split(' '), overflow, heads };
    });
    expect(r.pages).toBeGreaterThan(2);
    expect(r.joined).toEqual(r.expected);
    expect(r.overflow).toBe(false);
    expect(r.heads).toBe(r.pages); // header repeated on every page
  });

  test('table totals and page numbers', async ({ page }) => {
    const r = await page.evaluate(() => {
      const host = document.createElement('div');
      document.body.append(host);
      const info = PrintStudio.render(fixture.fullTemplate(), fixture.bigData(), host);
      const foot = [...host.querySelectorAll('.ps-footer')].map((f) => f.textContent.trim());
      const total = host.querySelector('tfoot, .ps-total')?.textContent || '';
      host.remove();
      return { pages: info.pages, foot, total };
    });
    expect(r.foot).toEqual(Array.from({ length: r.pages }, (_, i) => `Page ${i + 1} of ${r.pages}`));
    expect(r.total).toContain('1,770'); // sum of qty 0..59
  });
});

test.describe('Page elements', () => {
  test('free elements, watermark and background on the right pages', async ({ page }) => {
    const r = await page.evaluate(() => {
      const t = fixture.fullTemplate();
      t.background = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', opacity: 0.5 };
      const host = document.createElement('div');
      document.body.append(host);
      const info = PrintStudio.render(t, fixture.bigData(), host);
      const pages = [...host.querySelectorAll('.ps-page')];
      const res = {
        pages: info.pages,
        perPage: pages.map((p) => p.querySelectorAll('.ps-float').length),
        qrLast: !!pages[pages.length - 1].querySelector('.ps-float.ps-code svg'),
        wm: pages.map((p) => p.querySelector('[data-ps-watermark]')?.textContent),
        bg: pages.every((p) => p.querySelector('.ps-layer-bg img')),
        pos: (() => { const f = pages[0].querySelector('.ps-float'); return [f.style.left, f.style.top, f.style.width]; })(),
      };
      t.background.print = false;
      host.replaceChildren();
      PrintStudio.render(t, fixture.bigData(), host);
      res.bgHidden = !host.querySelector('.ps-layer-bg img');
      host.remove();
      return res;
    });
    expect(r.perPage).toEqual([...Array(r.pages - 1).fill(2), 3]);
    expect(r.qrLast).toBe(true);
    expect(r.wm.every((w) => w === 'DRAFT')).toBe(true);
    expect(r.bg).toBe(true);
    expect(r.bgHidden).toBe(true);
    expect(r.pos).toEqual(['120mm', '60mm', '50mm']);
  });

  test('label sheets: one label per record, skip and several sheets', async ({ page }) => {
    const r = await page.evaluate(() => {
      const t = PrintStudio.normalize({ page: { size: 'A4', margins: { top: 15, left: 7, right: 7, bottom: 10 } } });
      t.labels = { enabled: true, source: 'items', columns: 3, rows: 7, width: 63.5, height: 38.1, gapX: 2.5, gapY: 0, skip: 2, elements: [
        { type: 'text', value: '{{sku}} #{{$index}}', x: 2, y: 2, width: 50, height: 8 },
        { type: 'barcode', value: '{{sku}}', x: 2, y: 12, width: 50, height: 18 },
      ] };
      const host = document.createElement('div');
      const info = PrintStudio.render(t, fixture.bigData(50), host);
      const cells = [...host.querySelectorAll('.ps-lbl')];
      return {
        pages: info.pages, cells: cells.length,
        texts: cells.slice(0, 4).map((c) => c.textContent.replace(/\s+/g, ' ').trim()),
        bars: host.querySelectorAll('.ps-lbl svg').length,
        noHeader: !host.querySelector('.ps-header'),
      };
    });
    expect(r.cells).toBe(52);
    expect(r.pages).toBe(3);
    expect(r.texts[0]).toBe('');
    expect(r.texts[2]).toMatch(/^A0 #1/);
    expect(r.bars).toBe(50);
    expect(r.noHeader).toBe(true);
  });

  test('shapes, barcodes and QR codes render in the flow', async ({ page }) => {
    const r = await page.evaluate(() => {
      const host = document.createElement('div');
      PrintStudio.render(fixture.fullTemplate(), fixture.bigData(), host);
      const shape = host.querySelector('.ps-body .ps-shape');
      return { shapeRadius: shape.style.borderRadius, codes: host.querySelectorAll('.ps-body .ps-code svg').length, barText: host.querySelector('.ps-code-text')?.textContent };
    });
    expect(r.shapeRadius).toBe('3mm');
    expect(r.codes).toBe(2);
    expect(r.barText).toBe('7891234567895');
  });
});

test.describe('Output', () => {
  test('vector PDF has the right pages and selectable text', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const blob = await PrintStudio.toPDF(fixture.fullTemplate(), fixture.bigData(), { compress: false });
      const txt = await blob.text();
      return { type: blob.type, pages: (txt.match(/\/Type \/Page\b/g) || []).length, approved: txt.includes('(APPROVED)'), item: txt.includes('(Item)'), draft: txt.includes('(DRAFT)'), head: txt.slice(0, 5) };
    });
    expect(r.head).toBe('%PDF-');
    expect(r.pages).toBe(4);
    expect(r.approved && r.item && r.draft).toBe(true);
  });

  test('raster PDF and PNG', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const t = PrintStudio.normalize({ page: { size: 'A5' }, body: [{ type: 'text', value: 'Hello' }] });
      const pdf = await PrintStudio.toPDF(t, {}, { mode: 'raster', dpi: 72 });
      const imgs = await PrintStudio.toImages(t, {}, { dpi: 72 });
      const bmp = await createImageBitmap(imgs[0]);
      return { pdf: pdf.size > 1000, n: imgs.length, w: bmp.width, h: bmp.height };
    });
    expect(r.pdf).toBe(true);
    expect(r.n).toBe(1);
    expect(Math.abs(r.w - 148 / 25.4 * 72)).toBeLessThanOrEqual(1);
    expect(Math.abs(r.h - 210 / 25.4 * 72)).toBeLessThanOrEqual(1);
  });

  test('Excel file: valid XML, numbers, totals and header', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { unzipSync, strFromU8 } = await import('/node_modules/fflate/esm/browser.js');
      const blob = await PrintStudio.toXLSX(fixture.fullTemplate(), fixture.bigData());
      const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
      const bad = Object.keys(files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))
        .filter((n) => new DOMParser().parseFromString(strFromU8(files[n]), 'application/xml').querySelector('parsererror'));
      const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
      return { type: blob.type, names: Object.keys(files).sort(), bad, sum: /<f>SUM\([A-Z]+\d+:[A-Z]+\d+\)<\/f>/.test(sheet), num: /<c r="C\d+"[^>]*><v>59<\/v>/.test(sheet), header: /Acme/.test(sheet), noFormulaFromData: !/<f>[^S]/.test(sheet) };
    });
    expect(r.type).toContain('spreadsheetml');
    expect(r.names).toContain('xl/workbook.xml');
    expect(r.bad).toEqual([]);
    expect(r.sum && r.num && r.header && r.noFormulaFromData).toBe(true);
  });

  test('Excel: values that look like formulas stay text', async ({ page }) => {
    const sheet = await page.evaluate(async () => {
      const { unzipSync, strFromU8 } = await import('/node_modules/fflate/esm/browser.js');
      const t = PrintStudio.normalize({ page: { size: 'A4' }, body: [{ type: 'table', source: 'rows', columns: [{ field: 'a', label: 'A' }] }] });
      const blob = await PrintStudio.toXLSX(t, { rows: [{ a: '=HYPERLINK("http://evil","x")' }, { a: '+cmd|x' }, { a: 'a\u0001b<c>&' }] });
      return strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['xl/worksheets/sheet1.xml']);
    });
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('=HYPERLINK(&quot;http://evil&quot;,&quot;x&quot;)');
    expect(sheet).toContain('ab&lt;c&gt;&amp;');
  });

  test('Word file: valid XML, header, footer with page fields, table and images', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const { unzipSync, strFromU8 } = await import('/node_modules/fflate/esm/browser.js');
      const blob = await PrintStudio.toDOCX(fixture.fullTemplate(), fixture.bigData());
      const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
      const bad = Object.keys(files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))
        .filter((n) => new DOMParser().parseFromString(strFromU8(files[n]), 'application/xml').querySelector('parsererror'));
      const doc = strFromU8(files['word/document.xml']);
      const footer = strFromU8(files['word/footer1.xml']);
      return { type: blob.type, bad, media: Object.keys(files).filter((n) => n.startsWith('word/media/')).length, table: /<w:tbl>/.test(doc), rows: (doc.match(/<w:tr>/g) || []).length, bold: /<w:b\/>/.test(doc), page: /PAGE/.test(footer) && /NUMPAGES/.test(footer), header: /Acme/.test(strFromU8(files['word/header1.xml'])), noScript: !/onerror/.test(doc) };
    });
    expect(r.type).toContain('wordprocessingml');
    expect(r.bad).toEqual([]);
    expect(r.media).toBeGreaterThanOrEqual(2);
    expect(r.table && r.bold && r.page && r.header && r.noScript).toBe(true);
    expect(r.rows).toBeGreaterThan(60);
  });

  test('toHTML standalone document', async ({ page }) => {
    const html = await page.evaluate(() => PrintStudio.toHTML(fixture.fullTemplate(), fixture.bigData(), { standalone: true, title: '<x>' }));
    expect(html).toMatch(/^<!DOCTYPE html>/i);
    expect(html).toContain('@page');
    expect(html).toContain('&lt;x&gt;');
  });
});

test('hostile templates finish quickly (no endless pagination)', async ({ page }) => {
  const r = await page.evaluate(() => {
    const out = [];
    const run = (t, d) => {
      const host = document.createElement('div');
      document.body.append(host);
      const s = performance.now();
      const i = PrintStudio.render(t, d || {}, host);
      host.remove();
      out.push({ pages: i.pages, ms: performance.now() - s });
    };
    const N = (x) => PrintStudio.normalize(x);
    run(N({ page: { size: 'A5' }, body: [{ type: 'text', value: 'Supercalifragilistic word '.repeat(50), fontSize: 500 }] }));
    run(N({ page: { size: 'A5' }, header: { enabled: true, height: 900, rows: [{ columns: [{ width: 100, blocks: [{ type: 'text', value: 'x' }] }] }] }, body: [{ type: 'text', value: 'hello '.repeat(300) }] }));
    run(N({ page: { size: 'A5', margins: { top: 500, bottom: 500, left: 500, right: 500 } }, body: [{ type: 'text', value: 'hello '.repeat(300) }] }));
    run(N({ page: { size: 'A5' }, body: [{ type: 'image', src: 'x.png', height: 5000 }, { type: 'spacer', height: 9000 }] }));
    run(N({ page: { size: 'A5' }, body: [{ type: 'table', source: 'r', columns: [{ field: 'a' }], fontSize: 300 }] }), { r: Array.from({ length: 5 }, () => ({ a: 'longword'.repeat(20) })) });
    run(Object.assign(N({ page: { size: 'A4' } }), { labels: { enabled: true, source: 'r', columns: 1e6, rows: 1e6, width: 0, height: -1, elements: [] } }), { r: [{ a: 1 }, { a: 2 }] });
    return out;
  });
  for (const x of r) {
    expect(x.ms).toBeLessThan(2000);
    expect(x.pages).toBeLessThan(50);
  }
});
