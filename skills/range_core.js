/* fauji.ai Range map: exact range rings and distances on the Earth (LLM training guide, section 7.2).

   A ring is every point at the same distance from a base, measured along the Earth's surface on
   the WGS-84 ellipsoid (the Earth model GPS uses). The maths is Karney's geodesic method through
   GeographicLib (vendor/geographiclib-geodesic-2.2.0.min.js), the same method geo_rings.py uses on
   the server, so both give the same numbers. A ring is never drawn as a circle: on a flat map a
   circle is wrong by 100 km or more at 1,500 km.

   Used by the Range map skill (range_form.html, range_map.html) and by the chat page, which turns a
   ```fauji-map block in a message into a map card. The block holds JSON:
     {"v": 1, "title": "...", "base": {"name": "...", "lat": 24.89, "lon": 66.94},
      "rings": [{"label": "...", "radius_km": 596}], "places": [{"name": "...", "lat": .., "lon": ..}],
      "uncertainty_pct": 15}
   Everything here is exposed as window.FaujiRange. */
(function (root) {
  'use strict';
  const geodesicLib = root.geodesic || (typeof require === 'function' ? require('geographiclib-geodesic') : null);
  const G = geodesicLib.Geodesic.WGS84;

  const KM_PER_NM = 1.852;          // exact, by definition of the international nautical mile
  const MAX_RADIUS_KM = 5000;       // this is a regional map
  const MAX_RINGS = 6, MAX_PLACES = 20;   // 6: one ring per variant of the Radius of action tool
  const EDGE_ERROR_M = 5;           // straight edges between ring points stay this close to the true ring
  const ROUTE_STEP_KM = 5;
  const MERC_R = 6378137;           // sphere radius web maps use

  // ---------------------------------------------------------------- checks
  function fail(msg) { const e = new Error(msg); e.plain = true; throw e; }
  function num(v, what) {
    if (typeof v === 'string' && v.trim() !== '') v = Number(v);
    if (typeof v !== 'number' || !isFinite(v)) fail(what + ' must be a number');
    return v;
  }
  const wrap = lon => (lon >= -180 && lon < 180) ? lon : ((((lon + 180) % 360) + 360) % 360) - 180;
  function point(lat, lon, what) {
    lat = num(lat, what + ' latitude'); lon = num(lon, what + ' longitude');
    if (lat < -90 || lat > 90) fail(what + ': latitude ' + lat + ' is outside -90 to 90 (are latitude and longitude swapped?)');
    return [lat, wrap(lon)];
  }
  function radius(r, what) {
    r = num(r, what || 'Range');
    if (r <= 0) fail((what || 'Range') + ' must be more than 0');
    if (r > MAX_RADIUS_KM) fail((what || 'Range') + ' of ' + fmtNum(r) + ' km is more than this map handles (' + fmtNum(MAX_RADIUS_KM) + ' km)');
    return r;
  }
  const text = (v, max, dflt) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); return s || dflt; };

  // ---------------------------------------------------------------- numbers as words
  // Python's round(): halves go to the even number, so the server's sentences and these match exactly
  function roundEven(x) {
    const f = Math.floor(x), d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }
  const fmtNum = x => roundEven(x).toLocaleString('en-US');
  const fmtKm = x => fmtNum(x) + ' km';

  // ---------------------------------------------------------------- geodesics
  function distance(lat1, lon1, lat2, lon2) {
    [lat1, lon1] = point(lat1, lon1, 'First point');
    [lat2, lon2] = point(lat2, lon2, 'Second point');
    const r = G.Inverse(lat1, lon1, lat2, lon2);
    const km = r.s12 / 1000;
    return { km, nm: km / KM_PER_NM, bearing: r.s12 > 0 ? ((r.azi1 % 360) + 360) % 360 : null };
  }
  function destination(lat, lon, bearing, km) {
    [lat, lon] = point(lat, lon, 'Start');
    const r = G.Direct(lat, lon, num(bearing, 'Bearing'), num(km, 'Distance') * 1000);
    return [r.lat2, wrap(r.lon2)];
  }
  const unwrapNear = (lon, ref) => ref + wrap(lon - ref);
  function vertexCount(r) {
    const step = Math.sqrt(8 * r * EDGE_ERROR_M / 1000);       // an edge of length s bows out by about s*s/(8R)
    return Math.max(360, Math.ceil(2 * Math.PI * r / step));
  }
  function mercMid(p, q) {                                        // p, q: [lat, lon]; where a web map draws the middle
    const y = v => MERC_R * Math.log(Math.tan(Math.PI / 4 + v[0] * Math.PI / 360));
    const lat = (2 * Math.atan(Math.exp((y(p) + y(q)) / 2 / MERC_R)) - Math.PI / 2) * 180 / Math.PI;
    return [lat, (p[1] + q[1]) / 2];
  }
  function poleInside(lat, lon, r) {
    if (G.Inverse(lat, lon, 90, lon).s12 / 1000 <= r) return 'North';
    if (G.Inverse(lat, lon, -90, lon).s12 / 1000 <= r) return 'South';
    return null;
  }

  // Ring points [[lat, lon], ...] clockwise from north, longitudes continuous around the base (not closed).
  // Starts with vertexCount(r) points and adds a middle point wherever a flat map would draw an edge
  // more than EDGE_ERROR_M from the true ring.
  function ringPoints(lat, lon, radiusKm) {
    [lat, lon] = point(lat, lon, 'Base');
    const r = radius(radiusKm);
    const pole = poleInside(lat, lon, r);
    if (pole) fail('A ' + fmtKm(r) + ' ring around this base would cover the ' + pole + ' Pole; that cannot be drawn on this map');
    const n0 = vertexCount(r);
    let bearings = Array.from({ length: n0 }, (_, i) => 360 * i / n0);
    const at = b => { const d = G.Direct(lat, lon, b, r * 1000); return [d.lat2, unwrapNear(d.lon2, lon)]; };
    let pts;
    for (let round = 0; round < 8; round++) {
      pts = bearings.map(at);
      const k = pts.length, next = [];
      let added = false;
      for (let i = 0; i < k; i++) {
        next.push(bearings[i]);
        const mid = (bearings[i] + (i + 1 < k ? bearings[i + 1] : 360)) / 2;
        const t = at(mid), p = pts[i], q = pts[(i + 1) % k];
        const flat = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], merc = mercMid(p, q);
        const err = Math.max(G.Inverse(t[0], t[1], flat[0], flat[1]).s12, G.Inverse(t[0], t[1], merc[0], merc[1]).s12);
        if (err > EDGE_ERROR_M) { next.push(mid); added = true; }
      }
      if (!added) break;
      bearings = next;
    }
    pts = bearings.map(at);
    if (pts.some(p => p[1] < -180 || p[1] > 180)) fail('This ring crosses the 180° meridian and is too large for this map');
    return pts;
  }

  // The shortest path between two points along the Earth, as [[lat, lon], ...] with continuous longitudes.
  function routePoints(lat1, lon1, lat2, lon2, stepKm) {
    [lat1, lon1] = point(lat1, lon1, 'Route start');
    [lat2, lon2] = point(lat2, lon2, 'Route end');
    const line = G.InverseLine(lat1, lon1, lat2, lon2);
    const total = line.s13, step = (stepKm || ROUTE_STEP_KM) * 1000;
    const n = Math.max(Math.ceil(total / step), 1);
    const out = [[lat1, lon1]];
    for (let i = 1; i <= n; i++) {
      const p = i === n ? { lat2, lon2 } : line.Position(total * i / n);
      out.push([p.lat2, unwrapNear(p.lon2, out[out.length - 1][1])]);
    }
    return out;
  }

  // ---------------------------------------------------------------- reach and plain words
  function reach(base, radiusKm, places, uncertaintyPct) {
    const r = radius(radiusKm);
    return (places || []).map(p => {
      const d = distance(base.lat, base.lon, p.lat, p.lon);
      const item = { name: p.name, lat: p.lat, lon: p.lon, distance_km: d.km, distance_nm: d.nm, bearing_deg: d.bearing,
                     inside: d.km <= r, margin_km: r - d.km };
      if (uncertaintyPct != null) item.near_edge = Math.abs(r - d.km) <= r * uncertaintyPct / 100;
      return item;
    });
  }
  // The answer for one place and one ring, in plain words ("inside the 596 km ring, with 183 km to spare.")
  function verdict(radiusKm, item) {
    const m = item.margin_km;
    let s;
    if (item.inside) s = 'inside the ' + fmtKm(radiusKm) + ' ring, with ' + (m < 1 ? 'less than 1 km to spare' : fmtKm(m) + ' to spare') + '.';
    else s = 'outside the ' + fmtKm(radiusKm) + ' ring, ' + (-m < 1 ? 'less than 1 km beyond it' : fmtKm(-m) + ' beyond it') + '.';
    if (item.near_edge) s += ' That is close to the edge, so it could go either way.';
    return s;
  }
  // The same as geo_rings.reach_sentence() on the server, word for word
  function sentence(baseName, radiusKm, item) {
    return item.name + ' is ' + fmtKm(item.distance_km) + ' from ' + baseName + ': ' + verdict(radiusKm, item);
  }

  // ---------------------------------------------------------------- the map spec
  // A checked copy of a spec, or an Error with a plain message. A spec without a base or rings is allowed
  // only with {partial: true} (the skill's map before anything is chosen).
  function normalizeSpec(spec, opts) {
    const partial = !!(opts && opts.partial);
    if (!spec || typeof spec !== 'object') fail('The map description is empty');
    const out = { v: 1 };
    if (spec.title) out.title = text(spec.title, 120, '');
    if (spec.base) {
      const [lat, lon] = point(spec.base.lat, spec.base.lon, 'Starting base');
      out.base = { name: text(spec.base.name, 80, 'Starting point'), lat, lon };
    } else if (!partial) fail('Choose a starting base');
    const rings = Array.isArray(spec.rings) ? spec.rings : [];
    if (rings.length > MAX_RINGS) fail('Use at most ' + MAX_RINGS + ' rings');
    out.rings = rings.map((r, i) => {
      if (!r || typeof r !== 'object') fail('Ring ' + (i + 1) + ' is not readable');
      const km = r.radius_km != null ? r.radius_km : (r.radius_nm != null ? num(r.radius_nm, 'Ring ' + (i + 1) + ' range') * KM_PER_NM : undefined);
      const radius_km = radius(km, 'Ring ' + (i + 1) + ' range');
      const ring = { label: text(r.label, 80, fmtKm(radius_km) + ' ring'), radius_km };
      if (Number.isInteger(r.slot) && r.slot >= 0 && r.slot < 6) ring.slot = r.slot;      // a radius-of-action variant's colour
      return ring;
    });
    if (!out.rings.length && !partial) fail('Enter a range for at least one ring');
    const places = Array.isArray(spec.places) ? spec.places : [];
    if (places.length > MAX_PLACES) fail('Use at most ' + MAX_PLACES + ' places');
    out.places = places.map((p, i) => {
      const [lat, lon] = point(p && p.lat, p && p.lon, 'Place ' + (i + 1));
      return { name: text(p.name, 80, 'Place ' + (i + 1)), lat, lon };
    });
    if (spec.uncertainty_pct != null && spec.uncertainty_pct !== '') {
      const u = num(spec.uncertainty_pct, 'Estimate accuracy');
      if (u < 0 || u >= 100) fail('Estimate accuracy must be between 0 and 100%');
      if (u > 0) out.uncertainty_pct = u;
    }
    if (out.base) out.rings.forEach(r => ringPoints(out.base.lat, out.base.lon, r.radius_km));   // fails early if a ring cannot be drawn
    return out;
  }
  function parseSpec(raw) {
    try { return { spec: normalizeSpec(JSON.parse(raw)) }; }
    catch (e) { return { error: e.plain ? e.message : 'The map description is not valid JSON' }; }
  }
  const FENCE = '```fauji-map';
  const blockText = spec => FENCE + '\n' + JSON.stringify(spec) + '\n```';
  // Splits message text into [{text}] and [{map: raw JSON}] pieces, in order
  function splitBlocks(s) {
    const out = [], re = /```fauji-map[ \t]*\r?\n([\s\S]*?)\r?\n```/g;
    let last = 0, m;
    while ((m = re.exec(s || ''))) {
      if (m.index > last) out.push({ text: s.slice(last, m.index) });
      out.push({ map: m[1] });
      last = re.lastIndex;
    }
    if (last < (s || '').length) out.push({ text: s.slice(last) });
    return out;
  }
  function summary(spec) {             // one line per place and ring, in plain words
    const lines = [];
    spec.rings.forEach(r => reach(spec.base, r.radius_km, spec.places, spec.uncertainty_pct)
      .forEach(it => lines.push(sentence(spec.base.name, r.radius_km, it))));
    return lines;
  }

  // ---------------------------------------------------------------- exports (same shape as geo_rings.py)
  const r6 = x => Math.round(x * 1e6) / 1e6, r3 = x => x == null ? null : Math.round(x * 1e3) / 1e3, r2 = x => x == null ? null : Math.round(x * 100) / 100;
  function toGeoJSON(spec) {
    spec = normalizeSpec(spec);
    const f = [{ type: 'Feature', geometry: { type: 'Point', coordinates: [r6(spec.base.lon), r6(spec.base.lat)] },
                 properties: { layer: 'base', name: spec.base.name } }];
    const checked = spec.rings.map(r => ({ r, items: reach(spec.base, r.radius_km, spec.places, spec.uncertainty_pct) }));
    checked.forEach(({ r }) => {
      const ring = ringPoints(spec.base.lat, spec.base.lon, r.radius_km).reverse().map(p => [r6(p[1]), r6(p[0])]);
      ring.push(ring[0].slice());
      f.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] },
               properties: { layer: 'strike_radius', label: r.label, radius_km: r3(r.radius_km), radius_nm: r3(r.radius_km / KM_PER_NM) } });
    });
    spec.places.forEach((p, j) => {
      const first = checked[0].items[j];
      f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [r6(p.lon), r6(p.lat)] },
               properties: { layer: 'target', name: p.name, distance_km: r3(first.distance_km), distance_nm: r3(first.distance_nm),
                             bearing_deg: r2(first.bearing_deg),
                             rings: checked.map(({ r, items }) => Object.assign({ label: r.label, radius_km: r3(r.radius_km), inside: items[j].inside,
                               margin_km: r3(items[j].margin_km), sentence: sentence(spec.base.name, r.radius_km, items[j]) },
                               'near_edge' in items[j] ? { near_edge: items[j].near_edge } : {})) } });
      f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: routePoints(spec.base.lat, spec.base.lon, p.lat, p.lon).map(q => [r6(wrap(q[1])), r6(q[0])]) },
               properties: { layer: 'route', name: spec.base.name + ' to ' + p.name, distance_km: r3(first.distance_km) } });
    });
    return { type: 'FeatureCollection', features: f };
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function toKML(spec, title) {
    const fc = toGeoJSON(spec);
    const coords = list => list.map(c => c[0].toFixed(6) + ',' + c[1].toFixed(6) + ',0').join(' ');
    const geom = g => g.type === 'Point' ? '<Point><coordinates>' + coords([g.coordinates]) + '</coordinates></Point>'
      : g.type === 'LineString' ? '<LineString><tessellate>1</tessellate><coordinates>' + coords(g.coordinates) + '</coordinates></LineString>'
      : '<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>' + coords(g.coordinates[0]) + '</coordinates></LinearRing></outerBoundaryIs></Polygon>';
    const style = { base: 'base', target: 'target', strike_radius: 'ring', route: 'route' };
    const marks = fc.features.map(ft => {
      const p = ft.properties, desc = [];
      if (p.radius_km != null) desc.push('Radius ' + fmtNum(p.radius_km) + ' km (' + fmtNum(p.radius_nm) + ' NM)');
      if (p.layer === 'target') p.rings.forEach(r => desc.push(r.sentence));
      else if (p.distance_km != null) desc.push(fmtKm(p.distance_km));
      return '  <Placemark><name>' + esc(p.label || p.name || '') + '</name>' + (desc.length ? '<description>' + esc(desc.join(' ')) + '</description>' : '') +
             '<styleUrl>#' + style[p.layer] + '</styleUrl>' + geom(ft.geometry) + '</Placemark>';
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  <name>' + esc(title || spec.title || 'Radius of action map') + '</name>\n' +
      '  <Style id="base"><IconStyle><scale>1.1</scale></IconStyle></Style>\n  <Style id="target"><IconStyle><scale>0.9</scale></IconStyle></Style>\n' +
      '  <Style id="ring"><LineStyle><color>ff2d2da3</color><width>3</width></LineStyle><PolyStyle><color>262d2da3</color></PolyStyle></Style>\n' +
      '  <Style id="route"><LineStyle><color>ff5e5f5f</color><width>2</width></LineStyle></Style>\n' + marks.join('\n') + '\n</Document>\n</kml>\n';
  }

  // "22.47, 70.01" or "22.47 N 70.01 E" -> [lat, lon], or null
  function parseCoords(s) {
    const m = String(s || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i);
    if (!m) return null;
    let lat = Number(m[1]), lon = Number(m[3]);
    if (m[2] && /s/i.test(m[2])) lat = -Math.abs(lat);
    if (m[4] && /w/i.test(m[4])) lon = -Math.abs(lon);
    if (lat < -90 || lat > 90 || lon < -180 || lon > 360) return null;
    return [lat, wrap(lon)];
  }

  const api = { KM_PER_NM, MAX_RADIUS_KM, MAX_RINGS, MAX_PLACES, EDGE_ERROR_M, distance, destination, ringPoints, routePoints, vertexCount,
                reach, verdict, sentence, normalizeSpec, parseSpec, blockText, splitBlocks, summary, toGeoJSON, toKML, parseCoords, fmtKm, fmtNum,
                roundEven, mercMid, wrap };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FaujiRange = api;
})(typeof window !== 'undefined' ? window : globalThis);
