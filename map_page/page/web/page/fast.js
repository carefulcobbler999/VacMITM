/* A faster way to draw the map, for a screen with a slow processor and a graphics chip of its own, like a TV.
   floor.js paints the whole home again for every picture. Here it's painted once, onto a few sheets, and the graphics chip (WebGL 2) turns, tilts and stacks them for each
   picture. Everything is still drawn by floor.js, so both ways look the same, and there is one camera: Floor.matrix().

   Each thing is drawn again only when it changed:
   rooms   the colored floors with their boards, and which rooms step back           painted by Floor.rooms()
   things  walls seen from above, rugs, furniture, no-go zones and other areas       painted by Floor.lying() and Floor.things()
   shapes  where the home is (red), where its walls are (green), which room (blue)   for the thickness of the floor, the walls in 3D and the room under the pointer
   route   where the vacuum drove. Only new pieces are added
   marks   names, signs, the dock, the vacuum and its badge: on the canvas in front, as always. Names are kept as small pictures, see stamp()

   Zoomed in, the part that's in view is painted once more, sharply, as soon as the map stands still. What isn't done here (a zone in someone's hand, the magnifier, the line that
   divides a room, the wave of light in the first steps) floor.js draws as before: see can(). */
import { keep } from './kit.js';

/* ---- Which way this screen uses ---- */
/** false takes the fast way from every screen at once. What people chose is kept. */
const OFFERED = true;
/* An LG TV says so in its name for itself. A hint only: whether it works is found out by trying. */
const TV = /Web0S/.test(navigator.userAgent) && /SmartTV/.test(navigator.userAgent);
/** now: how the map was drawn the last time. why: in a few words, when the fast way was wanted and didn't work */
export const way = { get want() { const w = keep.get('draw', 'auto'); return ['original', 'fast'].includes(w) ? w : 'auto'; }, set want(w) { keep.set('draw', w); way.why = ''; lost = 0; }, now: 'original', why: '', tv: TV, offered: OFFERED };
let lost = 0;   // how often the graphics chip gave up. After three times it stays with the original until the page is opened again
const wanted = () => OFFERED && !way.why && (way.want === 'fast' || way.want === 'auto' && TV);

/** Gives a map the fast way, if this screen wants it. The map is there already, drawn as before, and stays until everything is ready. */
export function quicken(floor) {
  way.now = 'original'; if (!wanted()) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (floor.stopped || floor.fast || !wanted()) return;
    try { floor.fast = new Fast(floor); floor.draw(); } catch (e) { way.why = e.message || 'It did not start.'; }
  }));
}

/* ---- What runs on the graphics chip ---- */
/* A sheet, lying on the floor or some way above it. P: the place on the map, in map units. ZOOMED: with the sharp sheets of what's in view, near tells where they lie */
const LIE = `precision highp float; layout(location = 0) in vec2 P; uniform vec2 size, pos, high; uniform vec4 turn, rect; out vec2 at;
#ifdef ZOOMED
uniform mat3 near; out vec2 close;
#endif
void main() {
  vec2 s = mat2(turn.xy, turn.zw) * P + pos; s.y -= high.x + float(gl_InstanceID) * high.y; at = (P - rect.xy) * rect.zw;
#ifdef ZOOMED
  close = (near * vec3(P, 1.)).xy;
#endif
  gl_Position = vec4(s / size * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;
const INSIDE = `precision highp float; precision highp sampler2D; in vec2 at; out vec4 color;
#ifdef ZOOMED
in vec2 close; bool inside() { return close.x >= 0. && close.y >= 0. && close.x <= 1. && close.y <= 1.; }
#endif
`;
const FLOOR = `${INSIDE}uniform sampler2D rooms, things, shapes, route, rooms2, things2, shapes2, route2; uniform vec3 drove; uniform float over;
void main() {
  vec4 c, t, r = vec4(0.); float id = 0.;
#ifdef ZOOMED
  if (inside()) {
    c = textureLod(rooms2, close, 0.); t = textureLod(things2, close, 0.); if (drove.y > 0.) r = textureLod(route2, close, 0.) * textureLod(shapes2, close, 0.).r;
    if (over > 0.) id = texelFetch(shapes2, ivec2(close * vec2(textureSize(shapes2, 0))), 0).b;
  } else
#endif
  {
    c = textureLod(rooms, at, 0.); t = textureLod(things, at, 0.); if (drove.y > 0.) r = textureLod(route, at, 0.) * textureLod(shapes, at, 0.).r;
    if (over > 0.) id = texelFetch(shapes, ivec2(at * vec2(textureSize(shapes, 0))), 0).b;
  }
  if (over > 0. && abs(id * 255. - over) < .5) c = mix(c, vec4(1.), .13);
  c = mix(c, vec4(1.), r.r * drove.x); c = mix(c, vec4(1.), r.g * drove.y); c = mix(c, vec4(1.), r.b * drove.z);
  color = t + c * (1. - t.a);
}`;
const STACK = `${INSIDE}uniform sampler2D shapes, shapes2; uniform vec2 which; uniform vec3 paint;
void main() {
  vec4 s;
#ifdef ZOOMED
  if (inside()) s = textureLod(shapes2, close, 0.); else
#endif
  s = textureLod(shapes, at, 0.); color = vec4(paint, 1.) * dot(s.rg, which);
}`;
/* One straight piece of the route: a band as wide as the vacuum with a line in it, or, where it only drove, dots. Pieces that overlap don't add up, so the route is as light everywhere. */
const PIECE = `precision highp float; layout(location = 0) in vec4 ends; layout(location = 1) in float drive; uniform mat3 sheet; uniform float pad, line; out vec2 P; flat out vec4 e; flat out float d;
void main() {
  float r = (drive > .5 ? line * .5 : 3.2) + pad; vec2 v = ends.zw - ends.xy, a = length(v) > 1e-4 ? normalize(v) : vec2(1., 0.), n = vec2(-a.y, a.x);
  P = ((gl_VertexID & 1) == 0 ? ends.xy - a * r : ends.zw + a * r) + n * r * (gl_VertexID > 1 ? 1. : -1.); e = ends; d = drive;
  gl_Position = vec4((sheet * vec3(P, 1.)).xy * 2. - 1., 0., 1.);
}`;
const BAND = `precision highp float; in vec2 P; flat in vec4 e; flat in float d; uniform float line; out vec4 color;
float full(float far, float r) { return clamp((r - far) / max(length(vec2(dFdx(far), dFdy(far))), 1e-4) + .5, 0., 1.); }
void main() {
  vec2 v = e.zw - e.xy, p = P - e.xy; float l = length(v), t = l > 1e-4 ? dot(p, v) / l : 0., gap = .01 + line * 2.8, far = distance(p, l > 1e-4 ? v / l * clamp(t, 0., l) : vec2(0.)), dot_ = clamp(floor(t / gap + .5), 0., floor(l / gap)) * gap;
  float round_ = full(distance(p, l > 1e-4 ? v / l * dot_ : vec2(0.)), line * .5);
  color = d > .5 ? vec4(0., 0., round_, 1.) : vec4(full(far, 3.2), full(far, line * .5), 0., 1.);
}`;
const SHEETS = ['rooms', 'things', 'shapes'], MOST = 3.2e6, BLUR = 1.15;   // the most pixels a sheet has, and how much one may be enlarged before the part in view is painted anew
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255), alpha = (c) => +c.match(/([\d.]+)\)$/)[1];

export class Fast {
  constructor(floor) {
    const canvas = this.canvas = document.createElement('canvas'), again = () => { this.stale = true; floor.draw(); }; canvas.className = 'under'; canvas.setAttribute('aria-hidden', 'true'); canvas.hidden = true;
    Object.assign(this, { floor, stale: true, count: { paints: 0, turned: 0, sheets: 0, pieces: 0, original: 0 }, names: new Map(), widths: new Map(), pen: document.createElement('canvas'), moved: 0, seen: 0 });
    // Chosen by itself it only runs on a real graphics chip: one that the processor has to play is slower than the original.
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: way.want === 'auto' });
    if (!gl) throw new Error("This browser can't use its graphics chip for it.");
    const info = way.want === 'auto' && gl.getExtension('WEBGL_debug_renderer_info'); if (info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) { this.free(); throw new Error("This browser can't use its graphics chip for it."); }
    try { this.build(); } catch (e) { this.free(); throw e; }
    floor.canvas.before(canvas);
    this.ears = new AbortController(); const on = (who, what, f) => who.addEventListener(what, f, { signal: this.ears.signal });
    on(document, 'visibilitychange', again); on(window, 'pageshow', again); on(window, 'resize', again); on(document.fonts, 'loadingdone', () => { this.forget(); floor.draw(); });
    on(canvas, 'webglcontextlost', (e) => { e.preventDefault(); this.broken = true; this.hide(); if (++lost > 2) this.give('The graphics chip stopped several times.'); floor.draw(); });
    on(canvas, 'webglcontextrestored', () => { try { this.build(); this.broken = false; } catch (x) { this.give(x.message); } floor.draw(); });
  }
  /* Everything on the graphics chip, also once it comes back after it was lost */
  build() {
    const gl = this.gl, program = (v, f, zoomed = false) => {
      const p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].map(([kind, text]) => { const s = gl.createShader(kind); gl.shaderSource(s, `#version 300 es\n${zoomed ? '#define ZOOMED\n' : ''}${text}`); gl.compileShader(s); gl.attachShader(p, s); return s; });
      gl.linkProgram(p); const fine = gl.getProgramParameter(p, gl.LINK_STATUS), said = fine ? '' : parts.map((s) => gl.getShaderInfoLog(s)).join(' ') || gl.getProgramInfoLog(p); parts.forEach((s) => gl.deleteShader(s));
      if (!fine) { gl.deleteProgram(p); console.warn('map:', said); throw new Error("This screen's graphics chip can't draw the map."); }
      const at = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const { name } = gl.getActiveUniform(p, i); at[name] = gl.getUniformLocation(p, name); } return { p, at };
    };
    this.lie = [program(LIE, FLOOR), program(LIE, FLOOR, true)]; this.stack = [program(LIE, STACK), program(LIE, STACK, true)]; this.piece = program(PIECE, BAND); this.tiles = gl.createVertexArray(); this.corners = gl.createBuffer(); this.tiled = null; this.list = gl.createVertexArray(); this.ends = gl.createBuffer(); this.room = 0; this.sent = null; this.target = gl.createFramebuffer();
    for (const p of [...this.lie, ...this.stack]) { gl.useProgram(p.p); ['rooms', 'things', 'shapes', 'route', 'rooms2', 'things2', 'shapes2', 'route2'].forEach((n, i) => { if (p.at[n]) gl.uniform1i(p.at[n], i); }); }
    this.limit = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)); this.whole = this.near = null; this.stale = true;
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.empty = this.texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);   // stands in for a sheet there isn't
  }
  /** What this way can draw. Everything else is left to floor.js, before anything is drawn. */
  can() { const { show, home, light, held, w, h } = this.floor; return !this.broken && !this.gl.isContextLost() && w > 1 && h > 1 && home.sharp && !light && !show.glass && !show.held && !show.cut && !show.reveal && !show.record && !held?.grip && !held?.draws; }
  /** Draws the map. Returns false when floor.js has to do it. */
  paint(C, picked) {
    try {
      if (!this.can()) { this.hide(); this.count.original++; return false; }
      const f = this.floor, m = f.matrix(), now = performance.now(), mine = m.join() + f.tilt; if (mine !== this.pose) { this.pose = mine; this.moved = now; }
      this.moving = Boolean(f.gliding || f.held?.moved || f.held?.pinch || now - this.moved < 150); if (this.moving) this.later(170);
      this.C = C; this.sheets(C, m); this.turn(C, m); this.marks(C, picked); this.count.paints++; way.now = 'fast'; return true;
    } catch (e) { console.warn('map:', e); this.give('Something went wrong with it.'); return false; }
  }
  hide() { if (!this.canvas.hidden) { this.canvas.hidden = true; delete document.documentElement.dataset.fast; } this.stale = true; }
  later(ms) { clearTimeout(this.clock); this.clock = setTimeout(() => this.floor.draw(), ms); }

  /* ---- The sheets ---- */
  /* What each sheet shows, as text: painted anew when that changed, no matter whether the lists are new ones or the same ones with something else in them. */
  keys(C) {
    const { show, home, faint } = this.floor, all = (l, f) => (l || []).map(f), look = C.bg;
    return { rooms: JSON.stringify([look, home.rooms.filter(faint).map((r) => r.id), show.chosen]), shapes: '',
      things: JSON.stringify([look, all(show.rugs, (r) => [r.at, r.base]), all(show.furniture, (x) => [x.p, x.symbol]), all(show.walls, (w) => [w.kind, w.p, w.round, w.off, w.found, w.symbol]), all(show.marks, (x) => x.q && [x.kind, x.q]), show.plan, all(show.zones, (z) => [z.a, z.b])]) };
  }
  sheets(C, m) {
    const f = this.floor, { home, sharp } = f, keys = this.keys(C), on = f.canvas, units = [home.w, home.h, ...home.toMm(0, 0)].join();
    // The whole home, lying flat, as large as it gets on this screen without zooming
    const b = home.box, r = [b[0] - 10, b[1] - 10, b[2] + 11, b[3] + 11], out = (x, y) => { r[0] = Math.min(r[0], Math.max(b[0] - 90, x)); r[1] = Math.min(r[1], Math.max(b[1] - 90, y)); r[2] = Math.max(r[2], Math.min(b[2] + 90, x)); r[3] = Math.max(r[3], Math.min(b[3] + 90, y)); };
    for (const list of [f.show.walls, f.show.furniture]) for (const t of list || []) for (const p of t.p) out(p[0] - 2, p[1] - 2), out(p[0] + 2, p[1] + 2); for (const z of f.show.zones) out(...z.a), out(...z.b);
    const rect = r.map((v, i) => (i < 2 ? Math.floor : Math.ceil)(v / 12) * 12), wide = rect[2] - rect[0], tall = rect[3] - rect[1], best = Math.max(f.fit(0, 1).k, f.fit(Math.PI / 2, 1).k) * sharp;
    const k = Math.min(best, this.limit / wide, this.limit / tall, Math.sqrt(MOST / wide / tall)), had = this.whole, same = had && had.units === units && rect.every((v, i) => v === had.rect[i]) && Math.abs(had.k / k - 1) < .04;
    if (!same) { this.toss(had); this.whole = { units, rect, k, u: 1 / f.fit(f.rest().angle, f.tilt).k, m: [k, 0, 0, k, -rect[0] * k, -rect[1] * k], w: Math.ceil(wide * k), h: Math.ceil(tall * k) }; }
    // Zoomed in: what's in view, exactly as it lies there, and a little around it
    const large = f.k * sharp / this.whole.k > BLUR;
    if (!this.moving) {
      if (!large) { this.toss(this.near); this.near = null; }
      else if (this.near?.pose !== this.pose || this.near.units !== units) {
        const x = Math.round(on.width * .06), y = Math.round(on.height * .06), w = Math.min(this.limit, on.width + 2 * x), h = Math.min(this.limit, Math.round(on.height + 2 * y + f.height() * sharp)), old = this.near;
        this.near = { ...old?.w === w && old.h === h ? old : (this.toss(old), {}), units, pose: this.pose, u: 1 / f.k, k: f.k * sharp, m: [...m.slice(0, 4).map((v) => v * sharp), m[4] * sharp + x, m[5] * sharp + y], w, h, home: null, route: null, keys: {} };
      }
    } else if (this.near && this.near.units !== units) { this.toss(this.near); this.near = null; }
    // One new sheet for each picture, so nothing stands still for long. Only when the place of everything changed they all come at once.
    let more = 0; for (const s of [this.near, this.whole]) { if (!s) continue; const first = !s.keys || !s.home; s.keys ??= {}; let did = false;
      for (const n of SHEETS) if (s.keys[n] !== keys[n] || (s.of?.[n] !== home && n !== '')) { if (!first && (did || more)) { more++; continue; } this.sheet(s, n, C); s.keys[n] = keys[n]; (s.of ??= {})[n] = home; did = true; }
      if (did) more++; s.home = home; this.route(s); }
    if (more > 1) this.floor.draw();
  }
  /* Paints one sheet and hands it to the graphics chip. The canvas it's painted on is used for all of them. */
  sheet(s, n, C) {
    const { gl, pen, floor: f } = this, { home } = f; if (pen.width !== s.w || pen.height !== s.h) { pen.width = s.w; pen.height = s.h; } const g = this.ink ??= pen.getContext('2d');
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, s.w, s.h); g.setTransform(...s.m); g.lineJoin = g.lineCap = 'round';
    f.onto(g, () => {
      if (n === 'rooms') f.rooms(C, s.u); else if (n === 'things') { f.lying(C, s.u); f.things(C, s.u); }
      else { g.globalCompositeOperation = 'lighter'; g.fillStyle = '#f00'; g.fill(home.all, 'evenodd'); g.fillStyle = '#0f0'; g.fill(home.solid); home.rooms.forEach((r, i) => { g.fillStyle = `rgb(0,0,${i % 255 + 1})`; g.fill(r.path, 'evenodd'); }); }
    }); g.restore();
    const fresh = !s[n]; if (fresh) s[n] = this.texture(); else gl.bindTexture(gl.TEXTURE_2D, s[n]);
    if (fresh) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pen); else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, pen);
    if (fresh && gl.getError()) throw new Error('No room for the map.'); this.count.sheets++; this.stale = true;
  }
  texture() { const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE']]) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[v]); return t; }
  /* The route: only the pieces that are new. */
  route(s) {
    const gl = this.gl, bits = this.floor.show.trail?.bits; if (!bits) return; const n = bits.length / 5; if (s.route && s.bits === bits && s.n === n) return;
    if (this.sent !== bits || this.room < n) { this.room = Math.max(512, n * 2); gl.bindBuffer(gl.ARRAY_BUFFER, this.ends); gl.bufferData(gl.ARRAY_BUFFER, this.room * 20, gl.DYNAMIC_DRAW); this.sent = bits; this.up = 0; }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ends); if (this.up < n) { gl.bufferSubData(gl.ARRAY_BUFFER, this.up * 20, Float32Array.from(bits.slice(this.up * 5))); this.up = n; }
    const fresh = !s.route; if (fresh) { s.route = s.old ?? this.texture(); s.old = null; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.route); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, s.w, s.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
    gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, this.target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.route, 0);
    if (fresh && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('No room for the route.');
    gl.viewport(0, 0, s.w, s.h); if (fresh || s.bits !== bits) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); s.n = 0; }
    const { p, at } = this.piece, [a, b, c, d, e, y] = s.m; gl.useProgram(p); gl.uniformMatrix3fv(at.sheet, false, [a / s.w, b / s.h, 0, c / s.w, d / s.h, 0, e / s.w, y / s.h, 1]); gl.uniform1f(at.line, Math.max(.75, 1.1 * s.u)); gl.uniform1f(at.pad, 2 / (s.k * (this.floor.tilt < 1 ? .62 : 1)));
    gl.bindVertexArray(this.list); for (const [i, size, from] of [[0, 4, 0], [1, 1, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 20, s.n * 20 + from); gl.vertexAttribDivisor(i, 1); }
    gl.blendEquation(gl.MAX); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n - s.n); gl.blendEquation(gl.FUNC_ADD); gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.count.pieces += n - s.n; s.bits = bits; s.n = n; this.stale = true;
  }
  toss(s) { if (!s) return; for (const n of [...SHEETS, 'route', 'old']) if (s[n]) { this.gl.deleteTexture(s[n]); s[n] = null; } this.stale = true; }

  /* ---- A picture of them, turned and tilted ---- */
  turn(C, m) {
    const { gl, floor: f, canvas: c, whole: w, near } = this, { sharp, show, over } = f, on = f.canvas, room = over && !f.faint(over) ? f.home.rooms.indexOf(over) % 255 + 1 : 0, trail = Boolean(show.trail?.bits), now = `${this.pose} ${room} ${trail}`;
    if (c.width !== on.width || c.height !== on.height) { c.width = on.width; c.height = on.height; this.stale = true; }
    if (c.hidden) { c.hidden = false; document.documentElement.dataset.fast = ''; this.stale = true; }
    if (!this.stale && now === this.shown) return; this.stale = false; this.shown = now; this.count.turned++;
    gl.viewport(0, 0, c.width, c.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.tile(w.rect); gl.bindVertexArray(this.tiles);
    [w, near].forEach((s, j) => [...SHEETS, 'route'].forEach((n, i) => { gl.activeTexture(gl.TEXTURE0 + i + 4 * j); gl.bindTexture(gl.TEXTURE_2D, s?.[n] || this.empty); }));
    const start = (kind) => { const { p, at } = kind[near ? 1 : 0]; gl.useProgram(p); gl.uniform2f(at.size, c.width, c.height); gl.uniform4f(at.turn, ...m.slice(0, 4).map((v) => v * sharp)); gl.uniform2f(at.pos, m[4] * sharp, m[5] * sharp); gl.uniform4f(at.rect, w.rect[0], w.rect[1], w.k / w.w, w.k / w.h); if (near) gl.uniformMatrix3fv(at.near, false, [near.m[0] / near.w, near.m[1] / near.h, 0, near.m[2] / near.w, near.m[3] / near.h, 0, near.m[4] / near.w, near.m[5] / near.h, 1]); return at; };
    const high = f.height() * sharp, raised = high > .5 * sharp, [edge, walls] = this.tiled, slices = (color, which, from, step, n, [first, count]) => { const at = start(this.stack); gl.uniform3f(at.paint, ...rgb(color)); gl.uniform2f(at.which, ...which); gl.uniform2f(at.high, from, step); gl.drawArraysInstanced(gl.TRIANGLES, first, count, n); };
    if (raised) slices(C.side, [1, 0], -high * .55, high * .11, 5, edge);
    const at = start(this.lie); gl.uniform2f(at.high, 0, 0); gl.uniform1f(at.over, room); gl.uniform3f(at.drove, ...(trail ? [alpha(C.been), alpha(C.way), alpha(C.drive)] : [0, 0, 0])); gl.drawArrays(gl.TRIANGLES, 0, 6);
    if (raised) { const step = Math.max(1, f.k * .6) * sharp, n = Math.max(0, Math.ceil(high / step - 1e-6) - 1); if (n) slices(C.wallSide, [0, 1], step, step, n, walls); slices(C.solid, [0, 1], high, 0, 1, walls); }   // the same steps as in floor.js
  }
  /* The home in tiles of 8 by 8 squares. Most of a home is open floor: walls are only stacked where there are some, and the thickness of the floor only where the floor ends. That spares the chip most of the work. */
  tile(rect) {
    const { home } = this.floor, gl = this.gl; if (this.tiled?.home === home && this.tiled.rect === rect) return; const T = 8, W = Math.ceil(home.w / T) + 2, H = Math.ceil(home.h / T) + 2, wall = new Uint8Array(W * H), open = new Uint8Array(W * H);
    const quad = (x0, y0, x1, y1) => [x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1], list = quad(...rect), put = (test) => { const first = list.length / 2; for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) if (test(X, Y)) list.push(...quad((X - 1) * T, (Y - 1) * T, X * T, Y * T)); return [first, list.length / 2 - first]; };
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) { let n = 0; for (let y = (Y - 1) * T - 1; y <= Y * T; y++) for (let x = (X - 1) * T - 1; x <= X * T; x++) { if (home.solidAt(x, y)) wall[Y * W + X] = 1; if (x < 0 || y < 0 || x >= home.w || y >= home.h || !home.onFloor(x, y)) n++; } open[Y * W + X] = n === (T + 2) ** 2 ? 2 : n ? 1 : 0; }
    const ends = (X, Y) => { for (let y = Y - 1; y <= Y + 1; y++) for (let x = X - 1; x <= X + 1; x++) if (x < 0 || y < 0 || x >= W || y >= H || open[y * W + x]) return open[Y * W + X] !== 2; return false; };
    this.tiled = [put(ends), put((X, Y) => wall[Y * W + X])]; Object.assign(this.tiled, { home, rect });
    gl.bindVertexArray(this.tiles); gl.bindBuffer(gl.ARRAY_BUFFER, this.corners); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  /* ---- Names and signs ---- */
  marks(C, picked) {
    const f = this.floor, { ctx, sharp } = f; this.turns = 0; this.round = (this.round || 0) + 1; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, f.canvas.width, f.canvas.height); ctx.setTransform(sharp, 0, 0, sharp, 0, 0); ctx.lineJoin = ctx.lineCap = 'round';
    f.marks(C, picked, this); if (this.turns > 2) f.draw(); if (this.names.size > 120) for (const [k, s] of this.names) if (s.round !== this.round) this.names.delete(k);
  }
  forget() { this.names.clear(); this.widths.clear(); }
  /* How wide a text is. Measured once, large, because its size changes all the time while the map turns. */
  wide(ctx, text, weight, size, face) { const k = weight + text; let w = this.widths.get(k); if (w === undefined) { if (this.widths.size > 400) this.widths.clear(); ctx.font = `${weight} 100px ${face}`; this.widths.set(k, w = ctx.measureText(text).width / 100); } return w * size; }
  /** A name or a sign that stays the same: drawn once onto a small picture of its own, then only put in its place.
      id: whose it is, key: everything that can be seen on it, size: of its text. w, h: the room it needs around (x, y). draw(g): draws it at (x, y) onto g */
  stamp(ctx, id, key, size, x, y, w, h, draw) {
    const sharp = this.floor.sharp, W = Math.ceil(w * sharp / 2) * 2, H = Math.ceil(h * sharp / 2) * 2; let s = this.names.get(id);
    // While the map moves, a name only grows or shrinks a little: its picture does too. Once it stands still they're drawn in their exact size, two at a time.
    if (!s || s.key !== key || s.sharp !== sharp || s.size !== size && !this.moving && ++this.turns <= 2) {
      const c = s?.c || document.createElement('canvas'); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
      g.setTransform(sharp, 0, 0, sharp, W / 2 - x * sharp, H / 2 - y * sharp); g.lineJoin = g.lineCap = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle'; draw(g); this.names.set(id, s = { c, key, size, sharp });
    }
    s.round = this.round; const k = s.size ? size / s.size : 1, a = s.c.width * k, b = s.c.height * k; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(s.c, Math.round(x * sharp - a / 2), Math.round(y * sharp - b / 2), a, b); ctx.restore();
  }

  /* ---- The end ---- */
  /* It doesn't work here: back to the original, with the map as it stands. */
  give(why) { way.why = why; way.now = 'original'; const f = this.floor; this.gone(); if (f.fast === this) f.fast = null; f.draw(); }
  free() { const gl = this.gl; if (gl && !gl.isContextLost()) { this.toss(this.whole); this.toss(this.near); if (this.empty) gl.deleteTexture(this.empty); for (const p of [...this.lie || [], ...this.stack || [], this.piece]) if (p) gl.deleteProgram(p.p); for (const b of [this.ends, this.corners]) if (b) gl.deleteBuffer(b); if (this.target) gl.deleteFramebuffer(this.target); for (const v of [this.tiles, this.list]) if (v) gl.deleteVertexArray(v); gl.getExtension('WEBGL_lose_context')?.loseContext(); } }
  gone() { this.ears?.abort(); clearTimeout(this.clock); this.hide(); this.free(); this.canvas.remove(); this.pen.width = this.pen.height = 0; this.forget(); }
}
