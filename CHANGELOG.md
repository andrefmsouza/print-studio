# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-04

### Added
- New page elements: shapes (rectangle, rounded, ellipse), barcodes (Code 128, EAN-13, EAN-8, UPC-A) and QR codes, all usable with `{{variables}}`. Both code types can be hidden with `disable: ['barcode', 'qrcode']`.
- Mixed formatting inside a text (`rich: true`): bold, italic, underline and colour on selected words, sanitized against a whitelist.
- Long texts continue on the next page, and a table row taller than a page is split across pages. `keepTogether: true` keeps a text in one piece.
- Free elements (`floating`) placed at x/y in mm, on every page or only the first/last.
- Label sheets (`labels`): one label per record in a grid, presets for common A4/Letter sheets, skip already-used labels.
- Watermark and background image (optionally an editor-only guide for pre-printed forms).
- Editor: rulers, guides dragged from the rulers, snapping to guides/margins/other elements, resize handles, multi-selection (Shift+click or marquee), align and distribute, new "Free" and "Labels" tabs, Export menu.
- Vector PDF (default): selectable text and sharp lines. `{ mode: 'raster' }` keeps the previous image-based PDF.
- Excel (`toXLSX`) and Word (`toDOCX`) export, from the API and the editor.
- `PrintStudio.qrcode()`, `PrintStudio.barcode()`, `PrintStudio.sanitizeHTML()`, `LABEL_PRESETS`, `BARCODE_FORMATS`.
- Automated tests (Node + Playwright), CI workflow, Dependabot and [SECURITY.md](SECURITY.md).

### Security
- jsPDF and html2canvas are loaded with Subresource Integrity, `crossorigin="anonymous"` and `no-referrer`; `config.libs` entries are now `{ url, integrity }`.
- URLs (images, backgrounds) and colours are validated; template paths only read own properties; `compose()`/`normalize()` ignore `__proto__`.
- Uploads in the editor are limited to PNG/JPEG/GIF/WebP/SVG and `config.maxUploadBytes` (2 MB).
- Pasting into the editor inserts plain text only.

### Changed
- The source is now split into ES modules in `src/`; `dist/` files are built with esbuild (UMD, minified UMD and ESM, as before).
- `toPDF()` produces a vector PDF by default.

### Fixed
- Several CSS class clashes and a stray "null" in the top bar.

## [0.2.0] - 2026-12-03

### Added
- Write directly on the page: double-click a text (or select it and press Enter) to edit it in place, with a floating toolbar for size, bold/italic/underline, alignment and variables.
- Permissions: `disable` turns off features or single fields (variables, header, footer, paper settings, drag and drop, exports…); `readOnly` mode; `locked: true` on any element of the template.
- Drag and drop: reorder and move blocks between columns and the content, reorder header columns and table columns, drag new elements from the palette onto the page.
- Vertical positioning: drag the header/footer edge to resize it, drag column borders to resize columns, fixed row heights, space above/below, and pixel-free nudging with the arrow keys (0.5 mm, Shift = 2 mm).
- `PrintStudio.toHTML()` and `PrintStudio.viewer()` to render a document as HTML for on-screen display or for another component.
- Theming through `--ps-*` CSS custom properties, the `theme` and `className` options, `PrintStudio.setTheme()` and an embedded mode (`container`).
- Internationalisation: English UI by default, `addLocale`/`setLanguage`, Brazilian Portuguese locale in `locales/pt-BR.js`.
- UMD, minified UMD and ES module builds, TypeScript definitions.

## [0.1.0] - 2026-12-02

### Added
- First prototype: JSON template, page sizes in mm, header/footer rows and columns, paginated tables with repeated headers and totals, print/PDF/PNG export.
