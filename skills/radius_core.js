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
  const PARTS = [{ key: 'climb', name: 'Take-off and climb' }, { key: 'out', name: 'Out to the target' }, { key: 'combat', name: 'Combat' },
                 { key: 'back', name: 'Back to base' }, { key: 'land', name: 'Landing' }, { key: 'reserve', name: 'Reserve' }];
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
    loiter_fuel_flow: 'Loiter fuel flow', empty_weight: 'Empty weight', combat_minutes: 'Combat time', reserve_minutes: 'Reserve time',
    reserve_fuel_pct: 'Reserve fuel (%)', reserve_fuel_flow: 'Reserve fuel flow'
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
  const lowerFirst = n => (/^[A-Z][a-z]/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n);
  const midName = k => lowerFirst(inputName(k));        // inside a sentence: "weight of MK-82 x4", not "weight of mk-82 x4"
  const missingName = s => { const t = txt(s), m = /\(([^)]+)\)\s*$/.exec(t); return m ? m[1] : midName(t.replace(/\s.*$/, '')); };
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
  // The card's fuel line: "Fuel for the mission: 2,837 of 3,311 kg" (the rest is the reserve, kept)
  function fuelLine(res) {
    const a = analyse(res);
    if (a && a.fuelAvailable != null && a.fuelOnBoard != null && a.fuelOnBoard > a.fuelAvailable) {
      if (a.unit === 'W0') return 'Fuel for the mission: ' + weightText(a.fuelAvailable, 'W0') + ' (' + fmt(a.fuelOnBoard * 100, 1) + '% on board)';
      return 'Fuel for the mission: ' + fmt(Math.round(a.fuelAvailable)) + ' of ' + fmt(Math.round(a.fuelOnBoard)) + ' ' + a.unit;
    }
    const t = fuelAvailableText(res);
    return t ? 'Fuel for the mission: ' + t : '';
  }
  // A step line for reading: the working, and the tool's notes in [brackets] (chart readings, the divisor) apart
  function stepParts(s) {
    const notes = [];
    const main = txt(String(s).replace(/\s*\[([^\]]*)\]/g, (m, inner) => { const n = txt(inner).replace(/^\/\s*/, '\u00f7 '); if (n) notes.push(n); return ''; }));
    return { main: main.charAt(0).toUpperCase() + main.slice(1), notes };
  }
  // the reason for a zero radius: the last step line
  const zeroReason = res => txt(res && res.steps && res.steps.length ? res.steps[res.steps.length - 1] : '');
  // What a card shows: {kind: ok|missing|invalid|zero, big, small, lines[], badges[]}
  function card(v) {
    const r = v.result;
    if (r.status === 'ok') {
      const badges = [];
      if (r.unverified.length) badges.push({ kind: 'warn', text: r.unverified.length + ' unverified', title: 'Not yet checked: ' + r.unverified.map(midName).join(', ') });
      if (r.unused.length) badges.push({ kind: 'info', text: r.unused.length + ' not used', title: 'Given but not used: ' + r.unused.map(givenText).join(', ') });
      const fuel = fuelLine(r);
      const big = r.shown_in === 'km' ? fmtKm(r.radius_km) : fmtNm(r.radius_nm), small = r.shown_in === 'km' ? fmtNm(r.radius_nm) : fmtKm(r.radius_km);
      return { kind: 'ok', big, small, lines: fuel ? [fuel] : [], badges };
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

  // Mission profile: one row per variant. Left: out from the base to the target; right: back from the target to the
  // base (the base at both outer edges). One distance scale for every row, so the rows compare; heights not to scale.
  const fitText = (t, w, size) => { let s = String(t); if (textW(s, size) <= w) return s; while (s.length > 1 && textW(s + '\u2026', size) > w) s = s.slice(0, -1); return s.trimEnd() + '\u2026'; };
  function profileSvg(variants, opts) {
    const vs = variants.map((v, i) => ({ v, i: v.slot != null ? v.slot : i, a: analyse(v.result) })).filter(x => (x.v.result.status === 'ok' || x.v.result.status === 'zero_radius') && x.a);
    const W = Math.max(280, Math.round(opts.width || 600));
    // wide enough for the longest name beside the rows (at most 30% of the width): names beside; otherwise above the rows
    const need = Math.ceil(Math.max(60, ...vs.map(x => textW(x.v.label, 11.5)))) + 26;
    const side = W >= 520 && need <= W * 0.3;
    const LW = side ? need : 8, G = 24, Rm = 8;
    const PW = (W - LW - G - Rm) / 2, headH = 24, rowH = side ? 58 : 74;
    const cap = 'Dot: the target. Distance from the base, the same scale for every row (heights not to scale).';
    const cap2 = ['Dot: the target. The same distance scale for every row.', 'Distance from the base; heights not to scale.'];
    const oneLine = textW(cap, 11) <= W, axisH = oneLine ? 46 : 60;
    const c = chartBase(opts, headH + Math.max(1, vs.length) * rowH + axisH);
    const { add, ink } = c;
    const xo = LW, xb = LW + PW + G, xm = xo + PW + G / 2;
    const maxR = Math.max(1, ...vs.map(x => x.v.result.radius_nm || 0));
    const outX = d => xo + (d / maxR) * PW, backX = d => xb + PW - (d / maxR) * PW;   // d: distance from the base
    add('text', { x: xo + PW / 2, y: 15, 'font-size': 12, 'font-weight': 600, fill: ink.ink, 'text-anchor': 'middle' }, null, 'Out: base to target');
    add('text', { x: xb + PW / 2, y: 15, 'font-size': 12, 'font-weight': 600, fill: ink.ink, 'text-anchor': 'middle' }, null, 'Back: target to base');
    const yEnd = headH + vs.length * rowH;
    const divider = (y1, y2) => add('line', { x1: xm, y1, x2: xm, y2, stroke: ink.axis, 'stroke-width': 1, 'stroke-dasharray': '3 4' });
    if (side) divider(headH - 2, yEnd);                       // narrow: one piece per row, not through the names above the rows
    vs.forEach((x, row) => {
      const r = x.v.result, R = r.radius_nm || 0, a = x.a, color = c.colors[x.i % 6], dash = DASH[x.i % 6];
      const top = headH + row * rowH + (side ? 0 : 20), yH = top + 12, yL = top + 38;
      const prof = (r.profile || x.v.label || 'HI-HI-HI').toUpperCase().match(/(HI|LO)-(HI|LO)-(HI|LO)/) || ['', 'HI', 'HI', 'HI'];
      const Y = lv => (/^LO/i.test(lv) ? yL : yH), out = prof[1], atT = prof[2], back = prof[3];
      [[xo, xo + PW], [xb, xb + PW]].forEach(([x1, x2]) => [yH, yL].forEach(y => add('line', { x1, y1: y, x2, y2: y, stroke: ink.grid, 'stroke-width': 1 })));
      if (!side) divider(row ? yH - 8 : headH - 2, yL + 8);
      // the row's name: a short line in the variant's colour and dash, the label and the radius
      const rad = R > 0 ? fmtNm(R) : '0 nm', swatch = (x1, y) => add('line', { x1, y1: y, x2: x1 + 16, y2: y, stroke: color, 'stroke-width': 2.5,
                                                                                'stroke-linecap': 'round', 'stroke-dasharray': dash || null });
      if (side) {
        swatch(0, yH - 4);
        add('text', { x: 22, y: yH, 'font-size': 11.5, fill: ink.ink2 }, null, fitText(x.v.label, LW - 26, 11.5));
        add('text', { x: 22, y: yH + 18, 'font-size': 12.5, 'font-weight': 600, fill: ink.ink }, null, rad);
      } else {
        swatch(xo, top - 9);
        add('text', { x: xo + 22, y: top - 5, 'font-size': 11.5, fill: ink.ink2 }, null, fitText(x.v.label + ' \u00b7 ' + rad, W - 26, 11.5));
      }
      const path = pts => add('path', { d: 'M' + pts.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('L'), fill: 'none', stroke: color,
                                        'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': dash || null });
      const w = v => weightText(v, a.unit, a.w0), dropped = a.legs.some(g => g.phase === 'stores'), marks = [];
      if (R > 0) {
        const climb = R * 0.12, ease = R * 0.06;
        const dashIn = r.inputs.find(q => q.key === 'low_dash_distance');
        let dash_nm = dashIn && isNum(dashIn.value) ? num(dashIn.value) * (/km/i.test(dashIn.unit) ? 1 / KM_PER_NM : 1) : 50;
        dash_nm = Math.max(0, Math.min(dash_nm, R * 0.6));
        const o = [[0, yL], [climb, Y(out)]];                        // out: climb, cruise, (down to the low-level dash), the target
        if (atT !== out) o.push([R - dash_nm - ease, Y(out)], [R - dash_nm, Y(atT)]);
        o.push([R, Y(atT)]);
        path(o.map(q => [outX(q[0]), q[1]]));
        const bk = [[R, Y(atT)]];                                    // back: (the low-level dash, climb), cruise, descent to the base
        if (back !== atT) bk.push([R - dash_nm, Y(atT)], [R - dash_nm - ease, Y(back)]);
        bk.push([climb, Y(back)], [0, yL]);
        path(bk.map(q => [backX(q[0]), q[1]]));
        marks.push([outX(0), yL, 'Take-off: ' + w(a.points.takeoff)]);
        if (a.points.topOfClimb != null) marks.push([outX(climb), Y(out), 'Top of climb: ' + w(a.points.topOfClimb)]);
        marks.push([outX(R), Y(atT), 'At the target, ' + fmtNm(R) + ' from the base' + (a.points.targetBefore != null ? ': ' + w(a.points.targetBefore) + ' before combat' : ''), true]);
        marks.push([backX(R), Y(atT), 'Leaving the target' + (a.points.targetAfter != null ? ': ' + w(a.points.targetAfter) + ' after combat' + (dropped ? ' and the stores released' : '') : ''), true]);
        marks.push([backX(0), yL, 'Landing: ' + w(a.points.landing)]);
      } else {
        add('text', { x: xo + 8, y: yH + 16, 'font-size': 11.5, fill: ink.ink2 }, null, fitText('No fuel left to fly out: the radius is 0 nm', W - xo - 16, 11.5));
        marks.push([outX(0), yL, 'Take-off: ' + w(a.points.takeoff)]);
      }
      marks.forEach(m => {                                     // only the target is a dot; the other points answer a hover
        if (!m[3] && !opts.interactive) return;
        const g = add('g', { class: 'rc-pt', tabindex: opts.interactive ? 0 : null });
        if (m[3]) add('circle', { cx: m[0], cy: m[1], r: 5, fill: color, stroke: ink.surface, 'stroke-width': 2 }, g);
        if (opts.interactive) { add('circle', { cx: m[0], cy: m[1], r: 11, fill: 'transparent' }, g); tip(c, g, x.v.label + ': ' + m[2]); }
      });
    });
    // the distance axis under each panel: the base at the outer edge
    const yAx = yEnd + 6, step = niceStep(maxR, PW < 200 ? 2 : 4);
    [[outX, xo, xo + PW, xo + PW, 'start'], [backX, xb, xb + PW, xb, 'end']].forEach(([X, x1, x2, inner, anchor0]) => {
      add('line', { x1, y1: yAx, x2, y2: yAx, stroke: ink.axis, 'stroke-width': 1 });
      for (let d = 0; d <= maxR + 1e-9; d += step) {
        const x = X(d);
        add('line', { x1: x, y1: yAx, x2: x, y2: yAx + 4, stroke: ink.axis, 'stroke-width': 1 });
        if (d > 0 && Math.abs(x - inner) < 26) continue;            // no label crowding the middle
        add('text', { x, y: yAx + 16, 'font-size': 11, fill: ink.ink2, 'text-anchor': d === 0 ? anchor0 : 'middle' }, null, d === 0 ? 'Base' : fmt(d) + ' nm');
      }
    });
    (oneLine ? [cap] : cap2).forEach((t, i) =>
      add('text', { x: W / 2, y: yAx + 34 + i * 14, 'font-size': 11, fill: ink.ink2, 'text-anchor': 'middle' }, null, fitText(t, W - 4, 11)));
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
        const legs = x.a.legs.filter(g => g.phase === s.p.key && g.fuel > 0);
        const parts = legs.length > 1 ? ': ' + legs.map(g => g.name + ' ' + show(g.fuel, x.a)).join(', ') : '';
        if (opts.interactive) tip(c, node, x.v.label + ' \u00b7 ' + s.p.name + ': ' + show(s.raw, x.a) + ' (' + share + '% of the fuel on board)' + parts);
      });
      add('text', { x: xs(at) + 6, y: by + 13, 'font-size': 11.5, fill: ink.ink }, null, pct ? fmt(val(x.a.fuelOnBoard, x.a), 1) + '%' : fmt(Math.round(x.a.fuelOnBoard)) + ' ' + x.a.unit);
    });
    add('text', { x: 0, y: c.H - 8, 'font-size': 11, fill: ink.ink2 }, null,
        'Full bar: fuel on board' + (pct ? ', as % of take-off weight' : ' (' + unit + ')') + '. The reserve is kept, not burnt.');
    return { svg: c.svg, width: c.W, height: c.H, tips: c.tips };
  }

  const api = { KM_PER_NM, MAX_VARIANTS, MAX_LOADS, PROFILES, STATUSES, COLORS, DASH, PARTS, PART_COLORS, INK,
                txt, num, isNum, fmt, fmtNm, fmtKm, radiusText, inputName, midName, missingName, valueText, givenText, removedLine,
                sourceKind, SOURCE_KIND_NAME, checkResult, fromResponse, fromChat, qtys, analyse, weightText, fuelAvailableText,
                zeroReason, card, fuelLine, stepParts, charted, boldStep, variantsOf, profileSvg, fuelSvg };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FaujiRadius = api;
})(typeof window !== 'undefined' ? window : globalThis);
