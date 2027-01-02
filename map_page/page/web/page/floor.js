// The map: draws the home from its outlines, lets you pick, draw and move things on it, and shows the vacuum driving.
// Everything on it is in map units (1 unit = 5 cm, see home.js). One matrix turns those into places on the screen, so turning, zooming and 3D are all the same step.
import { SIGN } from './marks.js';
import { furnitureSymbolOps } from "../../shared/furniture.ts";
import { drawing, roomIcon, thingIcon } from "./icons.js";
import { badge, dock } from "./signs.js";
import { Pin } from "./pin.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)"), TAU = Math.PI * 2;
const edges = (poly) => poly.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [1e9, 1e9, -1e9, -1e9]);
/* The rooms have the same four colors in the dark and in the light. ink: their names, in a dark shade of the room's own color. */
const TINT = ["#73a9ea", "#e4be59", "#d97f5c", "#29cdc2"], INK = ["#17345f", "#5a4207", "#6a2612", "#07484a"], FACE = '-apple-system, BlinkMacSystemFont, Geist, "Segoe UI", system-ui, sans-serif';
const BOTH = {way: "rgba(255,255,255,.78)", drive: "rgba(255,255,255,.5)", been: "rgba(255,255,255,.27)", board: "rgba(0,0,0,.11)", nogo: "#e8402f", nogoIn: "rgba(232,64,47,.30)", nomop: "#0a6cff", nomopIn: "rgba(10,108,255,.22)", sill: "#fff02a", sillIn: "rgba(255,240,42,.28)", rug: "rgba(255,255,255,.30)", rugLine: "rgba(70,74,80,.62)", furn: "rgba(255,255,255,.62)", furnLine: "rgba(38,43,50,.78)", low: "#b7a5ff", lowIn: "rgba(110,76,232,.42)", lowFound: "#6a48e8", stuck: "#e88a12", drop: "#c2371f", dirt: "#7a5636", dirtIn: "rgba(122,86,54,.30)", off: "rgba(255,255,255,.72)", gone: "#ffffff", goneIn: "rgba(16,17,19,.91)", goneLine: "#8b8f97", blue: "#0a84ff", good: "#1f9d5b", thing: "#8a5a1c", chip: "rgba(52,64,78,.82)", pill: "rgba(18,19,21,.92)", onPill: "#ffffff"};
const DARK = {...BOTH, ink: "#ffffff", soft: "#a6a8ad", bg: "#030504", floor: "#2b2f31", line: "#33373a", solid: "#6d7678", dark: "#565e60", side: "#23282a", wallSide: "#4a5254", warn: "#f0a43c", bad: "#f24c3c", faintInk: "#d5d6d9"};
const LIGHT = {...BOTH, ink: "#17181a", soft: "#5d6066", bg: "#ffffff", floor: "#dfe2e5", line: "#c9ccd1", solid: "#707a7d", dark: "#8f979a", side: "#b9bec2", wallSide: "#5a6265", warn: "#b46a00", bad: "#d6301f", faintInk: "#4c4f55"};

const GLASS = 58; // how big the magnifier is
const within = (p, q) => q[0] >= Math.min(...p.map((a) => a[0])) && q[0] <= Math.max(...p.map((a) => a[0])) && q[1] >= Math.min(...p.map((a) => a[1])) && q[1] <= Math.max(...p.map((a) => a[1]));
export class Floor {
  constructor(canvas, home, on = {}) {
    Object.assign(this, {canvas, home, on, ctx: canvas.getContext("2d"), turn: 0, angle: 0, tilt: 1, flat: true, zoom: 1, pan: [0, 0], pad: [24, 24, 24, 24], tool: "rooms", over: null, held: null, fingers: new Map(), still: Boolean(on.still),
      // What is shown. The page fills these in and calls draw().
      show: {picks: [], zones: [], spot: null, walls: [], robot: null, robotMode: "", badge: "", charging: false, furniture: [], faint: null, order: null, trail: null, now: null, ended: new Set(), record: null, notes: {}, names: true, colors: false, chosen: null, cut: null, dim: false}});
    this.watch = new ResizeObserver(() => { this.size(); this.draw(); }); this.watch.observe(canvas);
    if (!this.still) this.listen();
  }
  // A newer map of the same home, or another floor. The turn, zoom and 3D stay as they are.
  use(home) { this.home = home; this.over = null; this.draw(); }
  gone() { this.watch.disconnect(); this.gliding = null; this.stopped = true; this.fast?.gone(); this.fast = null; }
  size() {
    const {width, height} = this.canvas.getBoundingClientRect(), sharp = Math.min(3, devicePixelRatio || 1);
    if (!width) return; this.w = width; this.h = height; this.sharp = sharp;
    this.canvas.width = Math.round(width * sharp); this.canvas.height = Math.round(height * sharp);
  }
  // The matrix from map units to the screen: turned, zoomed, laid down for 3D.
  fit(angle = this.angle, tilt = this.tilt) {
    const c = Math.cos(angle), s = Math.sin(angle), xs = [], ys = []; for (const l of this.home.home) for (const [x, y] of l) { const a = x - this.home.mid[0], b = y - this.home.mid[1]; xs.push(a * c - b * s); ys.push((a * s + b * c) * tilt); }
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), [t, r, b, l] = this.pad;
    const k = Math.max(.1, Math.min((this.w - l - r) / (x1 - x0), (this.h - t - b) / (y1 - y0 + (tilt < 1 ? 12 : 0))));
    return {k, x: l + (this.w - l - r) / 2 - (x0 + x1) / 2 * k, y: t + (this.h - t - b) / 2 - (y0 + y1) / 2 * k};
  }
  matrix() {
    const f = this.fit(), k = f.k * this.zoom, c = Math.cos(this.angle) * k, s = Math.sin(this.angle) * k, T = this.tilt, mx = this.w / 2, my = this.h / 2;
    const ox = mx + (f.x - mx) * this.zoom + this.pan[0], oy = my + (f.y - my) * this.zoom + this.pan[1];
    this.k = k; return this.m = [c, s * T, -s, c * T, ox - (this.home.mid[0] * c - this.home.mid[1] * s), oy - (this.home.mid[0] * s + this.home.mid[1] * c) * T];
  }
  out([x, y]) { const [a, b, c, d, e, f] = this.m; return [a * x + c * y + e, b * x + d * y + f]; }
  in([x, y]) { const [a, b, c, d, e, f] = this.m, n = a * d - b * c; return [(d * (x - e) - c * (y - f)) / n, (a * (y - f) - b * (x - e)) / n]; }
  // Moves softly to another turn, tilt or zoom.
  // Where the turn and the 3D are heading. A new move takes these along, so it can't leave the one before it half done.
  rest() { return {angle: this.turn * Math.PI / 2, tilt: this.flat ? 1 : .62}; }
  glide(to) {
    const from = {angle: this.angle, tilt: this.tilt, zoom: this.zoom, x: this.pan[0], y: this.pan[1]}, goal = {...from, ...this.rest(), ...to}, start = performance.now(), run = this.gliding = {};
    const step = (now) => { if (this.gliding !== run) return; const t = calm.matches ? 1 : Math.min(1, (now - start) / 420), e = 1 - (1 - t) ** 3, mix = (n) => from[n] + (goal[n] - from[n]) * e; this.angle = mix("angle"); this.tilt = mix("tilt"); this.zoom = mix("zoom"); this.pan = [mix("x"), mix("y")]; this.draw(); if (t < 1) requestAnimationFrame(step); else this.gliding = null; };
    step(start);
  }
  /* A wave of light runs over the floor, from the dock or the middle to the far end. The names ride on it. names: they come in with it, one after the other. */
  shine(times = 1, names = false) {
    if (calm.matches) return; const at = this.home.dock || this.home.mid, far = Math.max(...this.home.rooms.flatMap((r) => [[r.box[0], r.box[1]], [r.box[2], r.box[1]], [r.box[2], r.box[3]], [r.box[0], r.box[3]]]).map((q) => Math.hypot(q[0] - at[0], q[1] - at[1])), 1); this.light = { at, far, times, names, since: performance.now() }; this.draw();
  }
  /* How far wave i is: from 0 to 1, and how strong */
  crest(i) { const l = this.light, k = (performance.now() - l.since) / 1150 - i * .3; return k > 0 && k < 1 ? { r: (1 - (1 - k) ** 1.7) * (l.far * 1.12 + 8), a: Math.min(1, k * 7) * (1 - k) ** .7 } : null; }
  wave(ctx) {
    const l = this.light, wide = 16 + l.far * .16; let on = performance.now() - l.since < 1150 * (1 + .3 * (l.times - 1)); if (!on) { this.light = null; return; }
    ctx.save(); ctx.clip(this.home.all, "evenodd"); for (let i = 0; i < l.times; i++) { const w = this.crest(i); if (!w) continue; const g = ctx.createRadialGradient(...l.at, Math.max(0, w.r - wide), ...l.at, w.r + wide * .22); for (const [s, a] of [[0, 0], [.45, .12], [.74, .44], [.83, .62], [.9, .3], [1, 0]]) g.addColorStop(s, `rgba(255,255,255,${a * w.a})`); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(...l.at, w.r + wide * .22, 0, TAU); ctx.fill(); } ctx.restore(); this.draw();
  }
  /* What the wave does to a name at (x, y) on the map: [how far up, how big, how solid] */
  ride([x, y]) {
    const l = this.light; if (!l) return [0, 1, 1]; const d = Math.hypot(x - l.at[0], y - l.at[1]); let up = 0, seen = l.names ? 0 : 1; for (let i = 0; i < l.times; i++) { const w = this.crest(i); if (!w) continue; up = Math.max(up, Math.exp(-(((d - w.r) / (10 + l.far * .09)) ** 2)) * w.a); if (l.names) seen = Math.max(seen, Math.min(1, Math.max(0, (w.r - d + 14) / 22))); }
    return [6 * up, (1 + .14 * up) * (.6 + .4 * seen), seen];
  }
  /* It swings a little and comes to rest, like something that can be turned */
  swing() {
    if (calm.matches || this.gliding) return; const goal = this.rest().angle, start = performance.now(), run = this.gliding = {};
    const step = (now) => { if (this.gliding !== run) return; const t = (now - start) / 1000; this.angle = goal + (t < 1.5 ? .11 * Math.exp(-t * 3) * Math.sin(t * 8.4) * Math.min(1, (1.5 - t) * 4) : 0); this.draw(); if (t < 1.5) requestAnimationFrame(step); else this.gliding = null; }; requestAnimationFrame(step);
  }
  // Starts the way round that fills the space best.
  best() { const [a, b] = [0, 1].map((n) => this.fit(n * Math.PI / 2, 1).k); this.turn = b > a * 1.12 ? 1 : 0; this.angle = this.turn * Math.PI / 2; }
  rotate(by = 1) { this.turn += by; this.glide({angle: this.turn * Math.PI / 2, zoom: 1, x: 0, y: 0}); }
  lay(threeD) { this.flat = !threeD; this.glide({tilt: threeD ? .62 : 1, zoom: 1, x: 0, y: 0}); }
  /* Goes close to a part of the map: b = [left, top, right, bottom] in map units. */
  near(b, share = .72) {
    const was = this.pad; this.pad = this.goal?.() || was;   // the room there will be once what lies over the map has changed its height, see settle() in map.js
    const [t, r, bo, l] = this.pad, c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], turned = Math.abs(Math.sin(this.angle)) > .5, w = turned ? b[3] - b[1] : b[2] - b[0], h = turned ? b[2] - b[0] : b[3] - b[1], f = this.fit(), k = Math.min((this.w - l - r) * share / w, (this.h - t - bo) * share / h, 13), zoom = Math.max(1, Math.min(14, k / f.k));
    this.pad = was; const mx = this.w / 2, my = this.h / 2, K = f.k * zoom, a = Math.cos(this.angle) * K, s = Math.sin(this.angle) * K, dx = c[0] - this.home.mid[0], dy = c[1] - this.home.mid[1], x = mx + (f.x - mx) * zoom + dx * a - dy * s, y = my + (f.y - my) * zoom + dx * s + dy * a;
    this.glide({ zoom, x: l + (this.w - l - r) / 2 - x, y: t + (this.h - t - bo) / 2 - y });
  }
  whole() { this.glide({zoom: 1, x: 0, y: 0}); }
  /* On the Map screen one finger moves the map, also at its normal size. The small maps in History scroll with the page. */
  free() { return this.tool !== "look"; }
  zoomAt(by, x = this.w / 2, y = this.h / 2) { if (this.gliding) Object.assign(this, this.rest()); this.gliding = null; const to = Math.min(14, Math.max(1, this.zoom * by)), r = to / this.zoom, cx = x - this.w / 2, cy = y - this.h / 2; this.pan = to === 1 ? [0, 0] : [cx - (cx - this.pan[0]) * r, cy - (cy - this.pan[1]) * r]; this.zoom = to; this.hold(); this.draw(); }
  hold() { const more = this.free() ? 130 : 60, x = this.w * (this.zoom - 1) / 2 + more, y = this.h * (this.zoom - 1) / 2 + more; this.pan = this.zoom === 1 && !this.free() ? [0, 0] : [Math.min(x, Math.max(-x, this.pan[0])), Math.min(y, Math.max(-y, this.pan[1]))]; }

  // ---- Touch and mouse ----
  // One finger picks or draws and, once zoomed in, moves the map. Two fingers zoom. At normal size a finger that moves scrolls the page as usual.
  listen() {
    const c = this.canvas, at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const act = () => { c.style.touchAction = this.free() || this.zoom > 1 ? "none" : "pan-y"; }; this.act = act; act();
    c.addEventListener("wheel", (e) => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * .0016), ...at(e)); act(); }, {passive: false});
    c.addEventListener("dblclick", () => { if (this.tool !== "zone") { this.whole(); act(); } });
    c.addEventListener("pointerdown", (e) => {
      this.fingers.set(e.pointerId, at(e)); try { c.setPointerCapture(e.pointerId); } catch { /* it's gone already */ }
      if (this.fingers.size > 1) { if (this.held?.moved && this.held.grip) this.on.pinched?.(); this.held = {pinch: true}; return; }
      const p = at(e), q = this.in(p), grip = this.on.grab?.(q, 14 / this.k);
      this.held = {from: p, map: q, pan: [...this.pan], moved: false, grip, draws: !grip && this.tool === "zone"};
    });
    c.addEventListener("pointermove", (e) => {
      const p = at(e), last = this.fingers.get(e.pointerId);
      if (!last) { const r = this.tool === "rooms" || this.tool === "names" ? this.home.roomAt(...this.in(p)) : null; if (r !== this.over) { this.over = r; c.style.cursor = r ? "pointer" : this.tool === "zone" || this.tool === "spot" ? "crosshair" : "default"; this.draw(); } return; }
      if (this.fingers.size === 2) {
        const other = [...this.fingers].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(last[0] - other[0], last[1] - other[1]), d1 = Math.hypot(p[0] - other[0], p[1] - other[1]);
        this.fingers.set(e.pointerId, p); this.pan = [this.pan[0] + (p[0] - last[0]) / 2, this.pan[1] + (p[1] - last[1]) / 2]; this.zoomAt(d1 / Math.max(20, d0), (p[0] + other[0]) / 2, (p[1] + other[1]) / 2); act(); return;
      }
      this.fingers.set(e.pointerId, p); const h = this.held; if (!h || h.pinch) return;
      if (!h.moved && Math.hypot(p[0] - h.from[0], p[1] - h.from[1]) < 6) return; h.moved = true;
      if (h.grip) h.grip(this.in(p), h.map); else if (h.draws) this.on.draw?.(h.map, this.in(p)); else if (this.zoom > 1 || this.free()) { this.pan = [h.pan[0] + p[0] - h.from[0], h.pan[1] + p[1] - h.from[1]]; this.hold(); }
      this.draw();
    });
    const end = (e) => { const h = this.held; this.fingers.delete(e.pointerId); if (!this.fingers.size) this.held = null; if (!h || h.pinch) return; if (e.type === "pointerup" && !h.moved) this.on.tap?.(h.map, this.home.roomAt(...h.map)); else if (h.moved && (h.draws || h.grip)) this.on.drawn?.(); };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    c.addEventListener("pointerleave", () => { if (this.over) { this.over = null; this.draw(); } });
  }

  // ---- Drawing ----
  draw() { if (this.asked || this.stopped) return; this.asked = true; requestAnimationFrame(() => { this.asked = false; this.paint(); }); }
  paint() {
    if (!this.w) { this.size(); if (!this.w) return; }
    const C = this.C = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light" || document.documentElement.dataset.theme === "dark" ? DARK : LIGHT, {ctx, show, sharp} = this, order = show.order || show.picks, picked = new Map(order.map((id, i) => [id, i + 1]));
    this.faint = (r) => show.faint ? show.faint.has(r.id) : show.order ? false : show.picks.length ? !picked.has(r.id) : Boolean(show.dim) && !show.dim.has(r.id); // dim: the rooms of the clean that runs. The others step back
    if (this.fast?.paint(C, picked)) return;
    const m = this.matrix(), u = 1 / this.k, map = (dy = 0) => ctx.setTransform(m[0] * sharp, m[1] * sharp, m[2] * sharp, m[3] * sharp, m[4] * sharp, (m[5] + dy) * sharp);
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0); ctx.clearRect(0, 0, this.w, this.h); ctx.lineJoin = ctx.lineCap = "round";
    const high = this.height();
    if (high > .5) { // 3D: the floor gets a thickness, and low walls stand on it
      for (let d = Math.ceil(high * .55); d > 0; d--) { map(d); ctx.fillStyle = C.side; ctx.fill(this.home.all, "evenodd"); }
    }
    map(); this.rooms(C, u, this.over);
    const line = Math.max(.75, 1.1 * u), way = (clean, drive) => { // where it was: a light band as wide as the vacuum, and a white line. Dotted: only driving. The same in fast.js
      ctx.save(); ctx.clip(this.home.all, "evenodd"); ctx.strokeStyle = C.been; ctx.lineWidth = 6.4; ctx.stroke(clean); ctx.strokeStyle = C.way; ctx.lineWidth = line; ctx.stroke(clean);
      if (drive) { ctx.setLineDash([.01, line * 2.8]); ctx.strokeStyle = C.drive; ctx.lineWidth = line; ctx.stroke(drive); ctx.setLineDash([]); } ctx.restore();
    };
    if (show.record) { const p = new Path2D(); show.record.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); way(p); }
    if (show.trail) way(show.trail.clean, show.trail.drive);
    if (this.light) this.wave(ctx);
    const sharp_ = this.home.sharp; this.lying(C, u);
    // In 3D the walls are the same squares drawn again a little higher each time. A step is just under one square, so no gaps show.
    if (high > .5 && sharp_) { map(); this.things(C, u); const step = Math.max(1, this.k * .6); for (let d = step; d < high; d += step) { map(-d); ctx.fillStyle = C.wallSide; ctx.fill(this.home.solid); } map(-high); ctx.fillStyle = C.solid; ctx.fill(this.home.solid); }
    else if (high > .5) for (let d = 1; d <= high; d += 1) { map(-d); ctx.strokeStyle = d > high - 1 ? C.solid : C.wallSide; ctx.globalAlpha = d > high - 1 ? 1 : .55; ctx.lineWidth = 1.6 * u; ctx.stroke(this.home.all); ctx.globalAlpha = 1; }
    map(); if (high <= .5 || !sharp_) this.things(C, u);
    if (show.reveal) { ctx.globalCompositeOperation = "destination-in"; ctx.strokeStyle = "#000"; ctx.lineWidth = 58; ctx.stroke(show.reveal); ctx.globalCompositeOperation = "source-over"; }
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0); this.marks(C, picked);
  }
  /* How high the walls stand, in pixels on the screen. 0 when the map lies flat */
  height() { return Math.max(0, (1 - this.tilt) / .38 * 5.5 * this.k); }
  /* Draws onto something else than the map's own canvas, for fast.js */
  onto(ctx, draw) { const was = this.ctx; this.ctx = ctx; try { draw(); } finally { this.ctx = was; } }
  /* The colored floors. over: the room under the pointer */
  rooms(C, u, over = null) {
    const {ctx, show, faint} = this; ctx.fillStyle = C.floor; ctx.fill(this.home.all, "evenodd");
    for (const r of this.home.rooms) {
      ctx.globalAlpha = faint(r) ? .3 : 1; ctx.fillStyle = TINT[r.color]; ctx.fill(r.path, "evenodd"); this.grain(r, C, u);
      if (over === r && !faint(r)) { ctx.fillStyle = "rgba(255,255,255,.13)"; ctx.fill(r.path, "evenodd"); } ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(0,0,0,.16)"; ctx.lineWidth = u; ctx.stroke(r.path);
    }
    const chosen = show.chosen != null && this.home.room[show.chosen]; if (chosen) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.4 * u; ctx.stroke(chosen.path); }
  }
  /* What stands on the floor: every square the laser hit, rugs, furniture */
  lying(C, u) {
    const {ctx, show} = this; // Without those squares (some vacuums don't send them) the outline of the home stands in
    if (this.home.sharp) { ctx.fillStyle = C.dark; ctx.fill(this.home.dark); ctx.fillStyle = C.solid; ctx.fill(this.home.solid); } else { ctx.strokeStyle = C.solid; ctx.lineWidth = 1.6 * u; ctx.stroke(this.home.all); }
    for (const r of show.rugs || []) { // rugs it found by itself. Orange: so small that it's more likely the foot of a stand
      const [x, y, X, Y] = r.at; ctx.beginPath(); ctx.roundRect(x, y, X - x, Y - y, .8); ctx.fillStyle = r.base ? "rgba(240,164,60,.5)" : C.rug; ctx.fill(); if (!r.base) this.weave([[x, y], [X, y], [X, Y], [x, Y]], u); ctx.beginPath(); ctx.roundRect(x, y, X - x, Y - y, .8); ctx.strokeStyle = r.base ? "#a45f00" : C.rugLine; ctx.lineWidth = 1.1 * u; ctx.stroke();
    }
    for (const f of show.furniture || []) this.piece(f, C, u);
  }
  grain(r, C, u) { // floorboards, tiles or carpet. A floor nobody chose a type for is drawn as boards
    const {ctx} = this; if (!r.grain) {
      const [x0, y0, x1, y1] = [Math.floor(r.box[0]) - 12, Math.floor(r.box[1]) - 12, r.box[2] + 12, r.box[3] + 12], p = r.grain = new Path2D(), across = r.dir === 0;
      if (r.mat === 4) { for (let x = x0; x < x1; x += 9) { p.moveTo(x, y0); p.lineTo(x, y1); } for (let y = y0; y < y1; y += 9) { p.moveTo(x0, y); p.lineTo(x1, y); } }
      else if (r.mat === 2) { for (let y = y0; y < y1; y += 3) for (let x = x0 + (y / 3 & 1) * 1.5; x < x1; x += 3) { p.moveTo(x, y); p.lineTo(x + .7, y + .7); } }
      else { const [a0, b0, a1, b1] = across ? [y0, x0, y1, x1] : [x0, y0, x1, y1], at = (a, b) => across ? [b, a] : [a, b]; let n = 0; for (let a = a0; a < a1; a += 6, n++) { p.moveTo(...at(a, b0)); p.lineTo(...at(a, b1)); for (let b = b0 - (n % 2 ? 13 : 0); b < b1; b += 26) { p.moveTo(...at(a, b)); p.lineTo(...at(a + 6, b)); } } }
    }
    ctx.save(); ctx.clip(r.path, "evenodd"); ctx.strokeStyle = C.board; ctx.lineWidth = Math.max(.32, u * .8); ctx.stroke(r.grain); ctx.restore();
  }
  shape(p) { const {ctx} = this; ctx.beginPath(); p.forEach((q, i) => i ? ctx.lineTo(...q) : ctx.moveTo(...q)); ctx.closePath(); }
  weave(p, u) { // a carpet: a pattern of small dots
    const {ctx} = this, [x0, y0, x1, y1] = edges(p); ctx.save(); this.shape(p); ctx.clip(); ctx.beginPath(); for (let y = Math.floor(y0); y < y1; y += 2) for (let x = Math.floor(x0) + (y & 2 ? 1 : 0); x < x1; x += 2) { ctx.moveTo(x, y); ctx.lineTo(x + .01, y); } ctx.strokeStyle = "rgba(60,64,70,.34)"; ctx.lineWidth = Math.max(.42, .9 * u); ctx.stroke(); ctx.restore();
  }
  /* One piece of furniture, seen from above: f.p has its four corners, the first one is the top left of its drawing. */
  piece(f, C, u) {
    const {ctx} = this, [a, b, , d] = f.p, at = ([x, y]) => [a[0] + (b[0] - a[0]) * x + (d[0] - a[0]) * y, a[1] + (b[1] - a[1]) * x + (d[1] - a[1]) * y], on = f === this.show.held; ctx.save(); ctx.lineWidth = Math.max(.3, (on ? 1.5 : 1) * u); ctx.strokeStyle = C.furnLine;
    this.shape(f.p); ctx.fillStyle = on ? "rgba(255,255,255,.9)" : C.furn; ctx.fill();
    if (f.symbol === "UNKNOWN") { ctx.strokeStyle = C.furnLine; ctx.stroke(); } else for (const o of furnitureSymbolOps(f.symbol)) { ctx.beginPath(); o.pts.forEach((q, i) => i ? ctx.lineTo(...at(q)) : ctx.moveTo(...at(q))); if (o.op === "shape") { ctx.closePath(); ctx.fillStyle = o.erase ? "#cfd3d8" : "#ffffff"; ctx.globalAlpha = on ? 1 : .8; ctx.fill(); ctx.globalAlpha = 1; if (o.outline) ctx.stroke(); } else ctx.stroke(); }
    if (on) { this.shape(f.p); ctx.strokeStyle = C.blue; ctx.lineWidth = 1.8 * u; ctx.stroke(); } ctx.restore();
  }
  stripes(p, color, step, wide, down = false) { // slanted lines inside a shape
    const {ctx} = this, [x0, y0, x1, y1] = edges(p), h = y1 - y0; ctx.save(); this.shape(p); ctx.clip(); ctx.beginPath(); for (let i = x0 - h; i < x1; i += step) { ctx.moveTo(i, down ? y0 : y1); ctx.lineTo(i + h, down ? y1 : y0); } ctx.strokeStyle = color; ctx.lineWidth = wide; ctx.stroke(); ctx.restore();
  }
  things(C, u) { // areas to clean, no-go zones, walls, thresholds, carpets, areas under furniture, removed areas and the line that divides a room, in map units
    const {ctx, show} = this;
    for (const w of show.walls) { // each has its corners in w.p, or two ends for a wall
      const on = w === show.held; if (w.kind === "furn") { this.piece(w, C, u); continue; } const [line, fill] = w.kind === "sill" ? [C.sill, C.sillIn] : w.kind === "carpet" ? [C.rugLine, C.rug] : w.kind === "rug" ? w.off ? [C.off, "rgba(0,0,0,.16)"] : [C.rugLine, C.rug] : w.kind === "nomop" ? [C.nomop, C.nomopIn] : w.kind === "low" ? [w.found ? C.lowFound : C.low, C.lowIn] : w.kind === "gone" ? [C.gone, C.goneIn] : [C.nogo, C.nogoIn];
      if (w.kind === "wall") { ctx.beginPath(); ctx.moveTo(...w.p[0]); ctx.lineTo(...w.p[1]); ctx.strokeStyle = C.nogo; ctx.lineWidth = (on ? 4.4 : 3) * u; ctx.stroke(); continue; }
      if (w.kind === "carpet") { if (w.round) { const [a, b, , d] = w.p, m = [(w.p[0][0] + w.p[2][0]) / 2, (w.p[0][1] + w.p[2][1]) / 2]; ctx.beginPath(); ctx.ellipse(...m, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(d[0] - a[0], d[1] - a[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]), 0, TAU); } else this.shape(w.p); ctx.fillStyle = fill; ctx.fill(); if (!w.round) this.weave(w.p, u); }
      else { this.shape(w.p); ctx.fillStyle = w.kind === "sill" && on ? "rgba(255,240,42,.85)" : fill; ctx.fill(); if (w.kind === "rug" && !w.off) this.weave(w.p, u); }
      if (w.kind === "sill" && !on) this.stripes(w.p, C.sill, 1.5, Math.max(.35, u));
      if (w.kind === "low" || w.kind === "gone") this.stripes(w.p, w.kind === "low" ? C.low : C.goneLine, 8 * u, 1.4 * u, w.kind === "low"); // the same distance on the screen at every zoom
      if (w.round) { const m = [(w.p[0][0] + w.p[2][0]) / 2, (w.p[0][1] + w.p[2][1]) / 2], [a, b, , d] = w.p; ctx.beginPath(); ctx.ellipse(...m, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(d[0] - a[0], d[1] - a[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]), 0, TAU); } else this.shape(w.p);
      if (w.kind === "nomop" || w.found && (w.kind !== "rug" || w.off)) ctx.setLineDash([5 * u, 4 * u]); ctx.strokeStyle = on && (w.kind === "carpet" || w.kind === "rug") ? C.blue : on && w.kind === "sill" ? "#8a7d00" : line; ctx.lineWidth = (on ? 2.4 : w.kind === "carpet" ? 1.2 : 1.8) * u; ctx.stroke(); ctx.setLineDash([]);
    }
    // the places of drops and dirt it found, and the no-go zone that would go around the one that was tapped
    const area = (q, line, fill) => { this.shape(q); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = 1.6 * u; ctx.setLineDash([5 * u, 4 * u]); ctx.stroke(); ctx.setLineDash([]); };
    for (const m of show.marks || []) if (m.q) area(m.q, ...m.kind === "drop" ? [C.nogo, C.nogoIn] : [C.dirt, C.dirtIn]); if (show.plan) area(show.plan, C.nogo, C.nogoIn);
    for (const z of show.zones) { const x = Math.min(z.a[0], z.b[0]), y = Math.min(z.a[1], z.b[1]), a = Math.abs(z.a[0] - z.b[0]), b = Math.abs(z.a[1] - z.b[1]); ctx.fillStyle = "rgba(255,255,255,.34)"; ctx.fillRect(x, y, a, b); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 * u; ctx.strokeRect(x, y, a, b); }
    if (show.cut) { const {a, b} = show.cut; for (const [color, wide] of [["#fff", 4.4], [C.nogo, 2.6]]) { ctx.strokeStyle = color; ctx.lineWidth = wide * u; ctx.setLineDash([8 * u, 7 * u]); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); } ctx.setLineDash([]); }
  }
  /* What it saw, with names once there's room for them, and how long a foot or a meter is. While a zone is set also how far each edge is from things, and how long its sides are. */
  sizes(C, text, dot, sign, stamp, measure) {
    const {ctx, show} = this, t = show.held, near = this.k > (show.zoning ? 3 : 5);
    const pill = (words, x, y, color = C.onPill, fill = C.pill) => { ctx.font = `600 12.5px ${FACE}`; const w = ctx.measureText(words).width + 16; x = Math.max(w / 2 + 4, Math.min(this.w - w / 2 - 4, x)); ctx.beginPath(); ctx.roundRect(x - w / 2, y - 11, w, 22, 8); ctx.fillStyle = fill; ctx.fill(); text(words, x, y + .5, 12.5, color, 600); };
    for (const o of show.dots || []) { // a round sign for each thing: what it is, or its number while zones are set. Pale: seen before the last clean
      const p = this.out(o.p), n = o.n && show.zoning, r = n ? 9 : near ? 10.5 : 8.5; const key = `d${n ? o.n : o.type}|${n}|${Boolean(o.old)}|${r}`; stamp(key, key, 0, ...p, 2 * r + 6, 2 * r + 6, (g) => { if (n) { dot(p, r, o.old ? "#fff" : C.thing, o.old ? C.thing : "#fff", 1.5); text(String(o.n), p[0], p[1] + .5, 11.5, o.old ? C.thing : "#fff", 700); } else { g.save(); g.globalAlpha = o.old ? .55 : 1; dot(p, r, C.chip, "rgba(255,255,255,.5)", 1); sign(thingIcon(o.type), p[0], p[1], r * 1.5, "#fff"); g.restore(); } });
      if (!near || !o.label || t && (t.kind === "wall" || !within(t.p, o.p))) continue; const long = measure(o.label, 600, 13), full = show.dots.some((d) => { const q = this.out(d.p); return d !== o && q[0] > p[0] && q[0] < p[0] + 27 + long && Math.abs(q[1] - p[1]) < 18; }), x = p[0] + (18 + long / 2) * (full ? -1 : 1); // on the other side when another thing is in the way
      stamp("l" + o.label, "", 0, x, p[1], long + 16, 30, (g) => { g.font = `600 13px ${FACE}`; g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 4; g.strokeText(o.label, x, p[1] + .5); text(o.label, x, p[1] + .5, 13, "#3b2605", 600); });
    }
    for (const m of show.marks || []) { // what it marked by itself. The one whose card is open is larger, with a ring
      const p = this.out(m.p), on = m === show.mark; stamp(`m${m.kind}${on}`, "", 0, ...p, 46, 46, () => { if (on) dot(p, 19, "rgba(10,132,255,.5)"); dot(p, on ? 14 : 11, C[m.kind], "#fff", 2); sign(SIGN[m.kind], p[0], p[1], on ? 19 : 15, "#fff"); });
    }
    if (show.feet === undefined) return;
    if (show.zoning || this.w > 640) { // how long a foot or a meter is here
      const [one, unit, steps] = show.feet ? [304.8, "ft", [1, 3, 10]] : [1000, "m", [.5, 1, 5]], n = steps.find((q) => q * one / 50 * this.k > 26) || steps[2], wide = n * one / 50 * this.k, sx = this.w > 640 ? 22 : this.w - wide - 22, sy = this.h - (show.low ?? 18);
      ctx.beginPath(); ctx.roundRect(sx - 7, sy - 21, wide + 14, 27, 7); ctx.fillStyle = C.pill; ctx.globalAlpha = .7; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy); ctx.lineTo(sx + wide, sy); ctx.lineTo(sx + wide, sy - 5); ctx.strokeStyle = "#d5d6d9"; ctx.lineWidth = 1.5; ctx.stroke(); text(`${n} ${unit}`, sx + wide / 2, sy - 11, 11.5, "#fff", 550);
    }
    if (!t || !show.size) return;
    for (const g of show.gaps || []) { // the space between an edge and the nearest thing
      const a = this.out(g.a), b = this.out(g.b), color = g.bad ? "#b45309" : "#157347", down = g.down ?? Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]), e = down ? [5, 0] : [0, 5], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); for (const q of [a, b]) { ctx.moveTo(q[0] - e[0], q[1] - e[1]); ctx.lineTo(q[0] + e[0], q[1] + e[1]); } ctx.strokeStyle = "#fff"; ctx.lineWidth = 4; ctx.stroke(); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); pill(g.text, down ? x + 32 : g.bad ? x - 34 : x, down || g.bad ? y : y + 20, "#fff", color);
    }
    const e = edges(t.p.map((q) => this.out(q))), low = e[3] + 34 < this.h - this.pad[2]; if (show.size.length === 1) return pill(show.size[0], (Math.max(0, e[0]) + Math.min(this.w, e[2])) / 2, low ? e[3] + 38 : e[1] - 38);
    pill(show.size[0], (Math.max(0, e[0]) + Math.min(this.w, e[2])) / 2, low ? e[3] + 20 : e[1] - 20);
    ctx.save(); ctx.translate(e[2] + 34 < this.w ? e[2] + 20 : Math.max(14, e[0] - 20), (Math.max(0, e[1]) + Math.min(this.h, e[3])) / 2); ctx.rotate(-Math.PI / 2); ctx.font = `600 12.5px ${FACE}`; const w = ctx.measureText(show.size[1]).width + 16; ctx.beginPath(); ctx.roundRect(-w / 2, -11, w, 22, 8); ctx.fillStyle = C.pill; ctx.fill(); text(show.size[1], 0, .5, 12.5, "#fff", 600); ctx.restore();
  }
  /* The round buttons at the corners of what is chosen: move it, remove it, change its size, turn it. Each stays at its corner while the thing is turned.
     A wall has one at each end, and a third to remove it. What the vacuum found by itself can only be removed. => [{ kind, i: which corner, at: [x, y] on the screen }] */
  knobs(t = this.show.held) {
    if (!t || !this.m || t.kind === "rug") return []; const c = t.p.map((q) => this.out(q)), m = [0, 1].map((i) => c.reduce((n, q) => n + q[i], 0) / c.length);
    if (t.kind === "wall") { const dx = c[1][0] - c[0][0], dy = c[1][1] - c[0][1], l = Math.hypot(dx, dy) || 1, up = dx > 0 ? -1 : 1; return [{kind: "end", i: 0, at: c[0]}, {kind: "end", i: 1, at: c[1]}, {kind: "x", at: [m[0] - dy / l * 32 * up, m[1] + dx / l * 32 * up]}]; }
    if (this.kept?.t !== t || this.kept.turn !== this.turn) { const o = [0, 1, 2, 3].sort((a, b) => c[a][1] - c[b][1]), side = (l) => l.sort((a, b) => c[a][0] - c[b][0]); this.kept = {t, turn: this.turn, at: [...side(o.slice(0, 2)), ...side(o.slice(2))]}; }
    const axis = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [x / l, y / l, Math.max(l / 2 + 9, 24)]; }, u = axis(c[0], c[1]), v = axis(c[0], c[3]);
    return (t.found ? [, "x"] : ["move", "x", "size", "turn"]).map((kind, n) => { const i = this.kept.at[n], a = [-1, 1, 1, -1][i] * u[2], b = [-1, -1, 1, 1][i] * v[2]; return {kind, i, at: [m[0] + u[0] * a + v[0] * b, m[1] + u[1] * a + v[1] * b]}; }).filter(Boolean);
  }
  /* Which round button is at this place of the map, for a fingertip */
  knobAt(q, t) { const p = this.out(q), [near] = this.knobs(t).map((k) => [Math.hypot(k.at[0] - p[0], k.at[1] - p[1]), k]).sort((a, b) => a[0] - b[0]); return near && near[0] < 22 ? near[1] : null; }
  handles(C, dot) {
    const {ctx, show} = this, c = show.held.p.map((q) => this.out(q)), picked = show.edge?.map((q) => this.out(q)), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], on = picked && mid(...picked);
    if (picked) { // the edges of a straight zone can be pulled too. The one that − and + move is white
      ctx.beginPath(); ctx.moveTo(...picked[0]); ctx.lineTo(...picked[1]); ctx.strokeStyle = "#fff"; ctx.lineWidth = 3.4; ctx.stroke();
      c.forEach((a, i) => { const b = c[(i + 1) % 4], [x, y] = mid(a, b), flat = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]); if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 60) return; ctx.beginPath(); ctx.roundRect(x - (flat ? 11 : 3.5), y - (flat ? 3.5 : 11), flat ? 22 : 7, flat ? 7 : 22, 3.5); ctx.fillStyle = Math.hypot(x - on[0], y - on[1]) < 2 ? C.blue : "#fff"; ctx.fill(); ctx.strokeStyle = Math.hypot(x - on[0], y - on[1]) < 2 ? "#fff" : C.nogo; ctx.lineWidth = 1.6; ctx.stroke(); });
    }
    for (const {kind, at: [x, y]} of this.knobs()) {
      ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 6; dot([x, y], kind === "end" ? 10 : 13, kind === "x" ? "#f2382c" : "#128fff"); ctx.restore(); if (kind === "end") { dot([x, y], 10, null, "#fff", 2.4); continue; }
      ctx.beginPath(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.9; const line = (...l) => l.forEach(([a, b], i) => i ? ctx.lineTo(x + a, y + b) : ctx.moveTo(x + a, y + b));
      if (kind === "x") { line([-4.2, -4.2], [4.2, 4.2]); line([4.2, -4.2], [-4.2, 4.2]); }
      else if (kind === "move") { line([-6.5, 0], [6.5, 0]); line([0, -6.5], [0, 6.5]); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line([a * 6.5 - 2 * (a || 1) , b * 6.5 - 2 * (b || 1)], [a * 6.5, b * 6.5], [a * 6.5 - 2 * a + (a ? 0 : 2), b * 6.5 - 2 * b + (b ? 0 : 2)]); }
      else if (kind === "size") { line([-4.6, 4.6], [4.6, -4.6]); line([.8, -4.8], [4.8, -4.8], [4.8, -.8]); line([-.8, 4.8], [-4.8, 4.8], [-4.8, .8]); }
      else { ctx.arc(x, y, 5.2, -.4, 4.4); line([5.6, -5.6], [5, -1.8], [1.3, -2.4]); } ctx.stroke();
    }
  }
  under(C) {
    const {sharp} = this, p = this.out(this.show.glass), s = GLASS / 2.1, copy = this.copy ??= document.createElement("canvas"); copy.width = copy.height = 2 * GLASS * sharp; const g = copy.getContext("2d");
    g.fillStyle = C.bg; g.fillRect(0, 0, copy.width, copy.height); g.drawImage(this.canvas, (p[0] - s) * sharp, (p[1] - s) * sharp, 2 * s * sharp, 2 * s * sharp, 0, 0, copy.width, copy.height);
  }
  /* A finger hides what it moves, so a round window above it shows that place larger. */
  glass(C) {
    const at = this.show.glass; if (this.up !== Boolean(at)) this.on.glass?.(this.up = Boolean(at)); if (!at) return;
    const {ctx, copy} = this, p = this.out(at), r = GLASS, x = Math.max(r + 6, Math.min(this.w - r - 6, p[0])), y = p[1] - 96 < r + 6 ? p[1] + 96 : p[1] - 96, round = () => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); }; if (!copy) return;
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 16; round(); ctx.fillStyle = C.bg; ctx.fill(); ctx.restore(); ctx.save(); round(); ctx.clip(); ctx.drawImage(copy, x - r, y - r, 2 * r, 2 * r); ctx.restore(); round(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();
  }
  marks(C, picked, fast = null) { // everything that keeps its size on the screen: names, numbers, handles, the dock and the vacuum
    let {ctx} = this; const {show} = this, dot = (p, r, fill, line, wide = 1.5) => { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, TAU); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (line) { ctx.strokeStyle = line; ctx.lineWidth = wide; ctx.stroke(); } };
    const text = (t, x, y, size, color, weight = 500) => { ctx.font = `${weight} ${size}px ${FACE}`; ctx.fillStyle = color; ctx.fillText(t, x, y); return ctx.measureText(t).width; };
    const sign = (name, x, y, size, color) => { ctx.save(); ctx.translate(x - size / 2, y - size / 2); ctx.scale(size / 24, size / 24); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 2; for (const d of drawing(name)) { if (d.fill) ctx.fill(d.p); ctx.stroke(d.p); } ctx.restore(); };
    // What stays the same from one picture to the next. fast.js keeps it as a small picture, otherwise it's simply drawn. Around (x, y), w wide and h high. size: of its text
    const stamp = (id, key, size, x, y, w, h, draw) => { if (!fast) return draw(ctx); fast.stamp(ctx, id, key + C.bg, size, x, y, w, h, (g) => { const was = ctx; ctx = g; try { draw(g); } finally { ctx = was; } }); };
    const measure = (t, weight, size) => { if (fast) return fast.wide(ctx, t, weight, size, FACE); ctx.font = `${weight} ${size}px ${FACE}`; return ctx.measureText(t).width; };
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const dockAt = this.home.dock && this.out(this.home.dock), taken = dockAt ? [[dockAt[0], dockAt[1], 12, 14]] : [];
    for (const w of show.walls) if (w.kind !== "wall" && w.kind !== "carpet") { const e = edges(w.p.map((q) => this.out(q))); taken.push([(e[0] + e[2]) / 2, (e[1] + e[3]) / 2, (e[2] - e[0]) / 2, (e[3] - e[1]) / 2]); }
    const things = [...[...(show.dots || []), ...(show.marks || [])].map((o) => [...this.out(o.p), 9, 9]), ...(show.furniture || []).map((f) => { const e = edges(f.p.map((q) => this.out(q))); return [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2, (e[2] - e[0]) / 2, (e[3] - e[1]) / 2]; })]; // names step aside for these too, if there's room
    if (show.names) for (const r of [...this.home.rooms].sort((a, b) => (b.id === show.now) - (a.id === show.now) || (picked.get(b.id) ? 1 : 0) - (picked.get(a.id) ? 1 : 0) || b.m2 - a.m2)) {
      const n = picked.get(r.id), note = show.notes[r.id], size = Math.min(16, Math.max(12.5, 10.4 + this.k * .85)), out = this.faint(r), room = Math.sqrt(r.m2) * 20 * this.k; let [x, y] = this.out(r.at); if (this.tilt < .99) y -= 2; if (room < 26 && !n && show.now !== r.id) continue;
      let name = r.name, wide = measure(name, 650, size); const box = [r.box[0], r.box[1], r.box[2] + 1, r.box[3] + 1], span = Math.abs(Math.sin(this.angle)) > .5 ? box[3] - box[1] : box[2] - box[0], space = span * this.k + 6;
      if (wide > space && /^Room \d+$/.test(name)) { name = name.slice(5); wide = measure(name, 650, size); }
      const two = note && room > 34, icon = !n && room > 60 && wide + 24 < space * .94, w = wide + (icon ? 22 : 0), half = (n ? w / 2 + 19 : Math.max(w / 2, two ? note.length * size * .24 : 0)) + 2, tall = n ? 15 : two ? 17 : 10;
      const spots = [[0, 0], [0, -10], [0, 10], [13, 0], [-13, 0], [0, -18], [0, 18], [13, -10], [13, 10], [-13, 10], [0, -26], [0, 26], [-20, 0], [20, 0], [0, -36], [0, 36]], clear = (list) => spots.find(([a, b]) => !list.some((q) => Math.abs(q[0] - x - a) < q[2] + half && Math.abs(q[1] - y - b) < q[3] + tall)), free = clear([...taken, ...things]) || clear(taken); if (!free && !n && show.now !== r.id && wide > space * .6) continue; if (free) { x += free[0]; y += free[1]; } taken.push([x, y, half, tall]);
      const [lift, big, seen] = this.ride(r.at); if (seen <= .02) continue; ctx.save(); ctx.globalAlpha = seen; ctx.translate(x, y - lift); ctx.scale(big, big); ctx.translate(-x, -y);
      if (n) { // chosen: a white label with a check, or with its place in the row
        const W = wide + 38, many = Boolean(show.order || picked.size > 1); stamp("r" + r.id, `${name}|${many && n}`, size, x, y, W + 24, 52, () => { ctx.save(); ctx.shadowColor = "rgba(0,0,0,.3)"; ctx.shadowBlur = 8; ctx.beginPath(); ctx.roundRect(x - W / 2, y - 14, W, 28, 14); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore(); const cx = x - W / 2 + 14.5; dot([cx, y], 9.5, C.blue);
        if (many) text(String(n), cx, y + .5, 11.5, "#fff", 700); else { ctx.beginPath(); ctx.moveTo(cx - 4, y + .3); ctx.lineTo(cx - 1, y + 3.4); ctx.lineTo(cx + 4.4, y - 3.2); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke(); } text(name, x + 10, y + .5, size, "#101113", 650); }); ctx.restore(); continue;
      }
      const ink = out ? C.faintInk : INK[r.color], glow = out ? null : TINT[r.color], put = (t, X, Y, s, weight) => { ctx.font = `${weight} ${s}px ${FACE}`; if (glow) { ctx.strokeStyle = glow; ctx.lineWidth = 3.6; ctx.strokeText(t, X, Y); } text(t, X, Y, s, ink, weight); }, Y = two ? y - 8 : y;
      stamp("r" + r.id, [name, icon && r.tag, two && note, out, r.color].join("|"), size, x, y, 2 * half + 20, 2 * tall + 28, () => { if (icon) { const cx = x - w / 2 + 8.5; if (glow) dot([cx, Y], 10, glow); dot([cx, Y], 8.5, ink); sign(roomIcon(r.tag), cx, Y, 13, out ? C.floor : "#fff"); } put(name, x + (icon ? 11 : 0), Y + .5, size, 650); if (two) put(note, x, y + 9, size - 1.5, 550); }); ctx.restore();
    }
    show.zones.forEach((z, i) => { const c = this.out([(z.a[0] + z.b[0]) / 2, (z.a[1] + z.b[1]) / 2]); dot(c, 11, C.blue, "#fff", 1.6); text(String(i + 1), c[0], c[1] + .5, 12.5, "#fff", 700); if (!show.robotMode || show.robotMode === "home") dot(this.out(z.b), 7, "#fff", C.blue, 2.4); });
    const t = calm.matches ? .4 : performance.now() / 1000; if (dockAt) { dock(ctx, ...dockAt, show.robotMode === "home" && !show.away, show.charging ? t : null); if (show.badge && show.robotMode === "home") badge(ctx, show.badge, dockAt[0], dockAt[1] - 12, 14, t); }
    if (show.robot && show.robotMode !== "home") {
      const p = this.out(show.robot.p), q = this.out([show.robot.p[0] + Math.cos(show.robot.a), show.robot.p[1] + Math.sin(show.robot.a)]), a = Math.atan2(q[1] - p[1], q[0] - p[0]), r = Math.max(8, 3.5 * this.k), bad = show.robotMode === "stuck", gray = show.robotMode === "offline", moves = !gray && show.robotMode !== "paused", f = moves ? .5 + .5 * Math.sin(t * 3) : .4, on = (d) => [p[0] + Math.cos(a) * r * d, p[1] + Math.sin(a) * r * d];
      dot(p, r + 4 + 4 * f, bad ? `rgba(242,76,60,${.42 - .16 * f})` : `rgba(255,255,255,${.34 - .16 * f})`); ctx.save(); ctx.shadowColor = "rgba(0,0,0,.4)"; ctx.shadowBlur = 7; ctx.shadowOffsetY = 1; dot(p, r, gray ? "#b4b7bc" : "#fff"); ctx.restore();
      const shade = ctx.createRadialGradient(p[0] - r * .3, p[1] - r * .35, r * .1, ...p, r); shade.addColorStop(0, "rgba(255,255,255,0)"); shade.addColorStop(1, "rgba(120,128,140,.30)"); dot(p, r, shade); dot(on(.2), r * .34, "#eceef1", "#b9bec6", 1); dot(on(.74), r * .12, bad ? C.nogo : "#6b727c");
      if (show.badge) badge(ctx, show.badge, p[0], p[1] - r + 1, 14, moves ? t : 0);
    }
    if (show.glass) this.under(C); // what the finger hides, before handles and lengths cover it
    if (show.held) this.handles(C, dot);
    this.sizes(C, text, dot, sign, stamp, measure);
    if (show.cut) for (const end of [show.cut.a, show.cut.b]) dot(this.out(end), 11, C.nogo, "#fff", 2.6);
    if (show.spot || this.pin) { // Pin n Go: the pin, and the way to it from the vacuum
      const r = show.robot && show.robotMode !== "home" ? show.robot : null, from = r ? [...this.out(r.p), Math.max(8, 3.5 * this.k)] : dockAt ? [...dockAt, 12] : null; this.pin ??= new Pin(() => this.draw());
      if (this.pin.paint(ctx, { spot: show.spot, since: show.spotAt, live: show.spotLive, place: (q) => this.out(q), from, blue: C.blue, now: performance.now(), still: calm.matches })) this.draw();
    }
    this.glass(C);
  }
};
