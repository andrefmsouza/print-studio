// Shared test data: a template that uses every feature and a data set that spans several pages.
export function bigData(n = 60) {
  const items = Array.from({ length: n }, (_, i) => ({
    sku: 'A' + i,
    name: 'Item ' + i + (i % 7 === 0 ? ' with a very long description that wraps over lines'.repeat(3) : ''),
    qty: i,
    price: i * 1.5,
  }));
  return { title: 'Test', company: { name: 'Acme' }, items };
}

export function fullTemplate() {
  return {
    page: { size: 'A4', orientation: 'portrait', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
    font: { family: 'Arial, sans-serif', size: 10, color: '#111111' },
    header: { enabled: true, rows: [{ columns: [{ width: 100, blocks: [{ type: 'text', value: '{{company.name}}', bold: true }] }] }] },
    footer: { enabled: true, rows: [{ columns: [{ width: 100, align: 'right', blocks: [{ type: 'text', value: 'Page {{page}} of {{pages}}' }] }] }] },
    body: [
      { type: 'text', rich: true, value: '<b>Bold</b> and <i>italic</i> {{title}} <img src=x onerror=alert(1)>' },
      { type: 'barcode', value: '7891234567895', format: 'ean13' },
      { type: 'qrcode', value: 'hello {{title}}' },
      { type: 'shape', shape: 'rounded', fill: '#eeeeff', height: 10 },
      {
        type: 'table', source: 'items', showTotals: true, repeatHeader: true,
        columns: [
          { field: 'sku', label: 'SKU', width: 20 },
          { field: 'name', label: 'Name', width: 50 },
          { field: 'qty', label: 'Qty', width: 15, total: true, format: 'integer', align: 'right' },
          { field: 'price', label: 'Price', width: 15, format: 'currency', total: true, align: 'right' },
        ],
      },
      { type: 'text', value: 'Long text '.repeat(900) },
    ],
    floating: [
      { type: 'text', value: 'APPROVED', x: 120, y: 60, width: 50, height: 10 },
      { type: 'shape', x: 20, y: 200, width: 40, height: 20 },
      { type: 'qrcode', value: 'x', x: 170, y: 250, width: 20, height: 20, pages: 'last' },
    ],
    watermark: { text: 'DRAFT', opacity: 0.1 },
  };
}
