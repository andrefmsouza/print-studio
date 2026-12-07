# PrintStudio

**A visual print-layout editor for the web. What you see on screen is exactly what comes out of the printer.**

Let your users design report headers, footers, printable documents and label sheets on a real page (A4, Letter, custom size…), write directly on it, drag things around, and print, export to PDF, PNG, Excel or Word, or render to HTML, with the same result everywhere.

- **No dependencies, no CSS to import.** One UMD file (≈52 kB gzipped) that works with a `<script>` tag, CommonJS, AMD or ES modules. jsPDF and html2canvas are lazy-loaded (with Subresource Integrity) only for PDF/PNG export.
- **Framework-agnostic.** Plain DOM; use it from React, Vue, Angular, jQuery or server-rendered pages.
- **JSON templates.** Store them in your database; HTML, PDF, PNG, Excel and Word are just outputs.
- **Long content just works.** Tables and texts continue on the next page, and a single table row taller than a page is split too.

## Why

Printing HTML usually goes wrong for the same reasons: rich-text editors produce markup with no notion of a page, fonts are sized in px/em, the browser decides where pages break, and the screen and the printer are two different renderings. A header designed in portrait falls apart in landscape.

PrintStudio fixes that by design:

| Problem | How PrintStudio handles it |
|---|---|
| Content has no notion of a page | Pages have physical sizes in **mm**; the template is JSON |
| Font sizes change between screen and paper | Fonts are always in **pt**, with optional auto-shrink to fit one line |
| Headers break when the paper is rotated | Rows and columns with **proportional widths** adapt to the orientation |
| The browser decides where to break pages | PrintStudio **paginates itself** (repeats table headers, computes `{{page}}/{{pages}}`) |
| Screen and print are different renderings | Screen, print, PDF, PNG and HTML use **one renderer**; the preview is laid out at 100% and only scaled with `transform` |

## Install

```bash
npm install @andrefmsouza/print-studio
```

or with a script tag:

```html
<script src="https://cdn.jsdelivr.net/npm/@andrefmsouza/print-studio/dist/print-studio.min.js"></script>
<!-- optional UI translation -->
<script src="https://cdn.jsdelivr.net/npm/@andrefmsouza/print-studio/locales/pt-BR.js"></script>
```

```js
import PrintStudio from '@andrefmsouza/print-studio';        // ES modules
const PrintStudio = require('@andrefmsouza/print-studio');   // CommonJS
```

## Quick start

```js
const data = {
  company: { name: 'Acme Trading Co.', logo: '/logo.png' },
  items: [{ name: 'Widget', qty: 2, price: 9.9 }, { name: 'Gadget', qty: 1, price: 24.5 }],
};

const template = PrintStudio.compose(PrintStudio.defaultTemplate(), {
  body: [
    { type: 'text', value: 'Invoice', fontSize: 16, bold: true, align: 'center' },
    { type: 'table', source: 'items', showTotals: true, columns: [
      { field: 'name', label: 'Item', width: 60 },
      { field: 'qty', label: 'Qty', width: 15, align: 'right', format: 'integer', total: true },
      { field: 'price', label: 'Price', width: 25, align: 'right', format: 'currency', total: true },
    ] },
  ],
});

// 1. Editable print preview (modal)
PrintStudio.open({ template, data, onSave: (t) => api.saveTemplate(t) });

// 2. Or print directly, with no editor
PrintStudio.print(template, data);
```

## Demo

```bash
npm install
npm run demo      # http://localhost:5179/demo/
```

The demo shows a "settings" screen where the default header is designed, a report that reuses it, a label sheet, the permission options, themes, the embedded mode, the Portuguese UI and the HTML output.

## Page elements

| Element | Notes |
|---|---|
| Text | Plain or **mixed formatting** (bold, italic, underline, colour on selected words). Long texts continue on the next page (`keepTogether: true` to avoid it). |
| Image | URL, uploaded file or `{{variable}}`. |
| Table | From an array in `data`: formats, totals, stripes, repeated header, split rows. |
| Shape | Rectangle, rounded rectangle or ellipse, with fill and border: boxes, form fields, highlights. |
| Barcode | Code 128, EAN-13, EAN-8 and UPC-A (check digits calculated), from a value or a variable. |
| QR code | Any text or URL, error-correction levels L/M/Q/H. |
| Divider, spacer, page break | |
| Watermark | Rotated text in front of or behind the content ("DRAFT", "COPY"…). |
| Background image | A letterhead or a scanned pre-printed form; can be an editor-only guide that is not printed. |

Elements can be placed in the flow (header/footer columns and the content) or **anywhere on the page** at an x/y position in mm (`floating`), on every page or only on the first/last.

**Label sheets:** `labels` prints one label per record of an array (addresses, price tags, badges), in a grid of columns × rows with gaps, presets for common A4/Letter sheets, and an option to skip labels already used.

Barcodes and QR codes can be hidden from the editor with `disable: ['barcode', 'qrcode']`.

## Editing features

- **Write on the page**: double-click a text (or select it and press <kbd>Enter</kbd>). A floating toolbar changes size, bold/italic/underline, colour, alignment and inserts variables at the cursor; with words selected, it formats only those words. Pasting always inserts plain text. <kbd>Esc</kbd> finishes.
- **Free positioning**: drag free elements anywhere, resize them with the handles (<kbd>Shift</kbd> keeps the proportions), nudge them with the arrow keys.
- **Rulers and guides**: drag from a ruler to create a guide; elements **snap** to guides, margins, the page centre and other elements (hold <kbd>Alt</kbd> to ignore).
- **Multi-selection**: <kbd>Shift</kbd>+click or drag a box on an empty area; align (left, centre, right, top, middle, bottom), distribute with equal spacing, move or delete them together.
- **Drag and drop**: move blocks inside the content or between header/footer columns, reorder columns and table columns, drag new elements from the palette to an exact spot.
- **Resize with the mouse**: drag the bottom edge of the header (top edge of the footer) and the borders between columns.
- **Fine positioning**: space above/below, fixed row heights, vertical alignment per column, and nudging with the arrow keys (0.5 mm, <kbd>Shift</kbd> = 2 mm), which moves an element without pushing the others.
- Paper size and orientation, margins, default font, table styles (borders, stripes, header colours, padding, totals, per-column font size, format and visibility), undo/redo, zoom.

## API

### `PrintStudio.open(options) → Editor`

| Option | Description |
|---|---|
| `template` | Template JSON (defaults to `defaultTemplate()`). |
| `data` | Object used by `{{variables}}` and table `source`s. |
| `title`, `fileName` | Window title and base name of exported files. |
| `container` | Render the editor **inside this element** instead of a modal. |
| `tabs` | Restrict the left-panel tabs: `['page', 'header', 'footer', 'body', 'floating', 'labels']`. |
| `rulers`, `snap` | Initial state of the rulers and of snapping (both `true`). |
| `disable` | Permission ids to turn off (see below). |
| `readOnly` | Preview and export only. |
| `theme`, `className` | Look and feel (see [Theming](#theming)). |
| `lang`, `labels` | UI language and string overrides (see [Languages](#languages)). |
| `locale`, `currency` | `Intl` locale and currency for numbers/dates (default `en-US` / `USD`). |
| `onSave(template)` | Shows the **Save template** button. |
| `onChange(template)`, `onClose(template)` | Change and close callbacks. |

The returned editor has `getTemplate()`, `setTemplate()`, `setData()`, `setTheme()`, `toHTML()`, `print()`, `toPDF()`, `toImages()`, `toXLSX()`, `toDOCX()`, `close()` and `destroy()`.

### Rendering without the editor

```js
// HTML string, ready to show on screen or hand to another component
const html = PrintStudio.toHTML(template, data);                         // <style> + pages
const page = PrintStudio.toHTML(template, data, { standalone: true });   // full document with @page
const { html: h, pages } = PrintStudio.toHTML(template, data, { meta: true });

// Read-only viewer that fits the element's width
const v = PrintStudio.viewer(document.querySelector('#preview'), template, data);
v.update(newTemplate, newData);

// Print, PDF and images (one per page)
await PrintStudio.print(template, data);
const pdf = await PrintStudio.toPDF(template, data);                     // vector: selectable text, sharp lines
const scan = await PrintStudio.toPDF(template, data, { mode: 'raster', dpi: 200 }); // one image per page
const pngs = await PrintStudio.toImages(template, data, { dpi: 300 });

// Office files (Blob)
const xlsx = await PrintStudio.toXLSX(template, data, { locale: 'pt-BR', currency: 'BRL' });
const docx = await PrintStudio.toDOCX(template, data);
PrintStudio.download(xlsx, 'report.xlsx');

// Codes on their own
const svg = PrintStudio.qrcode('https://example.com', { ecc: 'Q' });
const { svg: bars, text } = PrintStudio.barcode('789123456789', 'ean13');   // text = '7891234567895'

// Combine a saved default header with a report body and the user's saved adjustments
const t = PrintStudio.compose(defaultHeader, { body: reportBody }, userAdjustments);
```

### Permissions

`disable` takes permission ids. Disabling a prefix disables everything under it, so `'text'` turns off every text setting and `'table.columns'` every table-column setting.

| Id | What it controls |
|---|---|
| `page` (`.size`, `.orientation`, `.margins`, `.font`) | Paper settings tab |
| `header`, `footer` (`.enabled`, `.size`, `.border`, `header.firstPage`) | Editing of those sections |
| `body` | Editing of the content |
| `variables` | Inserting `{{variables}}` |
| `structure` | Adding, removing, duplicating and reordering |
| `dragdrop`, `resize`, `layout`, `position` | Drag and drop, mouse resizing, column widths/alignment, spacing and nudging |
| `text` (`.content`, `.inline`, `.fontSize`, `.style`, `.align`, `.fontFamily`, `.color`, `.autoShrink`) | Text settings |
| `text.rich` | Mixed formatting inside a text |
| `image` (`.source`, `.size`, `.align`), `line`, `spacer`, `shape`, `barcode`, `qrcode` | Other elements |
| `floating`, `labels` | Free elements and label sheets (tabs included) |
| `watermark`, `background` | Page decorations |
| `rulers`, `snap` | Rulers/guides and snapping |
| `table` (`.source`, `.style`, `.behavior`, `.columns.*`) | Table settings |
| `export` (`.print`, `.pdf`, `.png`, `.xlsx`, `.docx`), `save`, `zoom` | Top-bar buttons |

To protect a single element, add `"locked": true` to it (or to its row, column or section) in the template.

```js
PrintStudio.open({ template, data, disable: ['variables', 'header', 'page.size', 'export.png'] });
```

### Theming

The editor ships with its own styles and needs no stylesheet. Every colour, radius and font comes from a `--ps-*` CSS custom property, and the `<style>` tag is inserted at the **start** of `<head>`, so your own CSS wins at equal specificity.

```js
PrintStudio.setTheme({ primary: '#0f766e', radius: '2px', font: '14px Inter, sans-serif' }); // all editors
PrintStudio.open({ template, data, theme: { primary: '#e11d48' }, className: 'my-editor' }); // one editor
```

```css
.my-editor .ps-top { background: #0f172a; color: #fff; }
```

Theme keys: `primary`, `primaryText`, `primarySoft`, `background`, `panel`, `border`, `inputBorder`, `text`, `muted`, `viewer`, `radius`, `modalRadius`, `font`, `overlay`, `danger`, `selection`.

### Languages

The UI is in English. Translations are dictionaries keyed by the English text:

```js
// <script src="locales/pt-BR.js"> registers itself; with a bundler:
import ptBR from '@andrefmsouza/print-studio/locales/pt-BR';
PrintStudio.addLocale('pt-BR', ptBR);

PrintStudio.setLanguage('pt-BR');                      // default for every editor
PrintStudio.open({ lang: 'pt-BR', locale: 'pt-BR', currency: 'BRL', template, data });
PrintStudio.setLabels({ 'Save template': 'Save layout' }); // override any string
```

## Template format

```jsonc
{
  "page": { "size": "A4", "orientation": "landscape", "margins": { "top": 10, "right": 10, "bottom": 10, "left": 10 } },
  // size: A4 | A3 | A5 | Letter | Legal | custom (+ "width" / "height" in mm)
  "font": { "family": "Arial, Helvetica, sans-serif", "size": 10, "color": "#111111" },
  "header": {
    "enabled": true, "height": 26, "gap": 4, "border": true, "firstPageOnly": false,
    "rows": [{ "columns": [
      { "width": 22, "align": "left", "valign": "middle", "blocks": [{ "type": "image", "src": "{{company.logo}}", "height": 18 }] },
      { "width": 56, "align": "center", "blocks": [{ "type": "text", "value": "{{company.name}}", "fontSize": 13, "bold": true, "autoShrink": true }] },
      { "width": 22, "align": "right", "blocks": [{ "type": "text", "value": "{{page}} / {{pages}}", "fontSize": 7.5 }] }
    ] }]
  },
  "footer": { "...": "same structure as header" },
  "body": [
    { "type": "text", "value": "{{report.title}}", "fontSize": 14, "bold": true, "align": "center", "spaceAfter": 3 },
    { "type": "table", "source": "sales", "fontSize": 8.5, "borders": "h", "zebra": true, "repeatHeader": true, "showTotals": true,
      "columns": [
        { "field": "customer", "label": "Customer", "width": 40 },
        { "field": "amount", "label": "Amount", "width": 15, "align": "right", "format": "currency", "total": true }
      ] },
    { "type": "text", "rich": true, "value": "Total due: <b>{{total}}</b>" },
    { "type": "barcode", "format": "code128", "value": "{{order.id}}", "height": 12 },
    { "type": "pagebreak" }
  ],
  "floating": [
    { "type": "qrcode", "value": "{{order.url}}", "x": 175, "y": 250, "width": 22, "height": 22, "pages": "last" },
    { "type": "shape", "shape": "rounded", "x": 120, "y": 230, "width": 70, "height": 20, "borderStyle": "dashed" }
  ],
  "watermark": { "text": "DRAFT", "opacity": 0.12, "angle": -35 },
  "background": { "src": "/forms/invoice.png", "print": false },
  "guides": { "x": [105], "y": [] },
  "labels": {
    "enabled": false, "source": "customers", "columns": 3, "rows": 7, "width": 63.5, "height": 38.1, "gapX": 2.5, "skip": 0,
    "elements": [{ "type": "text", "value": "{{name}}\n{{address}}", "x": 3, "y": 3, "width": 57, "height": 30 }]
  }
}
```

- **Blocks:** `text`, `image`, `line`, `spacer`, `shape`, `barcode`, `qrcode`, `table` and `pagebreak` (the last two only in `body`). Every block accepts `spaceBefore`, `spaceAfter`, `offsetX`, `offsetY` (mm) and `locked`.
- **Free elements** (`floating`, `labels.elements`) use `x`, `y`, `width`, `height` in mm instead.
- **Rich text** (`rich: true`) is HTML limited to `b, i, u, s, sub, sup, br, span, div` and a few styles; everything else is removed (see [SECURITY.md](SECURITY.md)).
- **Variables:** any path in `data` (`{{company.name}}`), plus `{{page}}`, `{{pages}}`, `{{date}}` and `{{time}}`; in labels, the fields of each record and `{{$index}}`.
- **Column formats:** `number`, `integer`, `currency`, `percent`, `date`.

Full TypeScript definitions are in [`types/index.d.ts`](types/index.d.ts).

## Browser support

Current Chrome, Edge, Firefox and Safari. The editor uses CSS `color-mix()`. Importing the library in Node (SSR) is safe; rendering needs a DOM.

## Known limitations

- The vector PDF uses the 14 standard PDF fonts (Helvetica, Times, Courier and their bold/italic). Other fonts are mapped to the closest one, and characters outside Latin-1 (e.g. CJK, emoji) are not supported there; use `{ mode: 'raster' }` for those documents, or print.
- PNG and raster PDF use html2canvas, which does not support `object-fit`: an image wider than its column may be distorted (not when printing or in the vector PDF).
- Excel export contains the header/footer texts and the tables; images, shapes, codes, free elements and labels are not exported there. Word export does not include free elements, the watermark, the background or labels.
- When printing from the browser, keep the scale at 100% (the default). `@page` already sets the paper size and zero margins.

## Security

Templates and data are treated as untrusted: values are inserted as text, rich text is sanitized against a whitelist, URLs and colours are validated, and third-party scripts are loaded with Subresource Integrity. Details and how to report a problem: [SECURITY.md](SECURITY.md).

## Development

```bash
npm install
npx playwright install chromium   # once
npm run check   # eslint + type definitions + build + tests (npm publish runs the same, minus the browser tests)
npm run build   # dist/print-studio.js, .min.js, .mjs and dist/locales/*.mjs
npm test        # Node tests + browser tests (Playwright); PW_CHANNEL=msedge uses an installed Edge
npm run demo
```

## License

[MIT](LICENSE)
