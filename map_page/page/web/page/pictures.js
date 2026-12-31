/* The moving picture on the page of the carpet settings: what the vacuum does when it comes to a carpet, for the way someone picked.
   It's the same vacuum as on Home, from the same pictures (see scene.js). The carpet was made for this page, seen straight from the front, so this page has a camera of its own.
   A place in the room is in tens of centimeters: x runs from left to right, y up, z towards the viewer. The bubble over the vacuum says what is on: vacuuming, mopping, both or nothing. */
const { picture, BOT, SIDES, COLUMNS, ROWS, NEAR_SIZE } = Scene.KIT, TAU = Math.PI * 2;
const calm = matchMedia('(prefers-reduced-motion: reduce)'), light = matchMedia('(prefers-color-scheme: light)');
const MID = -1.55, HALF = [7, 3.3], RUG = [4.4, 3.7], THICK = .19;               // the window the carpet was made for, half the carpet, and how high it is. The same numbers as in carpet.py
const FAR = 22, SHOWS = [15.6, 8.4], ASIDE = 1.75;                                // how far the way goes to each side, how much of the room the picture shows, and how far right the carpet lies
const SWATH = 1.42, GAP = .12, SIDE = 24 / 360;                                   // half the width it cleans, half the gap between its two tracks, and how far round the vacuum's own pictures were taken
const TALL = { 'flat-white': 'tower-white', 'flat-black': 'tower-black' };        // out on the floor the tower on its top stands up
const ease = t => t * t * (3 - 2 * t), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), part = (v, a, b) => ease(clamp((v - a) / (b - a), 0, 1));

/* The camera: straight from the front, 17 degrees up. [right, up, how large things are there] */
const project = (() => {
  const s = Math.sin(17 / 360 * TAU), c = Math.cos(17 / 360 * TAU), far = 26;
  return (x, y, z) => { const b = y - 2 - far * s, a = z - .2 - far * c, k = -far / (b * s + a * c); return [x * k, (b * c - a * s) * k, k]; };
})();

/* ---- The way it takes: straight over the carpet, or around it ---- */
function wayOf(mode) {
  const l = [[-FAR, 0]], to = (x, z) => { const [a, b] = l.at(-1), n = Math.max(1, Math.round(Math.hypot(x - a, z - b) / .05)); for (let i = 1; i <= n; i++) l.push([a + (x - a) * i / n, b + (z - b) * i / n]); };
  const bend = (x, z, r, from, by) => { for (let i = 1; i <= 50; i++) { const w = from + by * i / 50; l.push([x + r * Math.cos(w), z + r * Math.sin(w)]); } };
  if (mode === 0) { to(-8.3, 0); bend(-8.3, 1.7, 1.7, -TAU / 4, TAU / 4); to(-6.6, 4); bend(-4.9, 4, 1.7, TAU / 2, -TAU / 4); } to(FAR, l.at(-1)[1]);
  let s = 0; return l.map((p, i) => { const q = l[i - 1] || p, n = l[Math.min(l.length - 1, i + 1)], o = l[Math.max(0, i - 1)]; s += Math.hypot(p[0] - q[0], p[1] - q[1]); return { x: p[0], z: p[1], s, yaw: Math.atan2(n[0] - o[0], n[1] - o[1]) }; });
}
const over = (x, a, b) => part(x, -RUG[0] - a, -RUG[0] - b) * (1 - part(x, RUG[0] + b, RUG[0] + a));      // 0 on the floor, 1 on the carpet, and in between where it gets on and off
/* One round, worked out ahead in small steps. mop and all: how much of the bubble's second sign, and of the whole bubble, is there */
const STEP = 1 / 60, cache = {};
function roundOf(mode) {
  if (cache[mode]) return cache[mode]; const way = wayOf(mode), l = []; let s = 0, v = 2.9, i = 0;
  while (s < way.at(-1).s) {
    while (i < way.length - 2 && way[i + 1].s < s) i++; const a = way[i], b = way[i + 1], f = clamp((s - a.s) / (b.s - a.s || 1), 0, 1), x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f;
    // At the edge of the carpet it slows down a little, and in the bends too.
    const edge = mode !== 0 && Math.abs(x + RUG[0] + .6) < 1.1, bends = mode === 0 && Math.abs(a.yaw - way[Math.min(way.length - 1, i + 24)].yaw) > .04, want = edge ? 1.5 : bends ? 1.9 : mode === 'cross' ? 3.1 : 2.6;
    v += (want - v) * (1 - Math.exp(-STEP * 5)); s += v * STEP; const on = mode === 0 ? 0 : over(x, 1.15, .15);
    l.push({ x, z, yaw: a.yaw + (b.yaw - a.yaw) * f, s, up: mode === 0 ? 0 : THICK * over(x, 1.7, .5), mop: mode === 0 || mode === 2 ? 1 : 1 - on, all: mode === 'cross' ? 1 - on : 1 });
  }
  return cache[mode] = l;
}

/* The two signs in the bubble, in a square of 24 by 24. The swirl is also on the button, see icons.js */
const BLADE = new Path2D('M12.600 9.200C11.700 6.600 13 4.200 16 3.700'), DROP = new Path2D('M12 3.800c3.300 3.700 5.700 6.700 5.700 10a5.700 5.700 0 0 1-11.400 0c0-3.300 2.400-6.300 5.700-10z');

class Rug {
  constructor() {
    this.canvas = document.createElement('canvas'); this.ctx = this.canvas.getContext('2d'); this.mode = undefined; this.t = 0; this.shown = 0; this.seen = false; this.parts = {};
    new ResizeObserver(() => { this.size(); this.draw(); }).observe(this.canvas); new IntersectionObserver(l => { this.seen = l.at(-1).isIntersecting; this.wake(); }).observe(this.canvas);
    document.addEventListener('visibilitychange', () => this.wake()); for (const m of [calm, light]) m.addEventListener('change', () => { this.draw(); this.wake(); });
    for (const n of ['rug', 'rug-lines']) picture(n).then(p => { this.parts[n] = p; this.draw(); this.wake(); });
  }
  size() { const { width: w, height: h } = this.canvas.getBoundingClientRect(), sharp = Math.min(3, devicePixelRatio || 1); if (w && h) Object.assign(this.canvas, { width: Math.round(w * sharp), height: Math.round(h * sharp) }); this.trim(); }
  /* A round starts and ends just outside the picture, however wide that is. */
  trim() { const { canvas: { width: W, height: H }, round } = this; if (!W || !round) return; this.k = Math.min(W / SHOWS[0], H / SHOWS[1]); const half = W / 2 / this.k, i = round.findIndex(p => p.x > Math.max(-FAR, -half - ASIDE - 2.2)), j = round.findIndex(p => p.x > half - ASIDE + 2.4); this.from = i * STEP; this.time = ((j < 0 ? round.length - 1 : j) - i) * STEP; }
  /* mode: 1 only vacuums it, 0 drives around it, 'cross' drives over it without cleaning, 2 vacuums and mops it, 3 like 1 */
  show(mode, look) {
    if (look !== this.look) { this.look = look; this.bot = null; const n = Scene.LOOKS[look].bot; picture('r-' + (TALL[n] || n)).then(p => { if (this.look === look) { this.bot = p; this.draw(); this.wake(); } }); }
    if (mode !== this.mode) { const first = this.mode === undefined; this.mode = mode; this.round = roundOf(mode); this.trim(); this.t = calm.matches ? this.still() : 0; this.shown = first || calm.matches ? 1 : 0; this.draw(); this.wake(); }
  }
  still() { return this.round.findIndex(p => p.x > (this.mode === 0 ? -1 : -.4)) * STEP - (this.from || 0); }        // for someone who wants less motion: a moment that shows it best
  wake() {
    if (this.running || !this.seen || document.hidden || calm.matches || !this.round) return; this.running = true; let last = performance.now();
    const tick = now => { if (!this.seen || document.hidden || calm.matches || !this.canvas.isConnected) { this.running = false; return; } const dt = Math.min(.05, (now - last) / 1000); last = now; this.t = (this.t + dt) % (this.time + REST); this.shown = Math.min(1, this.shown + dt * 3.5); this.draw(); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  }
  draw() {
    const { ctx, canvas: { width: W, height: H }, parts, round, mode, k } = this; if (!W || !round || !k) return; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); if (!parts.rug) return;
    const t = this.from + this.t, end = this.from + this.time, until = clamp(Math.floor(Math.min(t, end) / STEP), 0, round.length - 1), now = round[until], rest = clamp((t - end) / REST, 0, 1), fresh = 1 - part(rest, .1, .8), pale = light.matches;
    const cx = W / 2 + ASIDE * k, cy = H * (mode === 0 ? .4 : .475), pt = (x, y, z) => { const p = project(x, y, z); return [cx + p[0] * k, cy - (p[1] - MID) * k, p[2]]; }, full = image => ctx.drawImage(image, cx - HALF[0] * k, cy - HALF[1] * k, 2 * HALF[0] * k, 2 * HALF[1] * k);
    const poly = l => { ctx.beginPath(); l.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.closePath(); }; ctx.imageSmoothingQuality = 'high'; full(parts.rug);
    /* Where it went until now: from one side of its way to the other. on: the carpet, or the floor beside it */
    const band = (a, b, on) => {
      const y = on ? THICK : 0, all = []; let one = null; const add = p => { if (mode !== 0 && Math.abs(p.x) < RUG[0] !== on) { one = null; return; } if (!one) all.push(one = []); one.push(p); }; let i = Math.max(0, Math.floor(this.from / STEP)); for (; i < until; i += 4) add(round[i]); add(now);
      const side = (p, u) => pt(p.x - Math.cos(p.yaw) * u, y, p.z + Math.sin(p.yaw) * u); return all.filter(o => o.length > 1).map(o => [...o.map(p => side(p, a)), ...o.reverse().map(p => side(p, b))]);
    };
    /* The pile lies in one direction where it was vacuumed: that's a second picture of the carpet, shown only there. */
    if ((mode === 1 || mode === 2 || mode === 3) && parts['rug-lines']) for (const b of band(-SWATH, SWATH, true)) { ctx.save(); poly(b); ctx.clip(); ctx.globalAlpha = fresh * .8; ctx.globalCompositeOperation = 'source-atop'; full(parts['rug-lines']); ctx.restore(); }
    /* Its two blue tracks, on the floor, and on the carpet only where it mops that too */
    const blue = ctx.createLinearGradient(0, 0, W * .34, 0), tone = pale ? '44,132,245' : '74,157,255', much = pale ? .5 : .72; blue.addColorStop(0, `rgba(${tone},${much * .12})`); blue.addColorStop(1, `rgba(${tone},${much})`); ctx.fillStyle = blue; ctx.globalAlpha = fresh;
    for (const on of mode === 2 ? [false, true] : [false]) for (const [a, b] of [[-SWATH, -GAP], [GAP, SWATH]]) for (const l of band(a, b, on)) { poly(l); ctx.fill(); } ctx.globalAlpha = 1;
    /* The vacuum: two neighboring sides of its sheet, blended */
    if (this.bot && !rest) {
      const { x, z, yaw, up } = now, [vx, vy, size] = pt(x, .45 + up, z), s = size / NEAR_SIZE, w = this.bot.width / COLUMNS, h = this.bot.height / ROWS, at = ((yaw / TAU + SIDE) % 1 + 1) % 1 * SIDES, one = Math.floor(at) % SIDES, mix = at - Math.floor(at);
      const put = n => ctx.drawImage(this.bot, n % COLUMNS * w, Math.floor(n / COLUMNS) * h, w, h, vx - BOT[0] * s * k, vy + (.05 * s - BOT[1] * s) * k, 2 * BOT[0] * s * k, 2 * BOT[1] * s * k); put(one); if (mix > .03) { ctx.globalAlpha = mix; put((one + 1) % SIDES); ctx.globalAlpha = 1; }
      this.bubble(vx, vy - 1.22 * s * k, now.mop, now.all, t);
    }
    if (this.shown < 1) { ctx.save(); ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = `rgba(0,0,0,${ease(this.shown)})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }    // a new choice comes in softly
  }
  /* x, y: where its tip is. mop: how much of the drop is there, all: how much of the bubble */
  bubble(x, y, mop, all, t) {
    if (all < .02) return; const { ctx, k } = this, u = k * 1.02, h = 1.42 * u, icon = .86 * u, w = (.88 + .86 + mop * 1.12) * u, top = -h - .24 * u, r = h / 2; ctx.save(); ctx.translate(x, y); ctx.scale(.6 + .4 * all, .6 + .4 * all); ctx.globalAlpha = all;
    ctx.shadowColor = light.matches ? 'rgba(20,70,150,.28)' : 'rgba(0,0,0,.45)'; ctx.shadowBlur = .5 * u; ctx.shadowOffsetY = .15 * u; const paint = ctx.createLinearGradient(0, top, 0, 0); paint.addColorStop(0, '#439afb'); paint.addColorStop(1, '#2680ee'); ctx.fillStyle = paint;
    ctx.beginPath(); ctx.roundRect(-w / 2, top, w, h, r); ctx.moveTo(-.3 * u, top + h - .02 * u); ctx.quadraticCurveTo(-.07 * u, top + h + .08 * u, 0, 0); ctx.quadraticCurveTo(.07 * u, top + h + .08 * u, .3 * u, top + h - .02 * u); ctx.closePath(); ctx.fill(); ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fff'; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 1.75; const at = (cx, size, f) => { ctx.save(); ctx.translate(cx, top + h / 2); ctx.scale(icon / 24 * size, icon / 24 * size); f(); ctx.restore(); }, gap = mop * .56 * u;
    at(-gap, 1.12, () => { ctx.rotate(t * 2.1); for (let i = 0; i < 5; i++) { ctx.save(); ctx.rotate(i / 5 * TAU); ctx.translate(-12, -12); ctx.stroke(BLADE); ctx.restore(); } });
    if (mop > .02) at(gap, .7 + .36 * mop, () => { ctx.globalAlpha = all * mop; ctx.translate(-12, -12.600); ctx.stroke(DROP); ctx.clip(DROP); ctx.beginPath(); for (let i = 0; i <= 16; i++) ctx.lineTo(5 + i * .9, 13.400 + 1.05 * Math.sin(i * .62 + t * 3)); ctx.stroke(); });
    ctx.restore();
  }
}
const REST = 1.1;            // seconds between two rounds: its tracks fade

let rug = null;
/** The place for it on a screen. data-own: what's in there isn't redrawn with the screen, see morph() in dock.js */
export const rugPicture = mode => `<div class="rug-pic" data-own data-rug="${mode}" aria-hidden="true"></div>`;
/** Puts the picture there, after the screen was drawn */
export function placeRug(root, look) { const at = root?.querySelector('.rug-pic'); if (!at) return; rug ??= new Rug(); if (rug.canvas.parentElement !== at) at.replaceChildren(rug.canvas); const m = at.dataset.rug; rug.show(m === 'cross' ? m : +m, look); }
/** For the pictures we take while testing: one moment of a round, from 0 to 1 */
export const rugAt = part => { rug.seen = false; rug.t = part * (rug.time + REST); rug.shown = 1; rug.draw(); };
export const rugMode = mode => rug.show(mode, rug.look);
