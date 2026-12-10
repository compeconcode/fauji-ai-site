# vendor/

Third-party libraries used by `chatbot_new.html`. They are kept here instead of being loaded from a CDN,
so the page does not depend on outside sites. Files are unmodified builds from npm, except that the
`sourceMappingURL` comment line was removed from three of them (the `.map` files are not included), and docx's
browser build was minified with esbuild 0.25.10 (`esbuild dist/index.iife.js --minify`).

| File | Library | Version | License | Loaded |
|---|---|---|---|---|
| `marked-4.3.0.min.js` | marked (Markdown to HTML) | 4.3.0 | MIT | always (same version chatbot.html uses) |
| `purify-3.5.1.min.js` | DOMPurify (cleans HTML before it is shown) | 3.5.1 | MPL-2.0 or Apache-2.0 | always |
| `highlight-11.12.0.min.js` | highlight.js (code colours) | 11.12.0 | BSD-3-Clause | when a code block or code file is shown |
| `mammoth-1.13.0.browser.min.js` | mammoth (Word .docx to HTML) | 1.13.0 | BSD-2-Clause | when a .docx file is opened |
| `papaparse-5.7.1.min.js` | Papa Parse (CSV) | 5.7.1 | MIT | when a .csv/.tsv file is opened |
| `read-excel-file-9.3.20.min.js` | read-excel-file (.xlsx) | 9.3.20 | MIT | when an .xlsx file is attached or opened |
| `pdfjs/pdf-6.5.438.min.js`, `pdfjs/pdf.worker-6.5.438.min.js` | PDF.js (renamed from `.mjs` to `.js`) | 6.5.438 | Apache-2.0 | only on phones/tablets, to show PDFs |
| `leaflet-1.9.4/leaflet.js`, `leaflet-1.9.4/leaflet.css` | Leaflet (interactive maps) | 1.9.4 | BSD-2-Clause (`leaflet-1.9.4/LICENSE.txt`) | in the Range map skill |
| `geographiclib-geodesic-2.2.0.min.js` | GeographicLib geodesic (exact distances and rings on the WGS-84 Earth) | 2.2.0 | MIT (`geographiclib-geodesic-2.2.0.LICENSE.txt`) | always (small; map cards in the chat use it) |
| `docx-9.16.2.min.js` | docx (makes Word .docx files in the browser) | 9.16.2 | MIT (`docx-9.16.2.LICENSE.txt`, with the licences of the code it contains) | when Save as Word is used on a report |
