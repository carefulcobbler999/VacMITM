/* The pin of Pin n Go on the map: it falls onto the floor, rocks a little until it stands, and a way of dots runs to it from the vacuum. While the vacuum is on its way, waves go out from it.
   The pin is a picture of a real one, see pictures/pin.webp. Everything else is drawn around it. One Pin for each map. */
const TAU = Math.PI * 2, HIGH = 56, WIDE = HIGH * 192 / 312, TIP = [.51, 302 / 312];     // its size on the screen, and where its tip is in the picture
const FALL = .4, FROM = 190, FLAT = .56;                                                // seconds it falls, from how high, and how flat a circle on the floor looks
const clamp = v => Math.min(1, Math.max(0, v)), soft = v => { const t = clamp(v); return t * t * (3 - 2 * t); }, out = v => 1 - (1 - clamp(v)) ** 3;
let image = null, shade = null;                                                         // the pin, and its shadow: the same shape in black, blurred once
/** Loads it. Done as soon as the tool opens, so it's there for the first tap. */
export const load = (again = () => {}) => {
  if (image !== null || typeof Scene === 'undefined') return; image = false;
  Scene.KIT.picture('pin').then(p => {
    if (!p) { image = null; return; } const c = document.createElement('canvas'), g = c.getContext('2d'), edge = 16; c.width = p.width + 2 * edge; c.height = p.height + 2 * edge;
    g.shadowColor = '#000'; g.shadowBlur = 14; g.shadowOffsetX = 2000; g.drawImage(p, edge - 2000, edge); shade = c; image = p; again();
  });
};

export class Pin {
  /* draw: the map draws itself again. Returned by paint(): does something move? */
  constructor(draw) { this.again = draw; this.at = null; this.gone = null; }
  /** spot: where it stands on the floor (or null), since: when it was put there (performance.now), live: the vacuum is on its way there.
      place: turns a spot on the floor into one on the screen. from: where the vacuum is, on the screen, and how big it is there. still: someone wants less motion */
  paint(g, { spot, since = 0, live, place, from, blue, now, still }) {
    load(this.again);
    if (this.at && !(spot && Math.hypot(spot[0] - this.at[0], spot[1] - this.at[1]) < 2)) this.gone = { at: this.at, since: now };   // picked up, or put somewhere else
    this.at = spot || null; let moves = false; g.save(); g.setLineDash([]);
    if (this.gone) { const k = (now - this.gone.since) / 260; if (k >= 1 || still) this.gone = null; else { moves = true; this.stand(g, place(this.gone.at), { up: 30 * k * k, alpha: 1 - k, size: 1 - .2 * k }); } }
    if (!spot) { g.restore(); return moves; }
    const p = place(spot), t = now / 1000, s = still ? 99 : (now - since) / 1000, u = s - FALL; if (from) this.way(g, from, p, blue, still ? 1 : out(u / .7), still ? 0 : t, live);
    if (u < 0) { const k = clamp(s / FALL), high = FROM * (1 - k * k); this.stand(g, p, { up: high, alpha: clamp(s / .12), size: 1 + .3 * (1 - k * k), tall: 1 + .1 * k }); g.restore(); return true; }
    if (!still) { if (u < .95) this.land(g, p, u, blue); if (live) for (const k of [t / 2.4 % 1, (t / 2.4 + .5) % 1]) this.wave(g, p, k, blue, 40, .5 * soft(u)); }
    const press = still ? 0 : .3 * Math.exp(-u * 8.5) * Math.cos(u * 24), rock = still ? 0 : .15 * Math.exp(-u * 4.6) * Math.sin(u * 17), hover = live && !still ? 4.5 * (.5 - .5 * Math.cos(t * 2.7)) * soft(u - .6) : 0;
    this.stand(g, p, { up: hover, tall: 1 - press, wide: 1 + press * .55, turn: rock }); g.restore(); return moves || !still;
  }
  /* The pin itself, with its shadow on the floor: up is how high above it, in pixels */
  stand(g, [x, y], { up = 0, alpha = 1, size = 1, tall = 1, wide = 1, turn = 0 }) {
    const near = Math.exp(-up / 55); g.save(); g.globalAlpha = alpha;
    const r = 5 + up * .11, d = g.createRadialGradient(0, 0, 0, 0, 0, r); d.addColorStop(0, `rgba(0,0,0,${.62 * near})`); d.addColorStop(1, 'rgba(0,0,0,0)'); g.save(); g.translate(x + up * .12, y); g.scale(1.25, FLAT); g.fillStyle = d; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.restore();
    if (shade) { const k = HIGH / 312, e = 16 * k; g.save(); g.globalAlpha = alpha * .34 * near; g.translate(x + up * .5, y - up * .16); g.transform(1, 0, -.8, .4, 0, 0); g.scale(wide, tall); g.drawImage(shade, -WIDE * TIP[0] - e, -HIGH * TIP[1] - e, WIDE + 2 * e, HIGH + 2 * e); g.restore(); }   // the light comes from the front left
    g.translate(x, y - up); g.rotate(turn); g.scale(size * wide, size * tall); g.imageSmoothingQuality = 'high'; if (image) g.drawImage(image, -WIDE * TIP[0], -HIGH * TIP[1], WIDE, HIGH); g.restore();
  }
  /* A wave on the floor. k: from 0 at the tip to 1, where it's gone */
  wave(g, [x, y], k, blue, far, strong) {
    const r = 5 + (far - 5) * out(k), a = (1 - k) ** 1.6 * strong; if (a < .01) return; g.save(); g.translate(x, y); g.scale(1, FLAT); g.fillStyle = blue; g.strokeStyle = blue;
    g.globalAlpha = a * .32; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.globalAlpha = a; g.lineWidth = .6 + 2.4 * (1 - k); g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); g.restore();
  }
  /* It hits the floor: light, two waves, and dust that flies off low */
  land(g, p, u, blue) {
    g.fillStyle = blue; const f = Math.exp(-u * 7) * .7, none = /^#.{6}$/.test(g.fillStyle) ? g.fillStyle + '00' : 'rgba(255,255,255,0)', d = g.createRadialGradient(0, 0, 0, 0, 0, 34); d.addColorStop(0, '#fff'); d.addColorStop(.35, blue); d.addColorStop(1, none); g.save(); g.globalAlpha = f; g.translate(...p); g.scale(1, FLAT); g.fillStyle = d; g.beginPath(); g.arc(0, 0, 34, 0, TAU); g.fill(); g.restore();
    this.wave(g, p, clamp(u / .8), blue, 46, .95); if (u > .13) this.wave(g, p, clamp((u - .13) / .8), blue, 32, .7);
    const k = clamp(u / .55); if (k < 1) for (let i = 0; i < 12; i++) { const w = i / 12 * TAU + (i % 3) * .2, r = 6 + (20 + 11 * (i % 4) / 3) * out(k), up = (5 + 5 * (i * 7 % 5) / 4) * Math.sin(k * Math.PI); g.globalAlpha = (1 - k) * .85; g.fillStyle = i % 2 ? '#fff' : blue; g.beginPath(); g.arc(p[0] + Math.cos(w) * r, p[1] + Math.sin(w) * r * FLAT - up, 1.7 * (1 - .6 * k), 0, TAU); g.fill(); } g.globalAlpha = 1;
  }
  /* The way there: a low arc of dots that run towards the pin. It only shows where it's going, the vacuum finds its own way around things. */
  way(g, [fx, fy, r], [x, y], blue, grown, t, live) {
    const far = Math.hypot(x - fx, y - fy); if (far < r + 26 || grown <= 0) return; const lift = Math.min(46, far * .17), side = x >= fx ? 1 : -1, mx = (fx + x) / 2 + (y - fy) / far * lift * side, my = (fy + y) / 2 - (x - fx) / far * lift * side;
    const at = k => [(1 - k) ** 2 * fx + 2 * k * (1 - k) * mx + k * k * x, (1 - k) ** 2 * fy + 2 * k * (1 - k) * my + k * k * y], long = far * (1 + .5 * (lift / far) ** 2 * 2.7), gap = 9, run = t * (live ? 30 : 13) % gap, glow = live ? t / 1.9 % 1.25 : -1;
    for (let d = r + 4 + run; d < long * grown - 5; d += gap) {
      const k = d / long, [a, b] = at(k), end = clamp((d - r - 3) / 16) * clamp((long * grown - d - 4) / 12), hot = Math.exp(-(((k - glow) / .09) ** 2)), q = 1.75 + 1.35 * hot;
      g.globalAlpha = end * .9; g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.arc(a, b + .9, q + 1.1, 0, TAU); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(a, b, q + .9, 0, TAU); g.fill(); g.fillStyle = blue; g.beginPath(); g.arc(a, b, q, 0, TAU); g.fill();
    } g.globalAlpha = 1;
  }
}
