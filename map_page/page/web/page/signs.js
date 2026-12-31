// The signs that move: the swirl and the drop for how it cleans, and the round badge over the vacuum on the map that shows what it's doing right now.
// Our own drawings. The swirl is drawn once, as one blade, and used on the page (as SVG) and on the map (on a canvas).
const TAU = Math.PI * 2, at = (r, deg) => [r * Math.cos(deg * Math.PI / 180), r * Math.sin(deg * Math.PI / 180)], pt = (r, deg) => at(r, deg).map(n => +n.toFixed(2)).join(' ');
/* One of five blades around the middle (0, 0): from the hole (radius r) out to the rim (radius R). The next blade starts where this one ends. */
const STEP = 72, seam = (r, R, d) => [pt(r, d), pt(r + (R - r) * .5, d - 8), pt(R * .95, d + 22), pt(R * .97, d + 74)];
export function blade(r, R) {
  const a = seam(r, R, 0), b = seam(r, R, STEP);
  return `M${a[0]}C${a[1]} ${a[2]} ${a[3]}C${pt(R * 1.1, 74 + 20)} ${pt(R * 1.1, 74 + 44)} ${b[3]}C${b[2]} ${b[1]} ${b[0]}Q${pt(r * 1.12, STEP / 2)} ${a[0]}Z`;
}
/* A drop of water around (0, 0), about 2 * s high */
const drop = s => `M0 ${-s}C${.45 * s} ${-.42 * s} ${.74 * s} ${-.08 * s} ${.74 * s} ${.32 * s}A${.74 * s} ${.70 * s} 0 0 1 ${-.74 * s} ${.32 * s}C${-.74 * s} ${-.08 * s} ${-.45 * s} ${-.42 * s} 0 ${-s}Z`;

// ---- On the page. Its colors stand in page.css, the gradients in index.html ----
const swirl = (r, R) => `<g class="turning">${[0, 1, 2, 3, 4].map(i => `<path d="${blade(r, R)}" transform="rotate(${i * STEP - 90})" fill="url(#blade)"/>`).join('')}</g>`, wet = (s, x = 0, y = 0) => `<g transform="translate(${x} ${y})"><path class="bobbing" d="${drop(s)}" fill="url(#water)"/></g>`;
const MODE = {
  vac: swirl(3.1, 10.2), both: swirl(2.7, 10.2) + `<path d="${drop(4.3)}" transform="translate(0 -.2)" fill="var(--card2)"/>`, mop: wet(9.4, 0, .4) + '<path d="M-3.300 3.600A3.700 3.700 0 0 0 .2 7" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="1.500" stroke-linecap="round"/>',
  first: `<g transform="translate(-1.800 -1.800) scale(.84)">${swirl(3.1, 10.2)}</g><g transform="translate(6.600 6.200)"><path d="${drop(6.3)}" fill="var(--card2)"/></g>${wet(4.5, 6.6, 6.4)}`
};
const SPIN = { quiet: 2.6, standard: 1.8, strong: 1.25, max: .85, 'max+': .6 };           // seconds for one turn
/** The sign for a way to clean: 'vac', 'mop', 'both', or 'first' for vacuuming first and mopping after. on: it moves, and the swirl turns faster with more suction. */
export const modeSign = (type, on = false, suction = 'standard') => `<svg class="sign${on ? ' on' : ''}"${on ? ` style="--spin:${SPIN[suction] || 1.8}s"` : ''} viewBox="-12 -12 24 24" aria-hidden="true">${MODE[type] || MODE.vac}</svg>`;

// ---- On the map ----
const P = {}, path = (key, d) => P[key] ??= new Path2D(d), GREEN = ['#3ccf62', '#2bb350'], GRAY = ['#9298a0', '#777d86'], RED = ['#ff5a49', '#e23a2a'], AMBER = ['#f6b04a', '#e2912a'];
/* What each badge shows. t: seconds, for what moves in it. Everything fits in a circle of radius 12 around (0, 0). */
function blades(g, r, R, t) {
  g.save(); g.rotate(t * 4.2); for (let i = 0; i < 5; i++) { const shade = g.createLinearGradient(...at(R, 112), ...at(R * .72, 26)); shade.addColorStop(0, '#fff'); shade.addColorStop(1, 'rgba(255,255,255,.5)'); g.fillStyle = shade; g.fill(path('b' + r + R, blade(r, R))); g.rotate(STEP * Math.PI / 180); } g.restore();
}
const line = (g, d, w = 2) => { g.lineWidth = w; g.stroke(path(d, d)); }, fill = (g, d) => g.fill(path(d, d));
const SHOW = {
  vac(g, t) { blades(g, 2.7, 8.8, t); },
  both(g, t) { blades(g, 2.4, 9, t); g.fillStyle = GREEN[1]; fill(g, drop(3.9)); },
  mop(g, t) { g.save(); g.translate(0, -.8 + Math.sin(t * 4) * .7); fill(g, drop(6.6)); g.restore(); g.globalAlpha = .35 + .35 * Math.sin(t * 4); line(g, 'M-6.500 7.300Q0 10.200 6.500 7.300', 1.6); },
  wash(g, t) { fill(g, 'M0 -9C2 -6.300 3.300 -4.700 3.300 -2.900A3.300 3.200 0 0 1 -3.300 -2.900C-3.300 -4.700 -2 -6.300 0 -9Z'); g.save(); g.beginPath(); g.rect(-8.5, 0, 17, 12); g.clip(); g.translate((t * 7) % 8 - 8, 0); line(g, 'M-8 3.500q2 -2.200 4 0t4 0 4 0 4 0 4 0 4 0', 1.8); line(g, 'M-8 7q2 -2.200 4 0t4 0 4 0 4 0 4 0 4 0', 1.8); g.restore(); },
  empty(g, t) { line(g, 'M-6 -1.500H6M-4.700 -1.500L-3.900 7.500H3.900L4.700 -1.500', 1.9); for (let i = 0; i < 3; i++) { const f = (t * .9 + i / 3) % 1; g.globalAlpha = Math.sin(f * Math.PI); g.beginPath(); g.arc([-2.4, .3, 2.5][i], -9.5 + f * 12, 1.25, 0, TAU); g.fill(); } },
  dry(g, t) { const m = k => Math.sin(t * 3.4 - k) * 1.1; for (const [k, d] of ['M-8 -3.400H3A2.700 2.700 0 1 0 .6 -7.200', 'M-8 .5H5.600A2.800 2.800 0 1 1 3 4.300', 'M-7 4.400H-1.200A2.100 2.100 0 1 1 -3.100 7.300'].entries()) { g.save(); g.translate(m(k), 0); line(g, d, 1.9); g.restore(); } },
  home(g, t) { fill(g, 'M0 -8.800L7.600 -2.700Q8 -2.300 8 -1.600V6Q8 7.800 6.200 7.800H-6.200Q-8 7.800 -8 6V-1.600Q-8 -2.300 -7.600 -2.700Z'); g.translate(0, .8 - Math.abs(Math.sin(t * 2.6)) * 1.5); g.strokeStyle = GREEN[1]; line(g, 'M0 5V-2.500M-3 .4L0 -2.700L3 .4', 2.1); },
  mops(g, t) { for (const x of [-4.700, 4.700]) { g.save(); g.translate(x, 0); g.rotate(x < 0 ? t * 3 : -t * 3); g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 4.200, 0, TAU); g.fill(); g.strokeStyle = GREEN[1]; line(g, 'M0 -2.600Q2 -1.200 0 0T0 2.600', 1.4); g.restore(); } },
  map(g, t) { g.lineWidth = 1.6; g.beginPath(); g.arc(0, 0, 7.6, 0, TAU); g.stroke(); g.rotate(t * 2.6); const s = g.createLinearGradient(0, -7, 7, 0); s.addColorStop(0, 'rgba(255,255,255,.1)'); s.addColorStop(1, '#fff'); g.fillStyle = s; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 6.6, -1.3, 0); g.closePath(); g.fill(); },
  drive(g) { line(g, 'M0 -8V8M-8 0H8M-2.300 -5.700L0 -8L2.300 -5.700M-2.300 5.700L0 8L2.300 5.700M-5.700 -2.300L-8 0L-5.700 2.300M5.700 -2.300L8 0L5.700 2.300', 1.8); },
  look(g, t) { line(g, 'M-8.500 0Q0 -9.500 8.500 0Q0 9.500 -8.500 0Z', 1.8); g.beginPath(); g.arc(Math.sin(t * 1.5) * 1.8, 0, 2.5, 0, TAU); g.fill(); },
  charge(g, t) { g.globalAlpha = .7 + .3 * Math.sin(t * 3); fill(g, 'M1.800 -8.500L-5.300 1.200H-.4L-1.800 8.500L5.300 -1.500H.4Z'); },
  paused(g) { line(g, 'M-3 -4.600V4.600M3 -4.600V4.600', 3); }, stuck(g) { line(g, 'M0 -6.500V1.200', 2.8); line(g, 'M0 6V6.100', 3.2); }, busy(g, t) { for (let i = 0; i < 3; i++) { g.globalAlpha = .45 + .55 * Math.max(0, Math.sin(t * 5 - i)); g.beginPath(); g.arc(-5 + i * 5, 0, 1.7, 0, TAU); g.fill(); } }
};
const COLOR = { paused: AMBER, stuck: RED, offline: GRAY };
/** A round badge with a tip that points at (x, y): what the vacuum is doing. r: its radius. */
export function badge(g, kind, x, y, r, t) {
  const [a, b] = COLOR[kind] || GREEN, c = y - r - r * .42, R = r + 2; g.save(); g.setLineDash([]); g.shadowColor = 'rgba(0,0,0,.38)'; g.shadowBlur = 7; g.shadowOffsetY = 1.5; g.fillStyle = '#fff';
  g.beginPath(); g.arc(x, c, R, Math.PI / 2 + .42, Math.PI / 2 - .42 + TAU); g.quadraticCurveTo(x + R * .16, c + R * 1.02, x, y); g.quadraticCurveTo(x - R * .16, c + R * 1.02, x + R * Math.cos(Math.PI / 2 + .42), c + R * Math.sin(Math.PI / 2 + .42)); g.fill(); g.shadowColor = 'transparent';
  const s = g.createLinearGradient(x, c - r, x, c + r); s.addColorStop(0, a); s.addColorStop(1, b); g.fillStyle = s; g.beginPath(); g.arc(x, c, r, 0, TAU); g.fill();
  g.translate(x, c); g.scale(r / 12.4, r / 12.4); g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round'; (SHOW[kind] || SHOW.busy)(g, t); g.restore();
}
/** The dock on the map: its tower, the tray in front of it, and the vacuum when it's in. t: seconds while it charges, otherwise null. */
export function dock(g, x, y, inside, t = null) {
  const box = (w, h, top, r, a, b) => { const s = g.createLinearGradient(0, top, 0, top + h); s.addColorStop(0, a); s.addColorStop(1, b); g.fillStyle = s; g.beginPath(); g.roundRect(-w / 2, top, w, h, r); g.fill(); };
  g.save(); g.setLineDash([]); g.translate(x, y); g.shadowColor = 'rgba(0,0,0,.3)'; g.shadowBlur = 5; g.shadowOffsetY = 1; box(17, 11, 0, [0, 0, 3, 3], '#1f8f63', '#37bd8c'); box(20, 12, -11, 2.6, '#45d3a0', '#27a676'); g.shadowColor = 'transparent';
  g.fillStyle = '#fff'; g.globalAlpha = t === null ? 1 : .62 + .38 * Math.sin(t * 3.2); g.beginPath(); for (const [i, [a, b]] of [[1.400, -9.6], [-3.4, -4.5], [-.2, -4.5], [-1.400, -.6], [3.4, -5.700], [.2, -5.700]].entries()) i ? g.lineTo(a, b) : g.moveTo(a, b); g.closePath(); g.fill(); g.globalAlpha = 1;
  if (inside) { g.beginPath(); g.arc(0, 6.500, 5.600, 0, TAU); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.arc(0, 5.300, 1.700, 0, TAU); g.fillStyle = '#cfd3d8'; g.fill(); } g.restore();
}
