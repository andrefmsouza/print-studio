(function () {
  'use strict';

  // ----------------------------------------------------------- sample data
  const logo = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">' +
    '<rect x="4" y="14" width="92" height="92" rx="20" fill="#1d4ed8"/>' +
    '<path d="M30 78 L50 40 L70 78 Z" fill="#fff"/><circle cx="50" cy="86" r="5" fill="#93c5fd"/>' +
    '<text x="110" y="58" font-family="Arial" font-weight="700" font-size="30" fill="#111827">Acme</text>' +
    '<text x="110" y="88" font-family="Arial" font-size="18" fill="#4b5563">trading</text></svg>');

  const company = {
    name: 'Acme Trading Co.',
    address: '123 Market Street · Springfield, IL 62701',
    taxId: 'Tax ID 12-3456789',
    phone: '+1 (555) 010-2030',
    logo,
  };

  // deterministic generator so the data does not change between reloads
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const customers = ['Corner Bakery', 'Main Street Grocery', 'Avenue Auto Parts', 'Wellness Pharmacy', 'Horizon Wholesale Food Distributors and Retail Supply', 'Page Two Bookstore', 'Hometown Diner', 'Solid Rock Construction', 'Loyal Friend Pet Shop', 'Clear View Optics'];
  const sellers = ['Ann Parker', 'Bruno Lima', 'Carla Smith', 'Diego Martin'];
  const cities = ['Springfield', 'Riverside', 'Fairview', 'Greenville', 'Madison'];
  const sales = Array.from({ length: 140 }, (_, i) => {
    const qty = 1 + Math.floor(rnd() * 40);
    const unit = Math.round((5 + rnd() * 300) * 100) / 100;
    return {
      order: 10500 + i,
      date: `2026-11-${String(1 + Math.floor(i / 5)).padStart(2, '0')}`,
      customer: pick(customers),
      seller: pick(sellers),
      city: pick(cities),
      quantity: qty,
      amount: Math.round(qty * unit * 100) / 100,
    };
  });

  const data = {
    company,
    report: { title: 'Sales Report', period: 'Nov 1, 2026 – Nov 30, 2026' },
    sales,
  };

  // ----------------------------------------------------------- demo options: language, theme, permissions
  const THEMES = {
    default: {},
    teal: { theme: { primary: '#0f766e', radius: '2px', modalRadius: '4px', panel: '#f6faf9' } },
    rose: { theme: { primary: '#e11d48', radius: '14px', modalRadius: '18px', viewer: '#f4eef0', font: '13px/1.45 Georgia, serif' } },
    custom: { className: 'my-company-editor', theme: { primary: '#0f172a' } },
  };
  const PERMS = [
    ['variables', 'Insert variables'],
    ['header', 'Edit the header'],
    ['footer', 'Edit the footer'],
    ['page', 'Paper settings'],
    ['text.inline', 'Write on the page'],
    ['text.color', 'Text colors'],
    ['structure', 'Add / remove / reorder'],
    ['dragdrop', 'Drag and drop'],
    ['resize', 'Resize with the mouse'],
    ['position', 'Fine positioning'],
    ['floating', 'Free elements'],
    ['labels', 'Label sheets'],
    ['barcode', 'Barcodes'],
    ['qrcode', 'QR codes'],
    ['text.rich', 'Mixed formatting in texts'],
    ['export.pdf', 'Export PDF'],
    ['export.png', 'Export PNG'],
    ['export.xlsx', 'Export Excel'],
    ['export.docx', 'Export Word'],
  ];
  const permBox = document.getElementById('perm-opts');
  PERMS.forEach(([id, label]) => {
    const l = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = true; cb.dataset.perm = id;
    l.append(cb, ' ' + label);
    permBox.appendChild(l);
  });
  const disabledPerms = () => [...permBox.querySelectorAll('input:not(:checked)')].map((i) => i.dataset.perm);

  const lang = () => document.getElementById('opt-lang').value;
  const editorOptions = () => Object.assign(
    lang() === 'pt-BR' ? { lang: 'pt-BR', locale: 'pt-BR', currency: 'BRL' } : { lang: 'en', locale: 'en-US', currency: 'USD' },
    THEMES[document.getElementById('opt-theme').value]);

  // ----------------------------------------------------------- persistence (a real system would use its API/database)
  const KEY_HEADER = 'printstudio.demo.header';
  const KEY_REPORT = 'printstudio.demo.report.sales';
  const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const store = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

  // The "default header" keeps only paper, font, header and footer.
  function headerTemplate() {
    const saved = load(KEY_HEADER);
    if (saved) return saved;
    const d = PrintStudio.defaultTemplate();
    return { page: d.page, font: d.font, header: d.header, footer: d.footer };
  }

  // The report defines its own content (body) and inherits header and footer.
  const reportBody = [
    { type: 'text', value: '{{report.title}}', fontSize: 14, bold: true, align: 'center' },
    { type: 'text', value: '{{report.period}}', fontSize: 9, align: 'center', color: '#4b5563', spaceAfter: 3 },
    {
      type: 'table', source: 'sales', fontSize: 8.5, borders: 'h', zebra: true, repeatHeader: true,
      headerBg: '#1f2937', headerColor: '#ffffff', padding: 1, showTotals: true,
      columns: [
        { field: 'order', label: 'Order', width: 9 },
        { field: 'date', label: 'Date', width: 11, format: 'date' },
        { field: 'customer', label: 'Customer', width: 30 },
        { field: 'seller', label: 'Seller', width: 14 },
        { field: 'city', label: 'City', width: 14, visible: false },
        { field: 'quantity', label: 'Qty', width: 8, align: 'right', format: 'integer', total: true },
        { field: 'amount', label: 'Amount', width: 14, align: 'right', format: 'currency', total: true },
      ],
    },
  ];

  function reportTemplate() {
    const adjustments = load(KEY_REPORT); // what the user saved for THIS report (paper + content)
    return PrintStudio.compose(headerTemplate(), { body: reportBody }, adjustments);
  }

  // ----------------------------------------------------------- screen 1: header
  const sampleBody = [
    { type: 'text', value: 'Report title', fontSize: 14, bold: true, align: 'center', spaceAfter: 2 },
    { type: 'text', value: 'Each report puts its own content here. This text is only a sample so you can see how the header and footer look on the page.', color: '#6b7280' },
  ];

  let mini = null;
  function refreshHeaderScreen() {
    const t = PrintStudio.compose(headerTemplate(), { body: sampleBody });
    const o = editorOptions();
    if (!mini) mini = PrintStudio.viewer(document.getElementById('mini'), t, data, { maxScale: 0.75, locale: o.locale, currency: o.currency, lang: o.lang });
    else mini.update(t, data);
    document.getElementById('json-out').textContent = JSON.stringify(headerTemplate(), (k, v) =>
      typeof v === 'string' && v.startsWith('data:') ? v.slice(0, 40) + '…' : v, 2);
  }

  document.getElementById('btn-edit-header').onclick = () => {
    PrintStudio.open(Object.assign(editorOptions(), {
      title: lang() === 'pt-BR' ? 'Cabeçalho e rodapé padrão' : 'Default header and footer',
      template: PrintStudio.compose(headerTemplate(), { body: sampleBody }),
      data,
      tabs: ['page', 'header', 'footer'],
      fileName: 'header',
      onSave: (t) => { store(KEY_HEADER, { page: t.page, font: t.font, header: t.header, footer: t.footer }); refreshHeaderScreen(); },
    }));
  };
  document.getElementById('btn-reset').onclick = () => { store(KEY_HEADER, null); refreshHeaderScreen(); };

  // ----------------------------------------------------------- screen 2: report
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  document.getElementById('count').textContent = sales.length;
  // built with DOM APIs (never innerHTML with data)
  const cell = (tag, text, cls) => { const c = document.createElement(tag); c.textContent = text; if (cls) c.className = cls; return c; };
  const salesTable = document.getElementById('sales-table');
  const thead = salesTable.createTHead().insertRow();
  [['Order'], ['Date'], ['Customer'], ['Seller'], ['City'], ['Qty', 'n'], ['Amount', 'n']].forEach(([t, c]) => thead.append(cell('th', t, c)));
  const tbody = salesTable.createTBody();
  sales.forEach((v) => {
    const tr = tbody.insertRow();
    tr.append(cell('td', v.order), cell('td', v.date), cell('td', v.customer), cell('td', v.seller), cell('td', v.city), cell('td', v.quantity, 'n'), cell('td', money.format(v.amount), 'n'));
  });

  const reportEditorOptions = (extra) => Object.assign(editorOptions(), {
    title: lang() === 'pt-BR' ? 'Imprimir · Vendas do mês' : 'Print · Monthly sales',
    template: reportTemplate(),
    data,
    disable: disabledPerms(),
    fileName: 'sales-november-2026',
    // save only what belongs to this report (paper and content); the header keeps coming from the default
    onSave: (t) => store(KEY_REPORT, { page: t.page, body: t.body }),
  }, extra);

  document.getElementById('btn-print').onclick = () => PrintStudio.open(reportEditorOptions());
  document.getElementById('btn-embed').onclick = () => {
    const box = document.getElementById('embed');
    box.hidden = false;
    PrintStudio.open(reportEditorOptions({ container: box, onClose: () => { box.hidden = true; box.replaceChildren(); } }));
  };
  document.getElementById('btn-print-direct').onclick = () => {
    const o = editorOptions();
    PrintStudio.print(reportTemplate(), data, { title: 'Monthly sales', locale: o.locale, currency: o.currency, lang: o.lang });
  };
  document.getElementById('btn-reset-report').onclick = () => { store(KEY_REPORT, null); alert('Adjustments discarded. The report uses the default header again.'); };

  // ----------------------------------------------------------- screen 3: HTML output
  document.getElementById('btn-html').onclick = () => {
    const o = editorOptions();
    const res = PrintStudio.toHTML(reportTemplate(), data, { meta: true, locale: o.locale, currency: o.currency, lang: o.lang });
    document.getElementById('html-out').value = res.html;
    document.getElementById('html-info').textContent = `${res.pages} pages · ${(res.html.length / 1024).toFixed(0)} kB`;
    // "another component": isolated with Shadow DOM, receives only the HTML string
    const host = document.getElementById('html-host');
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<style>.ps-page{box-shadow:0 1px 4px rgba(0,0,0,.2)}</style>' + res.html;
  };

  // ----------------------------------------------------------- screen 4: label sheet
  const streets = ['Oak Avenue', 'Maple Street', 'Pine Road', 'Cedar Lane', 'Elm Court'];
  const customerList = Array.from({ length: 40 }, (_, i) => ({
    code: 'C' + String(1001 + i),
    name: customers[i % customers.length],
    street: `${100 + i * 7} ${streets[i % streets.length]}`,
    city: `${cities[i % cities.length]}, IL 62${String(700 + i).padStart(3, '0')}`,
  }));
  const KEY_LABELS = 'printstudio.demo.labels';
  const labelsTemplate = () => load(KEY_LABELS) || {
    page: { size: 'A4', orientation: 'portrait', margins: { top: 15.1, right: 7.2, bottom: 0, left: 7.2 } },
    font: { family: 'Arial, Helvetica, sans-serif', size: 9, color: '#111111' },
    header: { enabled: false, rows: [] },
    footer: { enabled: false, rows: [] },
    body: [],
    labels: {
      enabled: true, source: 'customers', columns: 3, rows: 7, width: 63.5, height: 38.1, gapX: 2.5, gapY: 0, skip: 0,
      elements: [
        { type: 'text', value: '{{name}}', bold: true, x: 3, y: 3, width: 57.5, height: 5, autoShrink: true },
        { type: 'text', value: '{{street}}\n{{city}}', x: 3, y: 9, width: 40, height: 12, fontSize: 8 },
        { type: 'barcode', format: 'code128', value: '{{code}}', x: 3, y: 23, width: 36, height: 12, fontSize: 7 },
        { type: 'qrcode', value: 'https://example.com/c/{{code}}', x: 46, y: 21, width: 14, height: 14 },
      ],
    },
  };
  document.getElementById('btn-labels').onclick = () => PrintStudio.open(Object.assign(editorOptions(), {
    title: lang() === 'pt-BR' ? 'Etiquetas de clientes' : 'Customer labels',
    template: labelsTemplate(),
    data: { customers: customerList },
    disable: disabledPerms(),
    fileName: 'labels',
    onSave: (t) => store(KEY_LABELS, t),
  }));
  document.getElementById('btn-labels-reset').onclick = () => store(KEY_LABELS, null);

  // ----------------------------------------------------------- navigation
  function route() {
    const screen = (location.hash || '#header').slice(1);
    document.querySelectorAll('main > section').forEach((s) => { s.hidden = s.id !== 'screen-' + screen; });
    document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.screen === screen));
    if (screen === 'header') refreshHeaderScreen();
  }
  document.getElementById('opt-lang').onchange = () => { if (mini) mini.destroy(); mini = null; route(); };
  window.addEventListener('hashchange', route);
  route();
})();
