/* Turns the map the vacuum sends (a grid of 5 cm squares) into smooth outlines that can be drawn, tapped and measured.
   Everything a screen draws is in "map units": 1 unit = 5 cm, x to the right, y down. */
import { foundRugs, marksOf } from '../../shared/marks.ts';
import { roomIdAtCell, erasedCells, erasedRoomIds } from '../../shared/map.ts';
import { FOUND, IGNORED } from '../../shared/areas.ts';
import { furnitureSymbol, mapFurniture } from '../../shared/furniture.ts';

const test = document.createElement('canvas').getContext('2d');
const shape = lines => { const p = new Path2D(); for (const l of lines) { l.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); } return p; };

/* Blurs a mask a little, so the outline runs straight instead of in stairs. */
function smooth(mask, w, h) {
  let a = Float32Array.from(mask), b = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = ((x ? a[y * w + x - 1] : 0) + a[y * w + x] + (x < w - 1 ? a[y * w + x + 1] : 0)) / 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = ((y ? b[(y - 1) * w + x] : 0) + b[y * w + x] + (y < h - 1 ? b[(y + 1) * w + x] : 0)) / 3;
  }
  return a;
}
/* Walks along the edge where the blurred mask crosses one half ("marching squares"). Gives closed lines. */
function contours(f, w, h) {
  const F = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : f[y * w + x], seg = new Map(), key = p => p[0].toFixed(3) + ',' + p[1].toFixed(3);
  const cut = (a, b, va, vb) => { const t = (.5 - va) / (vb - va); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }, add = (p, q) => seg.set(key(p), [p, q]);
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = F(x, y), b = F(x + 1, y), c = F(x + 1, y + 1), d = F(x, y + 1), k = (a > .5) | (b > .5) << 1 | (c > .5) << 2 | (d > .5) << 3; if (!k || k === 15) continue;
    const T = () => cut([x, y], [x + 1, y], a, b), R = () => cut([x + 1, y], [x + 1, y + 1], b, c), B = () => cut([x, y + 1], [x + 1, y + 1], d, c), L = () => cut([x, y], [x, y + 1], a, d);
    switch (k) { case 1: add(L(), T()); break; case 2: add(T(), R()); break; case 3: add(L(), R()); break; case 4: add(R(), B()); break; case 5: add(L(), T()); add(R(), B()); break; case 6: add(T(), B()); break; case 7: add(L(), B()); break;
      case 8: add(B(), L()); break; case 9: add(B(), T()); break; case 10: add(T(), R()); add(B(), L()); break; case 11: add(B(), R()); break; case 12: add(R(), L()); break; case 13: add(R(), T()); break; default: add(T(), L()); }
  }
  const out = [];
  while (seg.size) { let k = seg.keys().next().value; const line = []; while (seg.has(k)) { const [p, q] = seg.get(k); seg.delete(k); line.push(p); k = key(q); } out.push(line); }
  return out;
}
const size = l => Math.abs(l.reduce((s, a, i) => { const b = l[(i + 1) % l.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
/* Leaves out points that lie on a straight line anyway ("Douglas-Peucker"). */
function straight(p, off) {
  if (p.length < 3) return p; const keep = new Uint8Array(p.length), todo = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  while (todo.length) { const [i, j] = todo.pop(), [x1, y1] = p[i], [x2, y2] = p[j], dx = x2 - x1, dy = y2 - y1, n = Math.hypot(dx, dy); let far = 0, at = -1;
    for (let q = i + 1; q < j; q++) { const d = n < 1e-6 ? Math.hypot(p[q][0] - x1, p[q][1] - y1) : Math.abs(dy * p[q][0] - dx * p[q][1] + x2 * y1 - y2 * x1) / n; if (d > far) { far = d; at = q; } }
    if (far > off) { keep[at] = 1; todo.push([i, at], [at, j]); } }
  return p.filter((_, i) => keep[i]);
}
/* The outlines of every square for which inside(index) is true. b = [left, top, right, bottom] to look in. */
function outline(inside, W, H, b, min) {
  const x0 = Math.max(0, b[0] - 3), y0 = Math.max(0, b[1] - 3), w = Math.min(W, b[2] + 4) - x0, h = Math.min(H, b[3] + 4) - y0, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside((y + y0) * W + x + x0)) mask[y * w + x] = 1;
  return contours(smooth(mask, w, h), w, h).filter(l => size(l) > min).map(l => { const m = l.length >> 1; return [...straight(l.slice(0, m + 1), .55).slice(0, -1), ...straight([...l.slice(m), l[0]], .55).slice(0, -1)].map(p => [p[0] + x0 + .5, p[1] + y0 + .5]); });
}

/* The vacuum gives walls and door sills to no room. For drawing, each room grows into them until it meets its neighbour, so two rooms share one
   border instead of showing two lines side by side. Sizes, names and what gets cleaned still come from the real squares. */
function grow(id, floor, W, H, far) {
  const out = id.slice(); let edge = []; for (let i = 0; i < id.length; i++) if (id[i]) edge.push(i);
  for (let n = 0; n < far && edge.length; n++) { const next = []; for (const i of edge) { const x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < out.length && floor[j] && !out[j]) { out[j] = out[i]; next.push(j); } } edge = next; }
  return out;
}

/* Rooms get one of four colors, and neighbours never the same one. The largest room chooses first. The same rooms keep their colors while the map changes a little,
   for as long as no two neighbours clash. */
const had = new Map();
function colorRooms(rooms) {
  const near = (a, b) => { const p = a.box, q = b.box; return p[0] - 9 < q[2] && q[0] - 9 < p[2] && p[1] - 9 < q[3] && q[1] - 9 < p[3]; }, key = rooms.map(r => r.id).join(), old = had.get(key);
  if (old && !rooms.some((a, i) => rooms.some((b, j) => j > i && old[a.id] === old[b.id] && near(a, b)))) { rooms.forEach(r => { r.color = old[r.id]; }); return; }
  for (const r of [...rooms].sort((a, b) => b.m2 - a.m2)) {
    const used = rooms.filter(o => o !== r && o.color !== undefined && near(o, r)).map(o => o.color), n = c => rooms.filter(o => o.color === c).length; r.color = [0, 1, 2, 3].filter(c => !used.includes(c)).sort((a, b) => n(a) - n(b) || a - b)[0] ?? r.id % 4;
  }
  had.set(key, Object.fromEntries(rooms.map(r => [r.id, r.color])));
}

/** homeOf(map) => { w, h, rooms: [{ id, name, m2, at, mat, tag, poly, path, box }], room: {id: room}, home, all, mid, box, dock, roomAt(x, y), toUnits(mmX, mmY), toMm(x, y), m2, key } */
export function homeOf(map) {
  const W = map.width, H = map.height, id = new Uint8Array(W * H), floor = new Uint8Array(W * H), gone = erasedRoomIds(map), erased = erasedCells(map);
  const box = [1e9, 1e9, -1, -1], found = new Map(); let key = W * 31 + H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {                    // the vacuum counts rows from the bottom, the screen from the top
    const i = (H - 1 - y) * W + x, v = map.grid[i]; if (!v || erased?.[i]) continue;
    const o = y * W + x, r = roomIdAtCell(map, i) || 0; floor[o] = 1; id[o] = r; key = (key * 33 + o * 7 + r) | 0;
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    if (!r) continue; let f = found.get(r); if (!f) found.set(r, f = { n: 0, x: 0, y: 0, b: [1e9, 1e9, -1, -1] });
    f.n++; f.x += x; f.y += y; f.b = [Math.min(f.b[0], x), Math.min(f.b[1], y), Math.max(f.b[2], x), Math.max(f.b[3], y)];
  }
  if (box[2] < 0) return null;
  /* What stands on the floor. The laser marks it as wall squares, or as squares it could not see into. Those that reach the outside are the walls of the home. */
  const hit = new Uint8Array(W * H), group = new Int32Array(W * H), solids = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = map.originalGrid?.[(H - 1 - y) * W + x]; if (v && (v & 7) !== 7) hit[y * W + x] = (v & 7) === 1 ? 1 : 2; }
  for (let i = 0; i < hit.length; i++) { if (!hit[i] || group[i]) continue; const g = solids.length + 1, s = { cells: [], b: [1e9, 1e9, -1, -1], out: false }, todo = [i]; group[i] = g;
    while (todo.length) { const c = todo.pop(), x = c % W, y = c / W | 0; s.cells.push(c); s.b = [Math.min(s.b[0], x), Math.min(s.b[1], y), Math.max(s.b[2], x + 1), Math.max(s.b[3], y + 1)];
      for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1], [x + 1, y + 1], [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1]]) { if (X < 0 || Y < 0 || X >= W || Y >= H || !floor[Y * W + X]) { s.out = true; continue; } const j = Y * W + X; if (hit[j] && !group[j]) { group[j] = g; todo.push(j); } } }
    solids.push(s); }
  /* Drawn as rows of squares, not one by one: a whole home is a few hundred rows, so even a phone can draw it many times a second. */
  const solid = new Path2D(), dark = new Path2D(), kindAt = c => !hit[c] ? 0 : hit[c] === 1 ? 1 : solids[group[c] - 1].out ? 0 : 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) { const k = kindAt(y * W + x), from = x; while (x < W && kindAt(y * W + x) === k) x++; if (k) (k === 1 ? solid : dark).rect(from, y, x - from + .02, 1.02); }
  const drawn = grow(id, floor, W, H, 12);
  const rooms = map.rooms.filter(r => found.has(r.id) && !gone.has(r.id)).map(r => {
    const f = found.get(r.id), poly = outline(i => drawn[i] === r.id, W, H, [f.b[0] - 12, f.b[1] - 12, f.b[2] + 12, f.b[3] + 12], 30);
    return { id: r.id, name: r.name || `Room ${r.id}`, tag: r.tag ?? null, m2: f.n * .0025, cells: f.n, mat: map.segmentMaterials[r.id] ?? 0, dir: map.segmentMaterialDirections?.[r.id] ?? null, box: f.b, poly, path: shape(poly),
      at: r.labelNormX != null && r.labelNormY != null ? [r.labelNormX * W, r.labelNormY * H] : [f.x / f.n + .5, f.y / f.n + .5] };
  });
  colorRooms(rooms);
  const home = outline(i => floor[i], W, H, box, 30), L = map.pixelOffsetLeft, T = map.pixelOffsetTop;
  const toUnits = (x, y) => [x / 50 - L, H - (y / 50 - T)], toMm = (x, y) => [Math.round((x + L) * 50), Math.round((H - y + T) * 50)];
  const room = Object.fromEntries(rooms.map(r => [r.id, r]));
  const roomAt = (x, y) => { const cx = Math.floor(x), cy = Math.floor(y); if (cx < 0 || cy < 0 || cx >= W || cy >= H) return null; return room[id[cy * W + cx]] || rooms.find(r => test.isPointInPath(r.path, x, y, 'evenodd')) || null; };
  return { solidAt: (x, y) => { const X = Math.floor(x), Y = Math.floor(y); return X >= 0 && Y >= 0 && X < W && Y < H && hit[Y * W + X] === 1; }, solid, dark, sharp: solids.length > 0, solids: solids.filter(s => !s.out), w: W, h: H, key, rooms, room, home, all: shape(home), box, mid: [(box[0] + box[2] + 1) / 2, (box[1] + box[3] + 1) / 2], dock: map.chargerMm ? toUnits(map.chargerMm.x, map.chargerMm.y) : null,
    roomAt, onFloor: (x, y) => !!floor[Math.floor(y) * W + Math.floor(x)], roomCell: i => id[i], toUnits, toMm, m2: rooms.reduce((s, r) => s + r.m2, 0) || (() => { let n = 0; for (const f of floor) n += f; return n * .0025; })() };
}

/** The upright rectangle that fits a room best, for a vacuum that takes areas only: { a: [x, y], b: [x, y], share } in map units. share: how much of the room it covers.
    Squares of other rooms count against it twice, so it doesn't spill over. Null for a room smaller than half a meter. */
export function boxOf(home, id) {
  const r = home.room[id], W = home.w; if (!r) return null; const [x0, y0, x1, y1] = [r.box[0], r.box[1], r.box[2] + 1, r.box[3] + 1], w = x1 - x0, h = y1 - y0, S = new Int32Array((w + 1) * (h + 1)), T = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = (y + 1) * (w + 1) + x + 1, c = home.roomCell((y + y0) * W + x + x0), up = A => A[at - 1] + A[at - w - 1] - A[at - w - 2]; S[at] = up(S) + (c === id ? 1 : 0); T[at] = up(T) + (c && c !== id ? 1 : 0); }
  const sum = (A, a, b, c, d) => A[d * (w + 1) + c] - A[b * (w + 1) + c] - A[d * (w + 1) + a] + A[b * (w + 1) + a], step = Math.max(1, Math.round(Math.max(w, h) / 50)), steps = n => { const l = []; for (let i = 0; i < n; i += step) l.push(i); l.push(n); return l; }, X = steps(w), Y = steps(h);
  let best = 0, hit = null;
  for (const a of X) for (const c of X) if (c - a >= 10) for (const b of Y) for (const d of Y) if (d - b >= 10) { const v = sum(S, a, b, c, d) - 2 * sum(T, a, b, c, d); if (v > best) { best = v; hit = [a, b, c, d]; } }
  return hit && { a: [hit[0] + x0, hit[1] + y0], b: [hit[2] + x0, hit[3] + y0], share: sum(S, ...hit) / r.cells };
}

/** The no-go zones, walls, carpets, door sills and areas under furniture of a map, as shapes the map can draw: { kind, p: [[x, y], …], from }
    all: also what only the tools show: removed areas, and what the vacuum found by itself (found). A carpet it found is a 'rug', and off when someone said it's none. */
export function thingsOf(map, home, all = false) {
  const quad = (z, kind) => ({ kind, from: z, p: [[z.x0, z.y0], [z.x1, z.y1], [z.x2, z.y2], [z.x3, z.y3]].map(q => home.toUnits(...q)) });
  return [...map.carpetAreas.map(z => quad(z, 'carpet')), ...map.thresholds.map(z => quad(z, 'sill')), ...map.noMopZones.map(z => quad(z, 'nomop')), ...map.noGoZones.map(z => quad(z, 'nogo')),
    ...(map.lowZones || []).filter(z => z.flags !== IGNORED && (all || z.flags !== FOUND)).map(z => ({ ...quad(z, 'low'), found: z.flags === FOUND })), ...(all ? map.eraserZones : []).map(z => ({ ...quad(z, 'gone'), found: !!z.flags })),
    ...(all ? [...foundRugs(map).map(z => ({ ...quad(z, 'rug'), found: true })), ...marksOf(map).notRugs.map(z => ({ ...quad(z, 'rug'), found: true, off: true }))] : []),
    ...map.virtualWalls.map(w => ({ kind: 'wall', from: w, p: [home.toUnits(w.x0, w.y0), home.toUnits(w.x1, w.y1)] }))];
}

/** The furniture on the map: { kind: 'furn', p, symbol, key }. Some of it the vacuum recognized by itself. */
export const furnitureOf = (map, home) => mapFurniture(map).filter(f => f.isVisible).map(f => ({ kind: 'furn', key: f.id, symbol: furnitureSymbol(f.type, f.subtype), p: f.cornersMm.map(c => home.toUnits(c.x, c.y)) }));

/** The way it drove: [{ p: [x, y], wash }] in map units. wash = on a trip to wash its mop. */
export const wayOf = (map, home) => map.pathMm.map((p, i) => ({ p: home.toUnits(p.x, p.y), wash: !!((map.pathFlags[i] ?? 0) & 2) }));

/** Two lines to draw from a way: { clean, drive } (Path2D), up to point n. */
export function linesOf(way, n = way.length) {
  const clean = new Path2D(), drive = new Path2D(); let was = null;
  for (let i = 1; i < Math.min(n, way.length); i++) { const t = way[i].wash ? drive : clean; if (was !== t) t.moveTo(...way[i - 1].p); t.lineTo(...way[i].p); was = t; }
  return { clean, drive };
}

/** How much of each room a way has covered: { roomId: 0..1 }. The vacuum is about 35 cm wide, so 3 units to each side. */
export function covered(way, home, n = way.length) {
  const seen = new Uint8Array(home.w * home.h), count = {};
  for (let i = 1; i < Math.min(n, way.length); i++) {
    if (way[i].wash) continue; const [ax, ay] = way[i - 1].p, [bx, by] = way[i].p, steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2)); if (steps > 60) continue;
    for (let s = 0; s <= steps; s++) { const x = ax + (bx - ax) * s / steps | 0, y = ay + (by - ay) * s / steps | 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= home.w || Y >= home.h) continue; const c = Y * home.w + X; if (seen[c]) continue; seen[c] = 1; const r = home.roomCell(c); if (r) count[r] = (count[r] || 0) + 1; } }
  }
  return Object.fromEntries(home.rooms.map(r => [r.id, (count[r.id] || 0) / r.cells]));
}
