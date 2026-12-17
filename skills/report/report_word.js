/* fauji.ai reports: Save as Word. Builds a .docx of a report in the JF-17 layout with the docx library
   (vendor/docx-9.16.2.min.js). The chat page loads both files only when Save as Word is first used.
   Range maps go in as pictures (PNG) of the same figure the PDF has, drawn in the browser.
   Exposed as window.FaujiReportWord.build(spec, ctx) -> Promise<Blob>; ctx.borders: country GeoJSON,
   ctx.base: the folder of this file ("skills/report/"), where the fonts for the pictures are. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 'Arial';                                     // a font every computer has, so the document can be edited anywhere
  const C = { navy: '1C2B4A', red: 'B3202D', grey: '66727F', ink: '16191D', soft: 'E9EEF5', head: 'DFE6EF', edge: 'C7D1DD',
              warm: 'FDF4E0', warmEdge: 'DFC68E', white: 'FFFFFF' };
  const mm = v => Math.round(v * 1440 / 25.4);               // millimetres to twips
  const PAGE = { width: 11906, height: 16838 };              // A4 in twips
  const TW = PAGE.width - mm(18) - mm(17);                   // text width, as in the PDF (left 18 mm, right 17 mm)
  const PX = Math.floor(TW / 1440 * 96);                     // the same width in pixels, for pictures

  // ---------------------------------------------------------------- figure pictures
  let fontCss = null;
  function dataUrl(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  }
  function fonts(base) {                                    // the report fonts, inside the picture's SVG (an SVG picture cannot load files)
    if (!fontCss) fontCss = Promise.all([['Regular', 400, 'normal'], ['Bold', 700, 'normal'], ['Oblique', 400, 'italic']].map(([f, w, s]) =>
      fetch(base + 'fonts/FaujiSans-' + f + '.woff2').then(r => { if (!r.ok) throw new Error('font ' + f); return r.blob(); }).then(dataUrl)
        .then(u => `@font-face{font-family:FaujiSans;font-weight:${w};font-style:${s};src:url(${u}) format("woff2")}`)))
      .then(rules => rules.join('')).catch(e => { fontCss = null; throw e; });
    return fontCss;
  }
  async function figurePng(map, ctx) { return svgPng(window.FaujiReport.figureSvg(map, ctx, document), ctx); }
  async function svgPng(fig, ctx) {                         // {svg, width, height} -> a PNG picture, drawn 3 times larger
    const { svg, width, height } = fig;
    svg.setAttribute('xmlns', NS); svg.setAttribute('width', width); svg.setAttribute('height', height);
    let css = '';
    try { css = await fonts(ctx.base || 'skills/report/'); } catch (e) { css = ''; }   // without them the labels use Arial
    if (css) { const st = document.createElementNS(NS, 'style'); st.textContent = css; svg.insertBefore(st, svg.firstChild); }
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = 3, c = document.createElement('canvas');
      c.width = width * k; c.height = height * k;
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('The map picture could not be made')), 'image/png'));
      return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
    } finally { URL.revokeObjectURL(url); }
  }

  // ---------------------------------------------------------------- the document
  async function build(spec, ctx) {
    const d = window.docx, R = window.FaujiReport;
    if (!d || !R) throw new Error('The Word tools did not load');
    if (!R.isChecked(spec)) spec = R.check(spec);          // a report straight from the JSON, not yet through parse() or check()
    ctx = ctx || {};
    const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle, AlignmentType,
            HeadingLevel, ImageRun, Header, Footer, PageNumber, Tab, TabStopType, LineRuleType, LevelFormat, TableLayoutType } = d;
    // line spacing always says "auto" (a multiple of a line): left out, some programs read it as an exact height and
    // then clip big letters and pictures
    const lines = n => ({ line: n, lineRule: LineRuleType.AUTO });

    const run = (text, o) => new TextRun(Object.assign({ text: String(text), font: FONT }, o || {}));
    // **bold** and *italic* inside a text, formatted as in the PDF
    const runs = (text, o) => R.runs(text).map(r => run(r.text, Object.assign({}, o, r.bold ? { bold: true } : {}, r.italic ? { italics: true } : {})));
    const para = (children, o) => new Paragraph(Object.assign({ children }, o || {}));
    const line = { style: BorderStyle.SINGLE, size: 4, color: C.edge };
    const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
    const shade = fill => ({ type: ShadingType.CLEAR, fill, color: 'auto' });
    const ALIGN = { right: AlignmentType.RIGHT, center: AlignmentType.CENTER };

    // column widths from how much text each column holds; they add up to the text width
    function widths(cols, rows, n) {
      const len = s => String(s || '').replace(/\*\*|\*/g, '').length;
      const w = [];
      for (let i = 0; i < n; i++) {
        const cell = rows.reduce((m, r) => Math.max(m, len(r[i])), 0), head = Math.ceil(len(cols[i]) / 2);
        w.push(Math.min(40, Math.max(6, cell, head)));
      }
      const sum = w.reduce((a, b) => a + b, 0), out = w.map(v => Math.floor(TW * v / sum));
      out[n - 1] += TW - out.reduce((a, b) => a + b, 0);
      return out;
    }
    function table(b, small) {
      const n = Math.max(b.columns.length, ...b.rows.map(r => r.length));
      const cw = widths(b.columns, b.rows, n), align = b.align || [];
      const cell = (text, i, head) => new TableCell({
        width: { size: cw[i], type: WidthType.DXA },
        shading: head ? shade(C.head) : undefined,
        margins: { top: 45, bottom: 45, left: 80, right: 80 },
        children: [para(runs(text, { size: small || 15, color: head ? C.navy : C.ink, bold: head ? true : undefined }),
                         { alignment: ALIGN[align[i]] || AlignmentType.LEFT, spacing: Object.assign({ before: 0, after: 0 }, lines(252)) })]
      });
      const rows = [];
      if (b.columns.length) rows.push(new TableRow({ tableHeader: true, cantSplit: true, children: b.columns.map((c, i) => cell(c, i, true)) }));
      b.rows.forEach(r => rows.push(new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false)) })));
      return new Table({ width: { size: TW, type: WidthType.DXA }, columnWidths: cw, layout: TableLayoutType.FIXED, rows,
                         borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line } });
    }
    const note = (text, o) => para(runs(text, { size: 14, color: C.grey, italics: true }), Object.assign({ spacing: { before: 60, after: 160 }, indent: { left: 80 } }, o || {}));

    // ---- cover (page 1, its own section: no page header or footer)
    const cover = [];
    if (spec.label) cover.push(para([run(spec.label.toUpperCase(), { bold: true, color: C.red, size: 17, characterSpacing: 4 })], { spacing: { before: 0, after: 80 } }));
    cover.push(para([run(spec.title)], { heading: HeadingLevel.TITLE }));
    if (spec.subtitle) cover.push(para([run(spec.subtitle, { size: 24, color: C.grey })], { spacing: { before: 0, after: 240 } }));
    const dl = R.dateLine(spec);
    if (dl) cover.push(para([run(dl, { size: 14, color: C.grey })], { spacing: { before: 0, after: 440 } }));
    if (spec.key_numbers.length) {
      const half = Math.floor(TW / 2), cw = [half, TW - half], gap = { style: BorderStyle.SINGLE, size: 24, color: C.white };
      const tile = (k, i) => new TableCell({
        width: { size: cw[i], type: WidthType.DXA },
        shading: k ? shade(C.soft) : undefined,
        margins: { top: 140, bottom: 160, left: 160, right: 160 },
        children: k ? [para([run(k.value, { bold: true, size: 37, color: C.navy })], { spacing: { before: 0, after: 40 } }),
                       para(runs(k.caption, { size: 15, color: C.grey }), { spacing: Object.assign({ before: 0, after: 0 }, lines(264)) })]
                    : [para([])]
      });
      const rows = [];
      for (let i = 0; i < spec.key_numbers.length; i += 2) {
        rows.push(new TableRow({ cantSplit: true, children: [tile(spec.key_numbers[i], 0), tile(spec.key_numbers[i + 1], 1)] }));
      }
      cover.push(new Table({ width: { size: TW, type: WidthType.DXA }, columnWidths: cw, layout: TableLayoutType.FIXED, rows,
                             borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: gap, insideVertical: gap } }));
      cover.push(para([], { spacing: { before: 0, after: 360 } }));
    }
    if (spec.intro) {
      if (spec.intro.heading) cover.push(para([run(spec.intro.heading)], { heading: HeadingLevel.HEADING_2 }));
      cover.push(para(runs(spec.intro.text), { spacing: { before: 0, after: 200 } }));
    }
    if (spec.disclaimer) {
      const box = { style: BorderStyle.SINGLE, size: 4, color: C.warmEdge };
      cover.push(new Table({ width: { size: TW, type: WidthType.DXA }, columnWidths: [TW], layout: TableLayoutType.FIXED,
        borders: { top: box, bottom: box, left: box, right: box, insideHorizontal: none, insideVertical: none },
        rows: [new TableRow({ cantSplit: true, children: [new TableCell({
          width: { size: TW, type: WidthType.DXA }, shading: shade(C.warm), margins: { top: 100, bottom: 100, left: 140, right: 140 },
          children: [para([run('Disclaimer. ', { bold: true, size: 16 })].concat(runs(spec.disclaimer, { size: 16 })), { spacing: Object.assign({ before: 0, after: 0 }, lines(276)) })]
        })] })] }));
    }

    // ---- body (from page 2): sections and their blocks
    const body = [];
    let figures = 0, lists = 0;
    for (let s = 0; s < spec.sections.length; s++) {
      const sec = spec.sections[s], newPage = s > 0 && sec.new_page;
      if (sec.heading) body.push(para([run(sec.heading)], { heading: HeadingLevel.HEADING_1, pageBreakBefore: newPage || undefined }));
      else if (newPage) body.push(para([], { pageBreakBefore: true, spacing: { before: 0, after: 0 } }));
      for (const b of sec.blocks) {
        if (b.type === 'paragraph') body.push(para(runs(b.text), { spacing: { before: 0, after: 120 } }));
        else if (b.type === 'heading') body.push(para([run(b.text)], { heading: HeadingLevel.HEADING_2 }));
        else if (b.type === 'numbered') {
          const instance = ++lists;
          b.items.forEach(x => body.push(para(runs(x), { numbering: { reference: 'fr-numbered', level: 0, instance }, spacing: { before: 0, after: 130 } })));
        } else if (b.type === 'bullets') {
          const instance = ++lists;
          b.items.forEach(x => body.push(para(runs(x), { numbering: { reference: 'fr-bullets', level: 0, instance }, spacing: { before: 0, after: 80 } })));
        } else if (b.type === 'table') {
          body.push(table(b));
          body.push(b.note ? note(b.note) : para([], { spacing: { before: 0, after: 120 } }));
        } else if (b.type === 'range_map') {
          if (b.error) { body.push(para([run('Map not drawn: ' + b.error + '.', { color: C.red, size: 16 })], { spacing: { after: 160 } })); continue; }
          figures += 1;
          const pic = await figurePng(b.map, ctx);
          const h = Math.round(PX * pic.height / pic.width);
          const caption = 'Figure ' + figures + '. ' + R.figureCaption(b);
          body.push(para([new ImageRun({ type: 'png', data: pic.data, transformation: { width: PX, height: h },
                                         altText: { name: 'Figure ' + figures, title: 'Figure ' + figures, description: R.figureCaption(b) } })],
                         { keepNext: true, spacing: { before: 60, after: 60 } }));
          body.push(note(caption, { spacing: { before: 0, after: 160 }, indent: { left: 0 } }));
          if (b.table && b.map.places.length) {
            body.push(table(R.reachTable(b.map)));
            body.push(note(R.reachNote(b.map) + (b.note ? ' ' + b.note : '')));
          }
        } else if (b.type === 'radius_chart') {             // the radius of action charts, as pictures of the PDF's figures
          const fig = R.chartFigureSvg ? R.chartFigureSvg(b, document) : null;
          if (!fig) continue;
          figures += 1;
          const pic = await svgPng(fig, ctx);
          const h = Math.round(PX * pic.height / pic.width), cap = R.chartCaption(b);
          body.push(para([new ImageRun({ type: 'png', data: pic.data, transformation: { width: PX, height: h },
                                         altText: { name: 'Figure ' + figures, title: 'Figure ' + figures, description: cap } })],
                         { keepNext: true, spacing: { before: 60, after: 60 } }));
          body.push(note('Figure ' + figures + '. ' + cap, { spacing: { before: 0, after: 160 }, indent: { left: 0 } }));
        }
      }
    }
    if (!body.length) body.push(para([]));

    // ---- page header (left and right, with a line under it) and "Page N" footer, as in the PDF; the right-hand text
    // sits on a right tab stop at the right margin
    const small = { size: 13, color: C.grey };
    const header = new Header({ children: [para([
      run(spec.header_left || spec.title, small),
      new TextRun({ children: [new Tab()], font: FONT, size: 13 }),
      run(spec.header_right || spec.classification || 'Unclassified', small)
    ], { tabStops: [{ type: TabStopType.RIGHT, position: TW }], border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: C.edge, space: 3 } },
         spacing: { before: 0, after: 0 } })] });
    const footer = new Footer({ children: [para([new TextRun({ children: ['Page ', PageNumber.CURRENT], font: FONT, size: 13, color: C.grey })],
                                                { alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 } })] });
    const page = top => ({ size: PAGE, margin: { top: mm(top), right: mm(17), bottom: mm(16), left: mm(18), header: mm(8), footer: mm(8) } });

    const doc = new Document({
      creator: 'fauji.ai', title: spec.title, description: 'Report made by fauji.ai',
      styles: {
        default: {
          document: { run: { font: FONT, size: 19, color: C.ink }, paragraph: { spacing: Object.assign({ before: 0, after: 120 }, lines(276)) } },
          title: { run: { font: FONT, size: 41, bold: true, color: C.navy }, paragraph: { spacing: { before: 0, after: 140 }, keepNext: true } },
          heading1: { run: { font: FONT, size: 27, bold: true, color: C.navy }, paragraph: { spacing: { before: 120, after: 140 }, keepNext: true } },
          heading2: { run: { font: FONT, size: 21, bold: true, color: C.navy }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } }
        }
      },
      numbering: { config: [
        { reference: 'fr-numbered', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT,
                                               style: { paragraph: { indent: { left: 360, hanging: 360 } } } }] },
        { reference: 'fr-bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
                                              style: { paragraph: { indent: { left: 360, hanging: 250 } } } }] }
      ] },
      sections: [
        { properties: { page: page(38) }, children: cover },
        { properties: { page: page(17) }, headers: { default: header }, footers: { default: footer }, children: body }
      ]
    });
    return Packer.toBlob(doc);
  }

  window.FaujiReportWord = { build };
})();
