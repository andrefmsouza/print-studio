# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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
