/* Measuring for the No-go zones tool: lengths in words, what stands on the floor, and how close each edge of a zone is to it.
   Everything here is in millimeters on the vacuum's map (x to the right, y up) unless it says units (see home.js). */
import { live } from './live.js';
import { keep } from './kit.js';
import { marksOf } from '../../shared/marks.ts';
import { sameZones } from '../../shared/verification.ts';

/* ---- Lengths: feet and inches where people use them, otherwise meters and centimeters ---- */
export const FEET = /-(US|LR|MM)\b/i.test(navigator.language || '');
/** How far an edge moves with one press */
export const STEP = FEET ? 25.4 : 20, STEP_SAYS = FEET ? '1 inch' : '2 cm';
/** The space to leave around things: [millimeters, how it's called] */
export const SPACES = FEET ? [[102, '4 in'], [203, '8 in'], [305, '12 in']] : [[100, '10 cm'], [200, '20 cm'], [300, '30 cm']];
export function long(mm) {
  mm = Math.max(0, mm); if (!FEET) return mm < 995 ? `${Math.round(mm / 10)} cm` : `${(mm / 1000).toFixed(2)} m`;
  const n = Math.round(mm / 25.4), f = Math.floor(n / 12), i = n % 12; return n < 12 ? `${n} in` : `${f} ft${i ? ` ${i} in` : ''}`;
}
/** What a person typed, in millimeters, or null: 8 ft 6 in, 8'6", 102 in, 102, 2.6 m, 260 cm */
export function mmOf(text) {
  const t = String(text).trim().toLowerCase().replace(/,/g, '.').replace(/[’′]/g, "'").replace(/[”″“]|''/g, '"'), n = '(\\d+(?:\\.\\d+)?)'; if (!t) return null;
  let m = t.match(new RegExp(`^${n}\\s*(mm|cm|m)$`)); if (m) return m[1] * { mm: 1, cm: 10, m: 1000 }[m[2]];
  m = t.match(new RegExp(`^${n}\\s*(?:ft|feet|foot|')(?:\\s*${n}\\s*(?:in|inch|inches|")?)?$`)); if (m) return m[1] * 304.8 + (m[2] || 0) * 25.4;
  m = t.match(new RegExp(`^${n}\\s*(?:in|inch|inches|")$`)); if (m) return m[1] * 25.4;
  m = FEET && t.match(/^(\d+)\s+(\d+)$/); if (m) return m[1] * 304.8 + m[2] * 25.4;
  m = t.match(new RegExp(`^${n}$`)); return m ? m[1] * (FEET ? 25.4 : 10) : null;
}

/* ---- A zone as a box ---- */
const xs = z => [z.x0, z.x1, z.x2, z.x3], ys = z => [z.y0, z.y1, z.y2, z.y3];
/** Its left, right, bottom and top edge on the vacuum's map: { x0, x1, y0, y1 } */
export const boxOf = z => ({ x0: Math.min(...xs(z)), x1: Math.max(...xs(z)), y0: Math.min(...ys(z)), y1: Math.max(...ys(z)) });
/** False for a zone another app has turned: its edges aren't straight up and down. */
export const isBox = z => { const b = boxOf(z); return [0, 1, 2, 3].every(i => (Math.abs(z['x' + i] - b.x0) < 3 || Math.abs(z['x' + i] - b.x1) < 3) && (Math.abs(z['y' + i] - b.y0) < 3 || Math.abs(z['y' + i] - b.y1) < 3)); };
export const holds = (b, p, more = 0) => p.x > b.x0 - more && p.x < b.x1 + more && p.y > b.y0 - more && p.y < b.y1 + more;
const meet = (a, b, by = 0) => a.x0 < b.x1 + by && a.x1 > b.x0 - by && a.y0 < b.y1 + by && a.y1 > b.y0 - by;
const join = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/* ---- What it recognized, also before its last clean ----
   The vacuum empties its list when a clean starts, and only fills it again with what it meets. So this browser keeps the list, and drops a thing
   once the vacuum has driven over that spot without reporting it again. */
const KEPT_DAYS = 14, place = () => `seen.${live.duid}.${live.snap?.currentFloorFlag ?? 0}`;
/** Everything it recognized: what the map has now, then { …, old: true } for what it saw earlier. seen = the list of the map now. */
export function recall(seen) {
  const now = Date.now(), way = live.map?.pathMm || [];
  const old = keep.get(place(), []).filter(o => now - o.at < KEPT_DAYS * 864e5 && !seen.some(s => Math.hypot(s.x - o.x, s.y - o.y) < 400) && !way.some(p => Math.hypot(p.x - o.x, p.y - o.y) < 150));
  return [...seen, ...old.map(o => ({ ...o, p: live.home.toUnits(o.x, o.y), photoId: null, ignored: false, old: true }))];
}
export function remember(seen) {
  if (!live.duid || !live.home || !live.snap) return; const at = Date.now(), all = recall(seen).slice(0, 60);
  keep.set(place(), all.map(({ x, y, type, label, sure, at: t, old }) => ({ x, y, type, label, sure, at: old ? t : at })));
}

/** Gives each recognized thing the box it stands in, from the squares the laser hit there. A tiny "rug" at the foot of a stand is the stand's own base plate. */
export function boxed(seen) {
  const h = live.home, small = h.solids.filter(s => s.cells.length < 6).map(({ b }) => { const a = h.toMm(b[0], b[3]), c = h.toMm(b[2], b[1]); return { x0: a[0], y0: a[1], x1: c[0], y1: c[1] }; });
  return seen.map((d, i) => {
    let box = { x0: d.x - 40, x1: d.x + 40, y0: d.y - 40, y1: d.y + 40 }, base = false;
    if (d.type === 3 || d.type === 4) for (const z of rugs()) { const r = boxOf(z); if (r.x1 - r.x0 < 450 && r.y1 - r.y0 < 450 && meet(r, box, 120)) { box = join(box, r); base = true; } }
    for (const s of small) if (meet(s, box, 60)) box = join(box, s);
    return { ...d, n: i + 1, box, base };
  });
}
/** The carpets on the map, without what someone said is none. */
export const rugs = () => live.map?.seenRugs?.length ? live.map.seenRugs.filter(r => !marksOf(live.map).notRugs.some(z => sameZones([z], [r]))) : live.map?.carpetAreas || [];
/** Small rugs it found with nothing named on them. Often that's the flat foot of a stand, so a zone has to keep its distance from them too.
    The camera forgets what it named when a clean starts, but the map keeps these. */
export const feet = seen => rugs().map(boxOf).filter(r => r.x1 - r.x0 < 450 && r.y1 - r.y0 < 450 && !seen.some(d => d.base && meet(d.box, r))).map(box => ({ box, foot: true }));

/** How far each edge of a box is from what stands inside it: [{ side: 'x0' | 'x1' | 'y0' | 'y1', mm, a: [x, y] on the edge, b: [x, y] on the thing, thing }].
    An edge that runs along a wall, or lies outside the home, isn't in the list: nothing drives there. A wall that crosses the edge doesn't count as a thing. */
export function gapsOf(z, things) {
  const h = live.home, CELL = 50, REACH = 150, hit = (x, y) => h.solidAt(...h.toUnits(x, y)), floor = (x, y) => h.onFloor(...h.toUnits(x, y)), out = [];
  for (const side of ['x0', 'x1', 'y1', 'y0']) {
    const flat = side[0] === 'x', dir = side[1] === '0' ? 1 : -1, edge = z[side], far = z[side[0] + (dir > 0 ? '1' : '0')], from = flat ? z.y0 : z.x0, to = flat ? z.y1 : z.x1, at = (u, v) => flat ? [u, v] : [v, u];
    let rows = 0, wall = 0, open = 0, best = null; const closer = (u, v, thing) => { if (!best || dir * (u - best.u) < 0) best = { u, v, thing }; };
    for (let v = from + CELL / 2; v < to; v += CELL) {
      rows++; let near = false; for (let u = edge - dir * REACH; dir * (u - edge) < REACH; u += dir * CELL) if (hit(...at(u, v))) near = true;
      if (near) wall++; if (floor(...at(edge - dir * 220, v))) open++;
      if (hit(...at(edge - dir * REACH, v)) || hit(...at(edge - dir * (REACH + CELL), v))) continue;             // something that goes on outside: a wall that crosses the edge
      let u = edge - dir * (REACH - CELL); while (dir * (far - u) > 0 && !hit(...at(u, v))) u += dir * CELL; if (dir * (far - u) <= 0) continue;
      let run = 0; while (run < 40 && hit(...at(u + dir * CELL * run, v))) run++; if (run >= 30) continue;         // 1.5 m in one line: a wall seen from its end
      const [X, Y] = h.toUnits(...at(u, v)).map(Math.floor); closer(flat ? h.toMm(X + (dir > 0 ? 0 : 1), 0)[0] : h.toMm(0, Y + (dir > 0 ? 1 : 0))[1], v, null);
    }
    if (open < rows * .4 || wall > rows * .55) continue;
    for (const t of things) { const b = t.box, v = flat ? (b.y0 + b.y1) / 2 : (b.x0 + b.x1) / 2, u = b[side]; if (v > from && v < to && dir * (u - edge) > -REACH && dir * (far - u) > 0) closer(u, v, t); }
    if (best) out.push({ side, mm: dir * (best.u - edge), a: at(edge, best.v), b: at(dir * (best.u - edge) < 0 ? edge : best.u, best.v), thing: best.thing });
  }
  return out;
}
/** Closer than this, the vacuum may still touch it: the map itself is only good to about 5 cm. */
export const tight = g => g.mm < 90;
