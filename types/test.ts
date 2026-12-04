// Compile-only check that the public types are usable (run with `npm run typecheck`).
import PrintStudio = require('./index');

const template: PrintStudio.Template = {
  page: { size: 'A4', orientation: 'landscape', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
  header: {
    enabled: true,
    height: 25,
    rows: [{ columns: [{ width: 100, align: 'center', blocks: [{ type: 'text', value: '{{company.name}}', fontSize: 12, autoShrink: true }] }] }],
  },
  body: [{ type: 'table', source: 'items', columns: [{ field: 'name' }, { field: 'price', format: 'currency', total: true }] }],
};

const editor: PrintStudio.Editor = PrintStudio.open({
  template,
  data: { company: { name: 'Acme' }, items: [] },
  disable: ['variables', 'header', 'text.color'],
  theme: { primary: '#0f766e', radius: '2px' },
  onSave: (t) => console.log(t.page.size),
});
editor.getTemplate();

const html: string = PrintStudio.toHTML(template, {}, { includeStyles: false });
const meta = PrintStudio.toHTML(template, {}, { meta: true });
const pages: number = meta.pages;
void html; void pages;

const full: PrintStudio.Template = {
  page: { size: 'A4' },
  body: [
    { type: 'text', rich: true, value: '<b>Bold</b> {{name}}', keepTogether: true },
    { type: 'barcode', format: 'ean13', value: '789123456789' },
    { type: 'qrcode', value: '{{url}}', size: 25, ecc: 'Q' },
    { type: 'shape', shape: 'rounded', fill: '#eeeeee', height: 12 },
  ],
  floating: [{ type: 'text', value: 'PAID', x: 150, y: 40, width: 40, height: 10, pages: 'first' }],
  watermark: { text: 'DRAFT', opacity: 0.1, layer: 'back' },
  background: { src: 'form.png', print: false },
  guides: { x: [105], y: [] },
  labels: {
    enabled: true, source: 'people', columns: 3, rows: 7, width: 63.5, height: 38.1, skip: 2,
    elements: [{ type: 'qrcode', value: '{{id}}', x: 2, y: 2, width: 20, height: 20 }],
  },
};
async function exportsCheck(): Promise<void> {
  const xlsx: Blob = await PrintStudio.toXLSX(full, {});
  const docx: Blob = await PrintStudio.toDOCX(full, {}, { locale: 'pt-BR', currency: 'BRL' });
  const pdf: Blob = await PrintStudio.toPDF(full, {}, { mode: 'vector' });
  const svg: SVGSVGElement = PrintStudio.qrcode('hello', { ecc: 'H' });
  const bar = PrintStudio.barcode('12345', 'code128');
  PrintStudio.open({ disable: ['barcode', 'qrcode', 'export.docx'], tabs: ['page', 'floating', 'labels'], snap: false });
  void xlsx; void docx; void pdf; void svg; void bar.modules; void PrintStudio.sanitizeHTML('<b>x</b>');
}
void exportsCheck;
