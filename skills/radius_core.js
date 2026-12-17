/* fauji.ai Radius of action: the tool's results, read and drawn the same way everywhere (the Radius of action skill's
   page skills/range_map.html, the chat page's cards and reports, and the report's charts).
   Follows "Radius of action tool: frontend guide" (17 Dec 2026): one flow for a list of 1 to 6 variants; a variant is
   {label, result}; result fields: status (ok | data_missing | invalid_input | zero_radius), radius_km, radius_nm, profile,
   aircraft, inputs {name: {value, unit, source}}, unverified_inputs, given_but_not_used, steps (text), assumptions,
   missing (data_missing), error (invalid_input). From chat: "tool": {...} today, "tools": [...] later, plus "removed".
   The charts read the weights from the step lines: the number after the last "=" of each leg; the first line gives the
   fuel on board (its first weight) and the fuel available (its last). Weights in W0 (take-off weight = 1) are shown as
   % of take-off weight. Exposed as window.FaujiRadius (and module.exports for tests). */
(function (root) {
  'use strict';
  const KM_PER_NM = 1.852;
  const MAX_VARIANTS = 6, MAX_LOADS = 3;
  const PROFILES = ['HI-HI-HI', 'HI-LO-HI', 'LO-LO-LO'];
  const STATUSES = ['ok', 'data_missing', 'invalid_input', 'zero_radius'];
  // Variant colours: categorical slots 1-6 in fixed order, checked with the data-viz palette checker for both modes
  // (adjacent colour-blind difference >= 10, normal-vision >= 20). The map rings and profile lines also differ by dash.
  const COLORS = { light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'],
                   dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'] };
  const DASH = ['', '9 6', '2 5', '14 5 3 5', '5 5', '12 4 2 4'];
  // Fuel use: the parts of a bar, in flight order. The five flight parts are one hue in steps (dark to light on a light
  // page, light to dark on a dark one, checked as an ordinal ramp); reserve and trapped fuel is grey.
  const PARTS = [{ key: 'climb', name: 'Take-off and climb' }, { key: 'out', name: 'Cruise out' }, { key: 'combat', name: 'Combat' },
                 { key: 'back', name: 'Cruise back' }, { key: 'land', name: 'Landing' }, { key: 'reserve', name: 'Reserve and trapped' }];
  const PART_COLORS = { light: ['#2c1f7a', '#45349e', '#6149c4', '#8068d8', '#a08ee6', '#c2c2c2'],
                        dark: ['#cfc6f6', '#b0a2f0', '#9280e8', '#7660dc', '#5c46c0', '#62615c'] };
  const INK = { light: { ink: '#1f1e1d', ink2: '#5f5e5a', grid: '#e3e1d9', axis: '#c2c2c2', surface: '#ffffff' },
                dark: { ink: '#f5f4ee', ink2: '#b8b5ab', grid: '#3a3936', axis: '#5a5955', surface: '#262624' } };
  const NAMES = {
    fuel_fraction: 'Fuel fraction', takeoff_frac: 'Take-off fraction', climb_frac: 'Climb fraction',
    descent_land_frac: 'Descent and landing fraction', speed: 'Cruise speed', cruise_speed: 'Cruise speed', tsfc: 'TSFC',
    l_over_d: 'L/D', combat_fraction: 'Combat fraction', reserve_trapped_pct: 'Reserve and trapped fuel',
    low_dash_distance: 'Low-level dash distance', low_speed: 'Low-level dash speed', low_l_over_d: 'Low-level dash L/D',
    low_tsfc: 'Low-level TSFC', combat_time: 'Combat time', reserve_loiter: 'Reserve loiter time',
    reserve_loiter_time: 'Reserve loiter time', reserve_extra: 'Reserve extra', reserve_extra_pct: 'Reserve extra',
    takeoff_weight: 'Take-off weight', fuel_weight: 'Fuel weight', combat_fuel_flow: 'Combat fuel flow',
    loiter_fuel_flow: 'Loiter fuel flow'
  };

  // ---------------------------------------------------------------- small helpers
  const txt = v => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const num = v => (typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/,/g, '').trim()));
  const isNum = v => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && isFinite(num(v));
  const list = v => (Array.isArray(v) ? v : []);
  const fmt = (x, d) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: 0 });
  const fmtNm = nm => fmt(Math.round(nm)) + ' nm';
  const fmtKm = km => fmt(Math.round(km)) + ' km';
  function radiusText(r) {                  // "529 nm (980 km)"; km first when the tool showed km
    if (!r || r.radius_km == null) return '';
    return r.shown_in === 'km' ? fmtKm(r.radius_km) + ' (' + fmtNm(r.radius_nm) + ')' : fmtNm(r.radius_nm) + ' (' + fmtKm(r.radius_km) + ')';
  }
  const inputName = k => NAMES[k] || (String(k).charAt(0).toUpperCase() + String(k).slice(1)).replace(/_/g, ' ');
  // "low_speed (low-level dash speed)" -> "low-level dash speed"
  const missingName = s => { const t = txt(s), m = /\(([^)]+)\)\s*$/.exec(t); return m ? m[1] : inputName(t.replace(/\s.*$/, '')).toLowerCase(); };
  function valueText(v, unit) {             // a value and its unit as people write them
    if (v == null || v === '') return '';
    let s = isNum(v) ? fmt(num(v), Math.abs(num(v)) < 10 ? 4 : 2) : txt(v);
    const u = txt(unit);
    if (!u || u === '-') return s;
    return u === '%' ? s + '%' : s + ' ' + u;
  }
  // a value dropped or not used, as sent: a number, a text, or {name, value, unit}
  function givenText(x) {
    if (x == null) return '';
    if (typeof x !== 'object') return isNum(x) ? fmt(num(x), 4) : txt(x);
    const v = valueText(x.value, x.unit), n = txt(x.name);
    return v && n ? inputName(n) + ' ' + v : (v || (n ? inputName(n) : ''));
  }
  const removedLine = removed => { const v = list(removed).map(givenText).filter(Boolean); return v.length ? 'Ignored ' + v.join(', ') + ': not in your question' : ''; };
  // Where a value came from: "question: …" = the user; "… (draft, unverified)" = an unchecked data-file row; else checked
  const sourceKind = s => /^\s*question:/i.test(txt(s)) ? 'user' : (/\(draft,\s*unverified\)\s*$/i.test(txt(s)) ? 'draft' : 'checked');
  const SOURCE_KIND_NAME = { user: 'From your question', draft: 'Data file, not yet checked', checked: 'Checked data or rule' };

  // ---------------------------------------------------------------- a result, checked
  function checkResult(r) {
    r = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
    const out = { status: STATUSES.includes(r.status) ? r.status : 'invalid_input' };
    out.error = txt(r.error) || (STATUSES.includes(r.status) ? '' : (txt(r.status) ? 'the tool answered "' + txt(r.status) + '"' : 'the tool sent no result'));
    out.radius_km = isNum(r.radius_km) ? num(r.radius_km) : (isNum(r.radius_nm) ? num(r.radius_nm) * KM_PER_NM : null);
    out.radius_nm = isNum(r.radius_nm) ? num(r.radius_nm) : (out.radius_km != null ? out.radius_km / KM_PER_NM : null);
    out.shown_in = r.shown_in === 'km' ? 'km' : 'nm';
    out.profile = txt(r.profile);
    out.aircraft = typeof r.aircraft === 'string' ? txt(r.aircraft) : (r.aircraft && typeof r.aircraft === 'object' ? txt(r.aircraft.name || r.aircraft.id) : '');
    out.inputs = [];
    if (r.inputs && typeof r.inputs === 'object' && !Array.isArray(r.inputs)) {
      Object.keys(r.inputs).forEach(k => {
        const v = r.inputs[k];
        if (v && typeof v === 'object') out.inputs.push({ key: k, value: v.value, unit: txt(v.unit), source: txt(v.source) });
        else out.inputs.push({ key: k, value: v, unit: '', source: '' });
      });
    }
    out.unverified = list(r.unverified_inputs).map(txt).filter(Boolean);
    out.unused = list(r.given_but_not_used).filter(x => x != null && x !== '');
    out.steps = list(r.steps).map(s => String(s == null ? '' : s)).filter(s => s.trim());
    out.assumptions = list(r.assumptions).map(txt).filter(Boolean);
    out.missing = list(r.missing).map(txt).filter(Boolean);
    if (out.status === 'ok' && !(out.radius_km > 0)) { out.status = 'invalid_input'; out.error = out.error || 'the result has no radius'; }
    if (out.status === 'zero_radius') { out.radius_km = 0; out.radius_nm = 0; }
    return out;
  }
  // The form's answer {"results": [{label, result}]} -> [{label, result}] (at most 6)
  function fromResponse(data) {
    return list(data && data.results).slice(0, MAX_VARIANTS)
      .map((x, i) => ({ label: txt(x && x.label) || 'Variant ' + (i + 1), result: checkResult(x && x.result), raw: x && x.result }));
  }
  // A chat message's tool results: "tools": [...] (later) or "tool": {...} (today). Each chat variant is labelled by its
  // profile. -> {variants, removed} or null when there is no radius-of-action result.
  function fromChat(item) {
    if (!item || typeof item !== 'object') return null;
    const all = Array.isArray(item.tools) ? item.tools : (item.tool && typeof item.tool === 'object' ? [item.tool] : []);
    const tools = all.filter(t => t && typeof t === 'object' && t.name === 'radius_of_action').slice(0, MAX_VARIANTS);
    if (!tools.length) return null;
    const seen = {};
    const variants = tools.map((t, i) => {
      const result = checkResult(t.result), args = t.arguments && typeof t.arguments === 'object' ? t.arguments : {};
      let label = result.profile || txt(args.profile) || 'Radius of action';
      seen[label] = (seen[label] || 0) + 1;
      if (seen[label] > 1) label += ' (' + seen[label] + ')';
      return { label, result, raw: t.result, method: txt(args.rule_set) };
    });
    const removed = [];
    tools.forEach(t => list(t.removed).forEach(x => removed.push(x)));
    return { variants, removed };
  }

  // ---------------------------------------------------------------- the step lines
  const QTY = /(-?\d[\d,]*(?:\.\d+)?)\s*(kg|lbs?|W0)\b/g;
  function qtys(s) { const out = []; let m; QTY.lastIndex = 0; while ((m = QTY.exec(s))) out.push({ v: num(m[1]), unit: m[2] === 'W0' ? 'W0' : (m[2] === 'kg' ? 'kg' : 'lb') }); return out; }
  // -> {unit, w0, fuelOnBoard, fuelAvailable, legs:[{name, phase, before, after, fuel}], parts:{climb..reserve}, points}
  //    or null when the steps hold no legs to read
  function analyse(res) {
    if (!res || !res.steps || !res.steps.length) return null;
    let unit = null, fuelOnBoard = null, fuelAvailable = null;
    const legs = [];
    res.steps.forEach(line => {
      const s = String(line);
      if (/^\s*fuel available/i.test(s)) {
        const q = qtys(s);
        if (q.length) { fuelOnBoard = q[0].v; fuelAvailable = q[q.length - 1].v; unit = unit || q[q.length - 1].unit; }
        return;
      }
      const m = /^\s*([A-Za-z][A-Za-z \-\/]*?)\s*(\([^)]*\))?\s*:/.exec(s);
      if (!m) return;
      const name = m[1].trim();
      if (/^(check|cross|fuel|result|radius|total|note|weight)\b/i.test(name)) return;
      const q = qtys(s.slice(m[0].length));
      if (!q.length) return;
      unit = unit || q[0].unit;
      legs.push({ name: name + (m[2] ? ' ' + m[2] : ''), low: name.toLowerCase(), first: q[0].v, after: q[q.length - 1].v });
    });
    if (!legs.length || !unit) return null;
    let afterCombat = false, outSeen = false;
    legs.forEach((g, i) => {
      g.before = i ? legs[i - 1].after : g.first;
      g.fuel = g.before - g.after;
      const n = g.low;
      if (/store|weapon|bomb|drop|release/.test(n) && !/combat/.test(n)) g.phase = 'stores';
      else if (/combat|attack/.test(n)) { g.phase = 'combat'; afterCombat = true; }
      else if (/take-?off|warm|taxi/.test(n)) g.phase = 'climb';
      else if (/land/.test(n)) g.phase = 'land';
      else if (/climb/.test(n) && !outSeen && !afterCombat) g.phase = 'climb';
      else { g.phase = afterCombat ? 'back' : 'out'; if (!afterCombat) outSeen = true; }
    });
    const parts = { climb: 0, out: 0, combat: 0, back: 0, land: 0, reserve: 0 };
    legs.forEach(g => { if (g.phase !== 'stores' && isFinite(g.fuel) && g.fuel > 0) parts[g.phase] += g.fuel; });
    const burnt = parts.climb + parts.out + parts.combat + parts.back + parts.land;
    if (fuelAvailable == null) fuelAvailable = burnt;
    if (fuelOnBoard == null || fuelOnBoard < fuelAvailable) fuelOnBoard = Math.max(fuelAvailable, burnt);
    parts.reserve = Math.max(0, fuelOnBoard - Math.max(fuelAvailable, burnt));
    const w0 = legs[0].before;
    const climbLegs = legs.filter(g => g.phase === 'climb');
    const firstTarget = legs.findIndex(g => g.phase === 'combat' || g.phase === 'stores');
    let lastTarget = firstTarget;
    while (lastTarget >= 0 && legs[lastTarget + 1] && (legs[lastTarget + 1].phase === 'combat' || legs[lastTarget + 1].phase === 'stores')) lastTarget++;
    const points = {
      takeoff: w0,
      topOfClimb: climbLegs.length ? climbLegs[climbLegs.length - 1].after : null,
      targetBefore: firstTarget >= 0 ? legs[firstTarget].before : null,
      targetAfter: lastTarget >= 0 ? legs[lastTarget].after : null,
      landing: legs[legs.length - 1].after
    };
    return { unit, w0, fuelOnBoard, fuelAvailable, burnt, legs, parts, points };
  }
  // a weight or an amount of fuel in the variant's unit; W0 -> % of take-off weight
  function weightText(x, unit, w0) {
    if (x == null || !isFinite(x)) return '';
    if (unit === 'W0') return fmt(x * 100, x * 100 < 10 ? 2 : 1) + '% of take-off weight';
    return fmt(Math.round(x)) + ' ' + unit + (w0 && w0 > 0 ? '' : '');
  }
  // The fuel available for the mission, from the first step line (the guide's card line)
  function fuelAvailableText(res) {
    const a = analyse(res);
    if (a && a.fuelAvailable != null) return weightText(a.fuelAvailable, a.unit, a.w0);
    const first = res && res.steps && res.steps[0];
    if (first && /^\s*fuel available/i.test(first)) { const q = qtys(first); if (q.length) return weightText(q[q.length - 1].v, q[q.length - 1].unit); }
    return '';
  }
  // the reason for a zero radius: the last step line
  const zeroReason = res => txt(res && res.steps && res.steps.length ? res.steps[res.steps.length - 1] : '');
  // What a card shows: {kind: ok|missing|invalid|zero, big, small, lines[], badges[]}
  function card(v) {
    const r = v.result;
    if (r.status === 'ok') {
      const badges = [];
      if (r.unverified.length) badges.push({ kind: 'warn', text: r.unverified.length + ' unverified', title: 'Not yet checked: ' + r.unverified.map(k => inputName(k).toLowerCase()).join(', ') });
      if (r.unused.length) badges.push({ kind: 'info', text: r.unused.length + ' not used', title: 'Given but not used: ' + r.unused.map(givenText).join(', ') });
      const fuel = fuelAvailableText(r);
      const big = r.shown_in === 'km' ? fmtKm(r.radius_km) : fmtNm(r.radius_nm), small = r.shown_in === 'km' ? fmtNm(r.radius_nm) : fmtKm(r.radius_km);
      return { kind: 'ok', big, small, lines: fuel ? ['Fuel: ' + fuel] : [], badges };
    }
    if (r.status === 'zero_radius') return { kind: 'zero', big: '0 nm', small: '', lines: [zeroReason(r) || 'No fuel is left for the mission.'], badges: [] };
    if (r.status === 'data_missing') return { kind: 'missing', big: 'Data missing', small: '', lines: r.missing.length ? ['Needs: ' + r.missing.map(missingName).join(', ')] : [], badges: [] };
    return { kind: 'invalid', big: 'Can\u2019t calculate', small: '', lines: r.error ? [r.error.charAt(0).toUpperCase() + r.error.slice(1)] : [], badges: [] };
  }
  // ok and zero radius are drawn in the charts (the guide's status table); the others are left out
  const charted = v => (v.result.status === 'ok' || v.result.status === 'zero_radius') && !!analyse(v.result);
  // A calculation line shown in bold: fuel available, the cross-check and the final radius
  const boldStep = s => /^\s*(fuel available|fuel burnt|check|cross-check)/i.test(s) || /\bat radius\b/i.test(s);

  // ---------------------------------------------------------------- the form's variants
  // profiles x loads, labelled "profile · load name" (guide). loads: [{name, stores:[{store_id, count, released_at_target}]}]
  function variantsOf(profiles, loads, aircraft) {
    const out = [];
    profiles.forEach(p => loads.forEach(l => out.push({
      label: p + ' \u00b7 ' + l.name, aircraft, profile: p,
      configuration: { stores: l.stores.map(s => ({ store_id: s.store_id, count: s.count, released_at_target: !!s.released_at_target })) }
    })));
    return out;
  }

  // ---------------------------------------------------------------- charts (SVG)
  // opts: {doc, mode: light|dark, width, ink?, colors?} -> {svg, width, height, tips: [{el, text}]}
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 'FaujiSans, "DejaVu Sans", -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  function maker(doc, svg) {
    return (tag, attrs, parent, text) => {
      const e = doc.createElementNS(NS, tag);
      for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
      if (text != null) e.textContent = text;
      (parent || svg).appendChild(e);
      return e;
    };
  }
  const textW = (s, size) => String(s).length * size * 0.56;          // a fair guess for the sans fonts used
  function niceStep(max, n) {
    const raw = max / Math.max(1, n), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function chartBase(opts, height) {
    const doc = opts.doc, W = Math.max(280, Math.round(opts.width || 600)), mode = opts.mode === 'dark' ? 'dark' : 'light';
    const ink = Object.assign({}, INK[mode], opts.ink || {});
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + height);
    svg.setAttribute('width', W); svg.setAttribute('height', height);
    svg.setAttribute('font-family', FONT);
    return { doc, W, H: height, mode, ink, svg, add: maker(doc, svg), colors: COLORS[mode], tips: [] };
  }
  function tip(c, node, text) { node.setAttribute('data-tip', text); c.add('title', {}, node, text); c.tips.push({ el: node, text }); }
  function legendRow(c, items, y, kind) {           // items: [{label, color, dash}] in one or more rows
    let x = 0, row = 0;
    const gap = 18, rows = [[]];
    items.forEach(it => {
      const w = (kind === 'line' ? 26 : 14) + 6 + textW(it.label, 11.5);
      if (x + w > c.W && rows[row].length) { row++; rows.push([]); x = 0; }
      rows[row].push(Object.assign({ x, w }, it)); x += w + gap;
    });
    rows.forEach((r, ri) => r.forEach(it => {
      const yy = y + ri * 18;
      if (kind === 'line') c.add('line', { x1: it.x, y1: yy, x2: it.x + 26, y2: yy, stroke: it.color, 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-dasharray': it.dash || null });
      else c.add('rect', { x: it.x, y: yy - 6, width: 12, height: 12, rx: 2.5, fill: it.color });
      c.add('text', { x: it.x + (kind === 'line' ? 32 : 18), y: yy + 4, 'font-size': 11.5, fill: c.ink.ink2 }, null, it.label);
    }));
    return rows.length * 18;
  }

  // Mission profile: height (two levels, not to scale) against distance, base -> target -> base, one line per variant
  function profileSvg(variants, opts) {
    const vs = variants.map((v, i) => ({ v, i: v.slot != null ? v.slot : i, a: analyse(v.result) })).filter(x => (x.v.result.status === 'ok' || x.v.result.status === 'zero_radius') && x.a);
    const legendH = vs.length > 1 ? 18 * Math.ceil(vs.reduce((s, x) => s + 50 + textW(x.v.label, 11.5), 0) / Math.max(280, opts.width || 600)) + 6 : 0;
    const c = chartBase(opts, 196 + legendH);
    const { add, ink } = c;
    if (vs.length > 1) legendRow(c, vs.map(x => ({ label: x.v.label, color: c.colors[x.i % 6], dash: DASH[x.i % 6] })), 9, 'line');
    const L = 46, Rm = 14, top = legendH + 14, yHigh = top + 26, yLow = top + 104, base = yLow;
    const maxD = Math.max(1, ...vs.map(x => 2 * (x.v.result.radius_nm || 0)));
    const xs = d => L + (d / maxD) * (c.W - L - Rm);
    // levels and axis
    add('line', { x1: L, y1: yHigh, x2: c.W - Rm, y2: yHigh, stroke: ink.grid, 'stroke-width': 1 });
    add('line', { x1: L, y1: yLow, x2: c.W - Rm, y2: yLow, stroke: ink.axis, 'stroke-width': 1 });
    add('text', { x: L - 8, y: yHigh + 4, 'font-size': 11.5, fill: ink.ink2, 'text-anchor': 'end' }, null, 'High');
    add('text', { x: L - 8, y: yLow + 4, 'font-size': 11.5, fill: ink.ink2, 'text-anchor': 'end' }, null, 'Low');
    const step = niceStep(maxD, 5);
    for (let d = 0; d <= maxD + 1e-9; d += step) {
      const x = xs(d);
      add('line', { x1: x, y1: yLow, x2: x, y2: yLow + 4, stroke: ink.axis, 'stroke-width': 1 });
      add('text', { x, y: yLow + 17, 'font-size': 11, fill: ink.ink2, 'text-anchor': d === 0 ? 'start' : 'middle' }, null, d === 0 ? 'Base' : fmt(d) + ' nm');
    }
    add('text', { x: c.W - Rm, y: yLow + 34, 'font-size': 11, fill: ink.ink2, 'text-anchor': 'end' }, null,
        'Distance flown, out to the target and back (heights not to scale)');
    const levelY = lv => (/^LO/i.test(lv) ? yLow : yHigh);
    const n = vs.length;
    vs.forEach((x, k) => {
      const r = x.v.result, R = r.radius_nm || 0, a = x.a, color = c.colors[x.i % 6], dash = DASH[x.i % 6];
      const prof = (r.profile || x.v.label || 'HI-HI-HI').toUpperCase().match(/(HI|LO)-(HI|LO)-(HI|LO)/) || ['', 'HI', 'HI', 'HI'];
      const out = prof[1], mid = prof[2], back = prof[3];
      const off = n > 1 ? (k - (n - 1) / 2) * 3.5 : 0;
      const climb = Math.min(R * 0.12, R * 0.45), ease = Math.min(R * 0.06, R * 0.2);
      const dashIn = r.inputs.find(p => p.key === 'low_dash_distance');
      let dash_nm = dashIn && isNum(dashIn.value) ? num(dashIn.value) * (/km/i.test(dashIn.unit) ? 1 / KM_PER_NM : 1) : 50;
      dash_nm = Math.max(0, Math.min(dash_nm, R * 0.6));
      const pts = [[0, base]];
      if (R <= 0) pts.push([0, base]);
      else {
        pts.push([climb, levelY(out)]);
        if (mid !== out) { pts.push([R - dash_nm - ease, levelY(out)]); pts.push([R - dash_nm, levelY(mid)]); }
        pts.push([R, levelY(mid)]);
        if (back !== mid) { pts.push([R + dash_nm, levelY(mid)]); pts.push([R + dash_nm + ease, levelY(back)]); }
        pts.push([2 * R - climb, levelY(back)]);
        pts.push([2 * R, base]);
      }
      const P = pts.map(p => [xs(p[0]), p[1] + (p[1] === base ? 0 : off)]);
      add('path', { d: 'M' + P.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L'), fill: 'none', stroke: color, 'stroke-width': 2,
                    'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': dash || null });
      // the target: combat and stores dropped
      const tx = xs(R), ty = levelY(mid) + off;
      const drawn = vs.slice(0, k).filter(y => (y.v.result.radius_nm || 0) > 0);
      if (R > 0) {                                                   // a zero radius reaches no target
        add('line', { x1: tx, y1: ty - 9, x2: tx, y2: ty + 9, stroke: color, 'stroke-width': 2 });
        if (!drawn.some(y => Math.abs(xs(y.v.result.radius_nm) - tx) <= 24))
          add('text', { x: tx, y: top + 8, 'font-size': 11, 'font-weight': 600, fill: ink.ink, 'text-anchor': 'middle' }, null, 'Target');
      }
      // hover points: the weight there
      const w = v => weightText(v, a.unit, a.w0);
      const label = x.v.label + ': ';
      const marks = [[0, base, 'Take-off: ' + w(a.points.takeoff)]];
      if (R > 0 && a.points.topOfClimb != null) marks.push([climb, levelY(out) + off, 'Top of climb: ' + w(a.points.topOfClimb)]);
      if (R > 0) marks.push([R, ty, 'At the target: ' + (a.points.targetBefore != null ? w(a.points.targetBefore) + ' before combat' : '') +
                                    (a.points.targetAfter != null ? (a.points.targetBefore != null ? ', ' : '') + w(a.points.targetAfter) + ' after combat and stores drop' : '')]);
      marks.push([2 * R, base, 'Landing: ' + w(a.points.landing)]);
      marks.forEach(m => {
        const g = add('g', { class: 'rc-pt', tabindex: opts.interactive ? 0 : null });
        add('circle', { cx: xs(m[0]), cy: m[1], r: 4.5, fill: color, stroke: ink.surface, 'stroke-width': 2 }, g);
        if (opts.interactive) { add('circle', { cx: xs(m[0]), cy: m[1], r: 11, fill: 'transparent' }, g); tip(c, g, label + m[2]); }
      });
    });
    return { svg: c.svg, width: c.W, height: c.H, tips: c.tips };
  }

  // Fuel use: one horizontal bar per variant, the fuel on board split into the parts of the flight
  function fuelSvg(variants, opts) {
    const vs = variants.map((v, i) => ({ v, i: v.slot != null ? v.slot : i, a: analyse(v.result) })).filter(x => (x.v.result.status === 'ok' || x.v.result.status === 'zero_radius') && x.a);
    const units = [...new Set(vs.map(x => x.a.unit))];
    const pct = units.length !== 1 || units[0] === 'W0';                 // W0, or mixed units: % of take-off weight
    const unit = pct ? '%' : units[0];
    const val = (x, a) => pct ? (a.unit === 'W0' ? x * 100 : x / a.w0 * 100) : x;
    const show = (x, a) => pct ? fmt(val(x, a), 1) + '% of take-off weight' : fmt(Math.round(x)) + ' ' + a.unit;
    const legendItems = PARTS.map((p, j) => ({ label: p.name, color: PART_COLORS[opts.mode === 'dark' ? 'dark' : 'light'][j] }));
    let lw = 0, rowsLeg = 1;
    legendItems.forEach(it => { const w = 14 + 6 + textW(it.label, 11.5) + 18; if (lw + w > Math.max(280, opts.width || 600) && lw) { rowsLeg++; lw = 0; } lw += w; });
    const legendH = rowsLeg * 18 + 8, rowH = 46;
    const c = chartBase(opts, legendH + vs.length * rowH + 30);
    const { add, ink } = c, pc = PART_COLORS[c.mode];
    legendRow(c, legendItems, 9, 'box');
    const totals = vs.map(x => val(x.a.fuelOnBoard, x.a));
    const max = Math.max(1e-9, ...totals);
    const endRoom = 92, L = 0, barW = c.W - endRoom;
    const xs = v => L + (v / max) * barW;
    vs.forEach((x, k) => {
      const y = legendH + k * rowH;
      add('rect', { x: 0, y: y + 3, width: 9, height: 9, rx: 4.5, fill: c.colors[x.i % 6] });
      add('text', { x: 14, y: y + 11.5, 'font-size': 12, 'font-weight': 600, fill: ink.ink }, null, x.v.label);
      const by = y + 18, bh = 18;
      let at = 0;
      const segs = PARTS.map((p, j) => ({ p, j, v: val(x.a.parts[p.key] || 0, x.a), raw: x.a.parts[p.key] || 0 })).filter(s => s.v > 0);
      segs.forEach((s, si) => {
        const x0 = xs(at), x1 = xs(at + s.v);
        at += s.v;
        const gap = si < segs.length - 1 ? 2 : 0, w = Math.max(0.5, x1 - x0 - gap);
        let node;
        if (si === segs.length - 1) {                                   // rounded data end, square at the start
          const r = Math.min(4, w / 2, bh / 2);
          node = add('path', { d: `M${x0},${by}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${bh - 2 * r}a${r},${r} 0 0 1 -${r},${r}h-${w - r}z`, fill: pc[s.j] });
        } else node = add('rect', { x: x0, y: by, width: w, height: bh, fill: pc[s.j] });
        const share = x.a.fuelOnBoard > 0 ? Math.round(s.raw / x.a.fuelOnBoard * 100) : 0;
        if (opts.interactive) tip(c, node, x.v.label + ' \u00b7 ' + s.p.name + ': ' + show(s.raw, x.a) + ' (' + share + '% of the fuel on board)');
      });
      add('text', { x: xs(at) + 6, y: by + 13, 'font-size': 11.5, fill: ink.ink }, null, pct ? fmt(val(x.a.fuelOnBoard, x.a), 1) + '%' : fmt(Math.round(x.a.fuelOnBoard)) + ' ' + x.a.unit);
    });
    add('text', { x: 0, y: c.H - 8, 'font-size': 11, fill: ink.ink2 }, null,
        'Full bar: fuel on board' + (pct ? ', as % of take-off weight' : ' (' + unit + ')') + '. Reserve and trapped fuel is not burnt.');
    return { svg: c.svg, width: c.W, height: c.H, tips: c.tips };
  }

  const api = { KM_PER_NM, MAX_VARIANTS, MAX_LOADS, PROFILES, STATUSES, COLORS, DASH, PARTS, PART_COLORS, INK,
                txt, num, isNum, fmt, fmtNm, fmtKm, radiusText, inputName, missingName, valueText, givenText, removedLine,
                sourceKind, SOURCE_KIND_NAME, checkResult, fromResponse, fromChat, qtys, analyse, weightText, fuelAvailableText,
                zeroReason, card, charted, boldStep, variantsOf, profileSvg, fuelSvg };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FaujiRadius = api;
})(typeof window !== 'undefined' ? window : globalThis);
