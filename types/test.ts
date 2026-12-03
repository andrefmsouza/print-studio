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
