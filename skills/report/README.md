# skills/report/

Reports in the JF-17 layout, made in the browser. When an answer holds a ```` ```fauji-report ```` block (one JSON
object in the fauji-report format, version 1), `chatbot_new.html` shows it as a card with **Preview**, **Save as PDF**
and **Save as Word**. Nothing is sent anywhere: the PDF is printed by the browser and the Word file is built in the page.

| File | What it is |
|---|---|
| `report.js` | Reads a report (`FaujiReport.parse`) and draws its A4 pages: cover, sections, tables and range maps (`FaujiReport.render`). Loaded with the chat page. |
| `report.css` | The JF-17 look for the pages, with the page header and "Page N" footer (CSS page-margin boxes, Chrome and Edge 131+). Loaded only inside the report's iframe. |
| `report_word.js` | Save as Word: builds the .docx with `vendor/docx-9.16.2.min.js`. Both load only when Save as Word is first used. |
| `fonts/FaujiSans-*.woff2` | DejaVu Sans 2.37, renamed and cut down to the characters below, so a report prints the same on every computer. Licence: `fonts/LICENSE.txt` (Bitstream Vera licence; DejaVu changes are public domain). |
| `demo_report.json` | The JF-17 sample report in the fauji-report format. Demo mode (`?mock=1`) answers a request for a report with it. |

Characters in the fonts: Basic Latin, Latin-1, Latin Extended-A, Greek, general punctuation, super- and subscripts,
currency signs (₹), letter-like symbols, number forms, arrows, maths operators, technical symbols, geometric shapes,
miscellaneous symbols and dingbats (✓ ✔ ✗). Anything else, Hindi included, is printed with the computer's own fonts.

The format itself is described in the note "fauji.ai report format (PDF and Word)": `v`, `title` and `sections` are
needed; `label`, `subtitle`, `date`, `classification`, `source_note`, `header_left`, `header_right`, `key_numbers`,
`intro` and `disclaimer` fill the cover and page header; blocks are `paragraph`, `heading`, `numbered`, `bullets`,
`table` and `range_map` (the same base, rings and places as a ```` ```fauji-map ```` block).

Code blocks can carry a file name after the language (```` ```python fuel_calc.py ````): the chat page then shows the
name, and Download, the viewer and the Files page save the code under it.
