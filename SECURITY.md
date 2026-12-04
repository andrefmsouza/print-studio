# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: **Security → Report a vulnerability** on
[andrefmsouza/print-studio](https://github.com/andrefmsouza/print-studio/security/advisories/new).
Do not open a public issue. You should get an answer within a few days.

Only the latest published version receives fixes.

## How PrintStudio handles untrusted input

Templates and data often come from a database or from end users, so the library treats both as untrusted:

- **No HTML from data.** Values in `{{variables}}` are always inserted as text. Plain-text blocks, table cells
  and column titles never become HTML.
- **Rich text is sanitized.** Text blocks with `rich: true` are parsed in an inert document (nothing runs or
  loads) and rebuilt from a whitelist: `b, i, u, s, sub, sup, br, span, div` with only `color`,
  `background-color`, `font-weight`, `font-style`, `text-decoration` and `font-size`. Attributes, links,
  images, scripts, event handlers and `url()` are dropped. Pasting into the editor inserts plain text only.
- **URLs are checked.** Images and backgrounds accept only `http(s)`, `blob:`, relative URLs and
  `data:image/...`; `javascript:`, `data:text/html`, `file:` and the like are ignored.
- **CSS values are checked.** Colors must be a hex value, `rgb()`/`rgba()` or a named color; anything that could
  break out of the property is refused.
- **No prototype pollution.** `compose()`/`normalize()` skip `__proto__`, and `{{a.b}}` only reads own
  properties.
- **Limits.** Custom page sizes are clamped (10–5000 mm), label grids are clamped, QR codes reject text that
  does not fit, and uploads in the editor accept only PNG/JPEG/GIF/WebP/SVG up to `config.maxUploadBytes`
  (2 MB by default). SVG uploads are only ever shown through `<img>`, where scripts do not run.
- **Exports.** Excel cells are written as inline strings (a value such as `=HYPERLINK(...)` stays text, so no
  formula injection); only the totals row contains `SUM()` formulas built by the library. XML in Excel and
  Word files is escaped and invalid control characters are removed.
- **Third-party code.** jsPDF and html2canvas are loaded only when needed, from cdnjs, with Subresource
  Integrity (`sha512`), `crossorigin="anonymous"` and `referrerpolicy="no-referrer"`. A modified file is
  refused by the browser. To self-host, set `PrintStudio.config.libs.jspdf.url` (and `html2canvas`) to your
  copy of the same version, or load the libraries yourself before calling the export.

## Your responsibilities

- Templates control layout only, but they can still reference any `http(s)` image URL. If templates are
  written by untrusted users and you do not want the browser to fetch external images, filter `src` values
  (or use a Content Security Policy with a restricted `img-src`).
- PrintStudio injects one `<style>` element. With a strict CSP, allow it with `style-src 'self' 'unsafe-inline'`
  or a nonce on your page.
- Validate templates on your server before storing them if users other than administrators can edit them.
