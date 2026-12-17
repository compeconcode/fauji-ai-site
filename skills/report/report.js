/* fauji.ai reports: turns a report in the fauji-report format (version 1) into pages in the JF-17 template.
   The chat page shows a ```fauji-report block as a card; Preview and Save as PDF put the pages in an iframe that loads
   report.css, and the browser prints them ("Save as PDF"). Save as Word (report_word.js) builds a .docx from the same
   report. Range maps are drawn here as SVG on an azimuthal equidistant projection centred on the base (rings come out
   round, as in the JF-17 report); the rings and distances are worked out exactly by range_core.js (WGS-84).
   Exposed as window.FaujiReport. Nothing here runs text from the model: every text is escaped before it is shown. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 'FaujiSans, DejaVu Sans, Arial, sans-serif';
  let D = document;                     // the document being drawn into (an iframe's, when the chat page shows a report)
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // **bold** and *italic* only; everything else is plain text
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<i>$2</i>');
  const el = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const cssString = s => '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ') + '"';
  const fail = msg => { const e = new Error(msg); e.plain = true; throw e; };
  const txt = v => typeof v === 'string' ? v.trim() : (typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
  const list = v => Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]);
  const FENCE = '```fauji-report';
  const CHECKED = new WeakSet();          // reports that check() has already gone through

  // The same text as runs for Word: [{text, bold, italic}], formatted exactly as inline() formats it
  function runs(s) {
    const out = [];
    let bold = 0, italic = 0;
    inline(s).split(/(<\/?[bi]>)/).forEach(part => {
      if (part === '<b>') bold++; else if (part === '</b>') bold--;
      else if (part === '<i>') italic++; else if (part === '</i>') italic--;
      else if (part) out.push({ text: part.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), bold: bold > 0, italic: italic > 0 });
    });
    return out;
  }
  // A file name from the report's title (no characters that Windows or a phone refuses in a file name)
  function fileName(spec) {
    const t = String((spec && spec.title) || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' - ').replace(/\s+/g, ' ')
      .replace(/^[\s.-]+|[\s.-]+$/g, '').slice(0, 120).replace(/[\s.-]+$/, '');
    return t || 'report';
  }

  // ---------------------------------------------------------------- reading a report
  // The text inside a ```fauji-report block -> {spec} or {error}. Forgives trailing commas, the commonest slip in model JSON.
  function parse(raw) {
    const s = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').trim();
    let data;
    try { data = JSON.parse(s); }
    catch (e) {
      try { data = JSON.parse(s.replace(/,(\s*[}\]])/g, '$1')); }
      catch (e2) { return { error: 'The report is not valid JSON (' + e.message + ')' }; }
    }
    try { return { spec: check(data) }; }
    catch (e) { return { error: e.plain ? e.message : 'The report could not be read' }; }
  }
  // A checked copy of a report. Values of the wrong kind are turned into text where the meaning is clear; empty parts are left out.
  function check(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('The report must be one JSON object');
    const out = { v: 1, title: txt(spec.title) || 'Report' };
    ['label', 'subtitle', 'date', 'classification', 'source_note', 'header_left', 'header_right', 'disclaimer']
      .forEach(k => { const t = txt(spec[k]); if (t) out[k] = t; });
    out.key_numbers = list(spec.key_numbers).filter(k => k && typeof k === 'object' && txt(k.value))
      .slice(0, 4).map(k => ({ value: txt(k.value), caption: txt(k.caption) }));
    if (spec.intro && typeof spec.intro === 'object' && txt(spec.intro.text)) out.intro = { heading: txt(spec.intro.heading), text: txt(spec.intro.text) };
    else if (txt(spec.intro)) out.intro = { heading: '', text: txt(spec.intro) };
    out.sections = list(spec.sections).filter(s => s && typeof s === 'object')
      .map(s => ({ heading: txt(s.heading), new_page: s.new_page === true, blocks: list(s.blocks).map(checkBlock).filter(Boolean) }));
    CHECKED.add(out);
    return out;
  }
  function checkBlock(b) {
    if (!b || typeof b !== 'object') return null;
    const type = txt(b.type).toLowerCase();
    if (type === 'paragraph' || type === 'heading') { const t = txt(b.text); return t ? { type, text: t } : null; }
    if (type === 'numbered' || type === 'bullets') { const items = list(b.items).map(txt).filter(Boolean); return items.length ? { type, items } : null; }
    if (type === 'table') {
      let columns = list(b.columns).map(txt), rows = list(b.rows);
      if (!columns.length && rows[0] && typeof rows[0] === 'object' && !Array.isArray(rows[0])) columns = Object.keys(rows[0]);
      rows = rows.map(r => Array.isArray(r) ? r.map(txt) : (r && typeof r === 'object' ? columns.map(c => txt(r[c])) : [txt(r)]));
      const n = rows.reduce((m, r) => Math.max(m, r.length), columns.length);
      if (!n || !rows.length) return null;
      rows = rows.map(r => r.slice(0, n).concat(Array(Math.max(0, n - r.length)).fill('')));
      if (columns.length) columns = columns.concat(Array(n - columns.length).fill(''));
      const out = { type, columns, rows };
      if (Array.isArray(b.align)) out.align = b.align.map(txt);
      if (txt(b.note)) out.note = txt(b.note);
      return out;
    }
    if (type === 'range_map') {
      const out = { type, table: b.table === true, caption: txt(b.caption), note: txt(b.note), map: null, error: '' };
      try { out.map = window.FaujiRange.normalizeSpec({ base: b.base, rings: b.rings, places: b.places, uncertainty_pct: b.uncertainty_pct }); }
      catch (e) { out.error = e.plain ? e.message : 'its numbers could not be read'; }
      return out;
    }
    if (type === 'radius_chart') {         // added by the chat page to a report after a radius of action result (not by the model)
      const variants = list(b.variants).filter(v => v && typeof v === 'object').slice(0, 6)
        .map((v, i) => ({ label: txt(v.label) || 'Variant ' + (i + 1), slot: Number.isInteger(v.slot) && v.slot >= 0 && v.slot < 6 ? v.slot : i,
                          result: v.result && typeof v.result === 'object' ? v.result : {} }));
      return variants.length ? { type, kind: txt(b.kind) === 'fuel' ? 'fuel' : 'profile', variants, caption: txt(b.caption) } : null;
    }
    const t = txt(b.text);                 // a block type this version does not know: its words are kept as a paragraph
    return t ? { type: 'paragraph', text: t } : null;
  }

  // ---------------------------------------------------------------- page header and footer
  // CSS page-margin boxes with this report's text (Chrome and Edge 131+); none on the cover
  function pageCss(spec) {
    const box = 'font-family: FaujiSans, "DejaVu Sans", "Segoe UI", Arial, sans-serif; font-size: 6.6pt; color: #66727f; vertical-align: bottom; padding-bottom: 3pt; border-bottom: 0.5pt solid #c7d1dd;';
    const left = spec.header_left || spec.title, right = spec.header_right || spec.classification || 'Unclassified';
    return '@page { @top-left { content: ' + cssString(left) + '; ' + box + ' } @top-center { content: ""; ' + box + ' } ' +
           '@top-right { content: ' + cssString(right) + '; text-align: right; ' + box + ' } ' +
           '@bottom-center { content: "Page " counter(page); font-family: FaujiSans, "DejaVu Sans", Arial, sans-serif; font-size: 6.6pt; color: #66727f; } } ' +
           '@page :first { @top-left { content: none; border: 0 } @top-center { content: none; border: 0 } @top-right { content: none; border: 0 } @bottom-center { content: none } }';
  }

  // ---------------------------------------------------------------- cover (page 1)
  function cover(spec) {
    const s = el('section', 'rp-sheet cover');
    if (spec.label) s.appendChild(el('div', 'rp-label', esc(spec.label)));
    s.appendChild(el('h1', 'rp-title', esc(spec.title)));
    if (spec.subtitle) s.appendChild(el('div', 'rp-subtitle', esc(spec.subtitle)));
    const line = dateLine(spec);
    if (line) s.appendChild(el('div', 'rp-dateline', esc(line)));
    if (spec.key_numbers.length) {
      const g = el('div', 'rp-tiles');
      spec.key_numbers.forEach(k => {
        const t = el('div', 'rp-tile');
        t.append(el('div', 'rp-tile-v', esc(k.value)), el('div', 'rp-tile-c', inline(k.caption)));
        g.appendChild(t);
      });
      s.appendChild(g);
    }
    const movable = [];
    if (spec.intro) {
      if (spec.intro.heading) movable.push(s.appendChild(el('h2', 'rp-h2', esc(spec.intro.heading))));
      movable.push(s.appendChild(el('p', 'rp-p', inline(spec.intro.text))));
    }
    if (spec.disclaimer) movable.push(s.appendChild(el('div', 'rp-disclaimer', '<b>Disclaimer.</b> ' + inline(spec.disclaimer))));
    s._movable = movable;
    return s;
  }
  const dateLine = spec => [spec.date, spec.classification, spec.source_note].filter(Boolean).join(' · ');

  // ---------------------------------------------------------------- blocks
  function table(b) {
    const t = el('table', 'rp-table');
    const align = b.align || [];
    const cls = i => align[i] === 'right' ? 'num' : (align[i] === 'center' ? 'mark' : '');
    if (b.columns && b.columns.length) {
      const tr = el('tr');
      b.columns.forEach((c, i) => tr.appendChild(el('th', cls(i), inline(c))));
      const thead = el('thead'); thead.appendChild(tr); t.appendChild(thead);
    }
    const tb = el('tbody');
    b.rows.forEach(r => {
      const row = el('tr');
      r.forEach((c, i) => row.appendChild(el('td', cls(i), inline(c))));
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }

  function block(b, ctx) {
    switch (b.type) {
      case 'heading': return el('h2', 'rp-h2', esc(b.text));
      case 'paragraph': return el('p', 'rp-p', inline(b.text));
      case 'numbered': { const ol = el('ol', 'rp-ol'); b.items.forEach(x => ol.appendChild(el('li', '', inline(x)))); return ol; }
      case 'bullets': { const ul = el('ul', 'rp-ul'); b.items.forEach(x => ul.appendChild(el('li', '', inline(x)))); return ul; }
      case 'table': { const f = D.createDocumentFragment(); f.appendChild(table(b)); if (b.note) f.appendChild(el('div', 'rp-note', inline(b.note))); return f; }
      case 'range_map': return rangeMap(b, ctx);
      case 'radius_chart': return radiusChart(b, ctx);
      default: return D.createDocumentFragment();
    }
  }

  const ringText = r => r.label.indexOf(window.FaujiRange.fmtKm(r.radius_km)) >= 0 ? r.label : r.label + ' · ' + window.FaujiRange.fmtKm(r.radius_km);
  const figureCaption = b => b.caption || ('Range rings around ' + b.map.base.name + ', drawn at their exact distances on the WGS-84 Earth.');
  // each place's distance from the base, and Yes / No (", close" near the edge) for each ring
  function reachTable(M) {
    const R = window.FaujiRange, u = M.uncertainty_pct;
    const per = M.rings.map(r => R.reach(M.base, r.radius_km, M.places, u));
    return {
      columns: ['Place', 'Distance from ' + M.base.name].concat(M.rings.map(ringText)),
      rows: M.places.map((p, i) => [p.name, R.fmtKm(per[0][i].distance_km)]
        .concat(per.map(items => (items[i].inside ? 'Yes' : 'No') + (items[i].near_edge ? ', close' : '')))),
      align: ['left', 'right'].concat(M.rings.map(() => 'center'))
    };
  }
  const reachNote = M => 'Distances worked out by the website from the coordinates given (straight line on the WGS-84 Earth). ' +
    '“Yes” means the place is within that ring’s range of ' + M.base.name +
    (M.uncertainty_pct ? '; “close” means the distance is within ±' + window.FaujiRange.fmtNum(M.uncertainty_pct) + '% of that range, so it could go either way.' : '.');

  // A range map: the figure, then (with "table": true) each place's distance from the base and whether it is inside each ring
  function rangeMap(b, ctx) {
    const f = D.createDocumentFragment();
    if (b.error) { f.appendChild(el('div', 'rp-error', 'Map not drawn: ' + esc(b.error) + '.')); return f; }
    const M = b.map;
    ctx.figures += 1;
    const fig = el('figure', 'rp-figure');
    fig.appendChild(rangeFigure(M, ctx).svg);
    fig.appendChild(el('figcaption', '', 'Figure ' + ctx.figures + '. ' + (b.caption ? inline(b.caption) : esc(figureCaption(b)))));
    f.appendChild(fig);
    if (b.table && M.places.length) {
      f.appendChild(table(reachTable(M))).classList.add('rp-reach');
      f.appendChild(el('div', 'rp-note', esc(reachNote(M)) + (b.note ? ' ' + inline(b.note) : '')));
    }
    return f;
  }

  // ---------------------------------------------------------------- radius of action charts (skills/radius_core.js)
  const chartCaption = b => b.caption || (b.kind === 'fuel' ? 'Fuel use: where the fuel goes, for each variant.' : 'Mission profile: where the aircraft flies (heights not to scale).');
  // {svg, width, height} of a radius_chart block in the given document, or null when no variant can be drawn
  function chartFigureSvg(b, doc) {
    const RA = window.FaujiRadius;
    if (!RA) return null;
    const vs = b.variants.map(v => ({ label: v.label, slot: v.slot, result: RA.checkResult(v.result) }));
    if (!vs.some(RA.charted)) return null;
    return (b.kind === 'fuel' ? RA.fuelSvg : RA.profileSvg)(vs, { doc: doc || D, mode: 'light', width: 640, interactive: false });
  }
  function radiusChart(b, ctx) {
    const f = D.createDocumentFragment();
    const got = chartFigureSvg(b, D);
    if (!got) return f;
    ctx.figures += 1;
    const fig = el('figure', 'rp-figure rp-chart');
    fig.appendChild(got.svg);
    fig.appendChild(el('figcaption', '', 'Figure ' + ctx.figures + '. ' + esc(chartCaption(b))));
    f.appendChild(fig);
    return f;
  }

  // ---------------------------------------------------------------- range-ring figure
  const R_EARTH = 6371.0088, rad = Math.PI / 180;
  function aeqd(lat0, lon0) {           // azimuthal equidistant, centred on the base: distances from the base are true
    const p0 = lat0 * rad, s0 = Math.sin(p0), c0 = Math.cos(p0);
    return (lat, lon) => {
      const p = lat * rad, dl = (lon - lon0) * rad, sp = Math.sin(p), cp = Math.cos(p), cd = Math.cos(dl);
      const cosc = Math.max(-1, Math.min(1, s0 * sp + c0 * cp * cd)), c = Math.acos(cosc);
      const k = c < 1e-12 ? 1 : c / Math.sin(c);
      return [R_EARTH * k * cp * Math.sin(dl), R_EARTH * k * (c0 * sp - s0 * cp * cd)];
    };
  }
  const RING_STYLES = [
    { stroke: '#b3202d', dash: '', fill: 'rgba(179,32,45,0.07)', w: 1.6 },
    { stroke: '#b3202d', dash: '6 3', fill: 'none', w: 1.3 },
    { stroke: '#1d6b52', dash: '2 2.5', fill: 'none', w: 1.3 },
    { stroke: '#4a3d9e', dash: '8 3 2 3', fill: 'none', w: 1.3 },
    { stroke: '#7a5a12', dash: '3 3', fill: 'none', w: 1.3 }];
  // a ring of a radius-of-action variant wears that variant's colour and dash (as on the skill's map and in the charts)
  const ringStyle = (r, i) => (r.slot != null && window.FaujiRadius)
    ? { stroke: window.FaujiRadius.COLORS.light[r.slot], dash: window.FaujiRadius.DASH[r.slot] || '', fill: 'none', w: 1.6 }
    : RING_STYLES[i % RING_STYLES.length];
  const NICE_KM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500];

  function rangeFigure(M, ctx) {
    const R = window.FaujiRange, W = 640, base = M.base, u = M.uncertainty_pct;
    const proj = aeqd(base.lat, base.lon);
    // the frame holds every ring, the base and every place, with room around them
    const ringKm = M.rings.map(r => R.ringPoints(base.lat, base.lon, r.radius_km).map(p => proj(p[0], p[1])));
    const placeKm = M.places.map(p => proj(p.lat, p.lon));
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    ringKm.concat([placeKm]).forEach(pts => pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }));
    const pad = Math.max(x1 - x0, y1 - y0, 40) * 0.07;
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const H = Math.round(Math.max(380, Math.min(560, W * (y1 - y0) / (x1 - x0))));
    const scale = Math.min(W / (x1 - x0), H / (y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const toS = p => [W / 2 + (p[0] - mx) * scale, H / 2 - (p[1] - my) * scale];
    const xy = (lat, lon) => toS(proj(lat, lon));

    const svg = D.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const add = (tag, attrs, parent) => { const e = D.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || svg).appendChild(e); return e; };
    add('rect', { x: 0, y: 0, width: W, height: H, fill: '#dde8f1' });
    const pathOf = (pts, close) => 'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L') + (close ? 'Z' : '');

    // countries (India's official view) that reach into the frame; India drawn last so its border sits on top
    const parts = [];
    ((ctx.borders && ctx.borders.features) || []).forEach(f => {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      polys.forEach(poly => {
        const rings = poly.map(r => r.map(c => xy(c[1], c[0])));
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
        rings[0].forEach(p => { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); });
        if (b < 0 || a > W || d < 0 || c > H) return;
        parts.push({ iso: f.properties.iso, d: rings.map(r => pathOf(r, true)).join('') });
      });
    });
    parts.sort((p, q) => (p.iso === 'IND') - (q.iso === 'IND'));
    parts.forEach(p => add('path', { d: p.d, 'fill-rule': 'evenodd', fill: p.iso === 'IND' ? '#f6f1e6' : '#eceff2',
                                      stroke: p.iso === 'IND' ? '#4a5866' : '#a7b1bb', 'stroke-width': p.iso === 'IND' ? 0.8 : 0.5 }));

    // latitude and longitude lines, spaced to suit the size of the frame
    const reachKm = Math.hypot(mx, my) + Math.hypot(W, H) / 2 / scale;
    const step = reachKm > 1500 ? 5 : reachKm > 600 ? 2 : reachKm > 250 ? 1 : 0.5;
    const dLat = reachKm / 111 + step, latA = Math.max(-85, Math.floor((base.lat - dLat) / step) * step), latB = Math.min(85, Math.ceil((base.lat + dLat) / step) * step);
    const dLon = Math.min(180, dLat / Math.max(0.15, Math.cos(Math.min(85, Math.max(Math.abs(latA), Math.abs(latB))) * rad)));
    const lonA = Math.floor((base.lon - dLon) / step) * step, lonB = Math.ceil((base.lon + dLon) / step) * step, fine = step / 4;
    const g = add('g', { fill: 'none', stroke: '#b9c6d3', 'stroke-width': 0.4 });
    for (let lat = latA; lat <= latB + 1e-9; lat += step) { const pts = []; for (let lon = lonA; lon <= lonB + 1e-9; lon += fine) pts.push(xy(lat, lon)); add('path', { d: pathOf(pts) }, g); }
    for (let lon = lonA; lon <= lonB + 1e-9; lon += step) { const pts = []; for (let lat = latA; lat <= latB + 1e-9; lat += fine) pts.push(xy(lat, lon)); add('path', { d: pathOf(pts) }, g); }

    // rings: every point exactly radius_km from the base on WGS-84
    const ringS = ringKm.map(pts => pts.map(toS));
    ringS.forEach((pts, i) => { const st = ringStyle(M.rings[i], i);
      add('path', { d: pathOf(pts, true), fill: st.fill, stroke: st.stroke, 'stroke-width': st.w, 'stroke-dasharray': st.dash }); });

    // legend, scale bar and borders note go in the corners where they cover the least
    const legend = M.rings.map(r => ringText(r) + (u ? ' ±' + R.fmtNum(u) + '%' : ''));
    const lw = Math.min(W - 20, Math.max(...legend.map(s => s.length)) * 4.3 + 42), lh = 12 + legend.length * 13;
    const baseS = toS([0, 0]), placeS = placeKm.map(toS);
    const inBox = (p, bx, m) => p[0] >= bx[0] - m && p[0] <= bx[0] + bx[2] + m && p[1] >= bx[1] - m && p[1] <= bx[1] + bx[3] + m;
    const clutter = bx => ringS.reduce((n, pts) => n + pts.filter(p => inBox(p, bx, 0)).length, 0)
                          + 40 * placeS.filter(p => inBox(p, bx, 8)).length + 400 * (inBox(baseS, bx, 8) ? 1 : 0);
    const corners = { tr: [W - lw - 8, 8, lw, lh], tl: [8, 8, lw, lh], br: [W - lw - 8, H - lh - 8, lw, lh], bl: [8, H - lh - 8, lw, lh] };
    let lc = 'tr';
    ['tl', 'br', 'bl'].forEach(k => { if (clutter(corners[k]) < clutter(corners[lc])) lc = k; });
    const kmWide = W / scale, bar = NICE_KM.reduce((best, k) => Math.abs(k - kmWide / 5) < Math.abs(best - kmWide / 5) ? k : best, NICE_KM[0]);
    const bw = bar * scale, sText = R.fmtNum(bar) + ' km (true along any line from the base)', sw = bw + 14 + sText.length * 4.3;
    const sBox = side => [side === 'l' ? 8 : W - sw - 8, H - 25, sw, 17];
    const sSide = lc === 'bl' ? 'r' : lc === 'br' ? 'l' : (clutter(sBox('r')) < clutter(sBox('l')) ? 'r' : 'l');
    const note = ctx.mapNote === undefined ? 'Borders: Natural Earth, India’s official view' : ctx.mapNote;
    const nw = note ? note.length * 4.1 + 8 : 0, nBox = [lc === 'tl' ? W - nw - 8 : 8, 8, nw, 13];

    // labels that do not overlap each other or the corners
    const placed = [corners[lc], sBox(sSide)];
    if (note) placed.push(nBox);
    const label = (x, y, s, bold) => {
      const w = s.length * 4.55 + 6, h = 11;
      const tries = [[7, 3.5], [-7 - w, 3.5], [-w / 2, -8], [-w / 2, 13]];
      let best = tries[0];
      for (const t of tries) {
        const bx = [x + t[0] - 2, y + t[1] - 9, w, h];
        if (bx[0] < 2 || bx[0] + w > W - 2 || bx[1] < 2 || bx[1] + h > H - 2) continue;
        if (!placed.some(q => bx[0] < q[0] + q[2] && q[0] < bx[0] + bx[2] && bx[1] < q[1] + q[3] && q[1] < bx[1] + bx[3])) { best = t; break; }
      }
      placed.push([x + best[0] - 2, y + best[1] - 9, w, h]);
      add('rect', { x: x + best[0] - 2, y: y + best[1] - 9, width: w, height: h, rx: 1.5, fill: 'rgba(255,255,255,0.86)' });
      add('text', { x: x + best[0] + 1, y: y + best[1], 'font-size': 8, 'font-family': FONT, fill: '#16191d', 'font-weight': bold ? 700 : 400 }).textContent = s;
    };
    add('rect', { x: baseS[0] - 4, y: baseS[1] - 4, width: 8, height: 8, fill: '#16191d', stroke: '#fff', 'stroke-width': 1 });
    placed.push([baseS[0] - 5, baseS[1] - 5, 10, 10]);
    placeS.forEach(([x, y]) => {
      add('path', { d: `M${x.toFixed(1)},${(y - 4.5).toFixed(1)}L${(x + 4.2).toFixed(1)},${(y + 3).toFixed(1)}L${(x - 4.2).toFixed(1)},${(y + 3).toFixed(1)}Z`, fill: '#16191d', stroke: '#fff', 'stroke-width': 0.8 });
      placed.push([x - 5, y - 5, 10, 9]);
    });
    label(baseS[0], baseS[1], base.name, true);
    M.places.forEach((p, i) => label(placeS[i][0], placeS[i][1], p.name + ' · ' + R.fmtKm(R.distance(base.lat, base.lon, p.lat, p.lon).km), false));

    const [lx, ly] = corners[lc];
    add('rect', { x: lx, y: ly, width: lw, height: lh, fill: 'rgba(255,255,255,0.93)', stroke: '#b9c3ce', 'stroke-width': 0.6 });
    legend.forEach((s, i) => {
      const st = ringStyle(M.rings[i], i), y = ly + 15 + i * 13;
      add('line', { x1: lx + 10, y1: y - 3, x2: lx + 32, y2: y - 3, stroke: st.stroke, 'stroke-width': st.w + 0.3, 'stroke-dasharray': st.dash });
      add('text', { x: lx + 38, y, 'font-size': 7.6, 'font-family': FONT, fill: '#16191d' }).textContent = s;
    });
    const [sx] = sBox(sSide);
    add('rect', { x: sx, y: H - 25, width: sw, height: 17, rx: 1.5, fill: 'rgba(255,255,255,0.86)' });
    add('line', { x1: sx + 6, y1: H - 16, x2: sx + 6 + bw, y2: H - 16, stroke: '#16191d', 'stroke-width': 1.4 });
    [0, bw / 2, bw].forEach(dx => add('line', { x1: sx + 6 + dx, y1: H - 19, x2: sx + 6 + dx, y2: H - 13, stroke: '#16191d', 'stroke-width': 1 }));
    add('text', { x: sx + 12 + bw, y: H - 13, 'font-size': 7.4, 'font-family': FONT, fill: '#16191d' }).textContent = sText;
    if (note) {
      add('rect', { x: nBox[0], y: 8, width: nw, height: 13, rx: 1.5, fill: 'rgba(255,255,255,0.86)' });
      add('text', { x: nBox[0] + 4, y: 17.5, 'font-size': 7, 'font-style': 'italic', 'font-family': FONT, fill: '#4d5763' }).textContent = note;
    }
    return { svg, width: W, height: H };
  }
  // The figure on its own (Save as Word turns it into a picture): {svg, width, height}
  function figureSvg(map, ctx, doc) {
    const prev = D; D = doc || document;
    try { return rangeFigure(map, ctx || {}); } finally { D = prev; }
  }

  // ---------------------------------------------------------------- the whole report
  // spec: the JSON object from a ```fauji-report block, or what parse() or check() gave back; root: an element in the
  // document that shows the report (it must load report.css); ctx.borders: country GeoJSON
  function render(spec, root, ctx) {
    if (!CHECKED.has(spec)) spec = check(spec);
    const prev = D; D = root.ownerDocument;
    try {
      ctx = Object.assign({}, ctx, { figures: 0 });
      let st = D.getElementById('rp-page-css');
      if (!st) { st = D.createElement('style'); st.id = 'rp-page-css'; D.head.appendChild(st); }
      st.textContent = pageCss(spec);
      root.textContent = '';
      const front = root.appendChild(cover(spec));
      let sheet = null, first = null;
      spec.sections.forEach(sec => {                       // the first section starts page 2; later ones go on unless "new_page"
        if (!sheet || sec.new_page) { sheet = root.appendChild(el('section', 'rp-sheet')); first = first || sheet; }
        if (sec.heading) sheet.appendChild(el('h1', 'rp-h1', esc(sec.heading)));
        sec.blocks.forEach(b => sheet.appendChild(block(b, ctx)));
      });
      // a cover too long for one page: its intro and disclaimer move to the top of page 2 (measured against an A4 page
      // drawn the same way, so the preview's zoom does not matter)
      const probe = root.appendChild(el('div'));
      probe.style.cssText = 'height: 297mm; width: 1px; position: absolute; visibility: hidden;';
      const pageHeight = probe.offsetHeight;
      probe.remove();
      if (front.offsetHeight > pageHeight + 1 && front._movable.length) {
        if (!first) first = root.appendChild(el('section', 'rp-sheet'));
        front._movable.slice().reverse().forEach(n => first.insertBefore(n, first.firstChild));
      }
      return spec;
    } finally { D = prev; }
  }

  window.FaujiReport = { FENCE, parse, check, isChecked: spec => CHECKED.has(spec), render, pageCss, inline, runs, fileName, dateLine,
                         ringText, reachTable, reachNote, figureCaption, figureSvg, chartFigureSvg, chartCaption };
})();
