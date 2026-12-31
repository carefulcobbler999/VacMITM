/* The controls for how it cleans: what it does, suction, water, how often and the route. The panel on Clean and the form of a planned clean both use them,
   so a level is always offered in both. A press or a slide arrives as an action with the name of the setting, with `pre` in front: 'suction', or 'fsuction' in the form. */
import { esc, ic, bare, TAB, ACT, tab } from './kit.js';
import { can, suctions, waters, routes, waterName } from './how.js';
import { modeSign } from './signs.js';
import { STEPS, stepOf, waterAt } from '../../shared/levels.ts';

const SIGN = { suction: { quiet: 'quiet', standard: 'fan1', strong: 'fan2', max: 'fan3', 'max+': 'fan4' }, water: { low: 'drop1', medium: 'drop2', high: 'drop3', extreme: 'drop4' } };
const off = () => bare.on ? ' disabled' : '';
/* A few levels next to each other, each with its name. The one that's on is lit. */
export const track = (pre, k, title, list, value) => {
  const id = `l-${pre}${k}`, on = v => String(v) === String(value);
  return `<div class="level"><p id="${id}">${title}</p><div class="track${SIGN[k] ? ' pics' : ''}" role="radiogroup" aria-labelledby="${id}">${list.map(([v, t]) => `<button role="radio" aria-checked="${on(v)}" tabindex="${on(v) ? 0 : -1}" data-do="${pre}${k}" data-v="${v}"${off()}>${SIGN[k] ? ic(SIGN[k][v]) : ''}<span>${esc(t)}</span></button>`).join('')}</div></div>`;
};
/* Water in fine steps. A press on a drop is one step. */
const say = step => `${waterName(waterAt(step))} · ${step}`;
const slide = (pre, value) => {
  const n = stepOf(value), id = `l-${pre}water`, drop = (to, sign, t) => `<button data-do="${pre}water" data-v="${to}" aria-label="${t}"${to < 1 || to > STEPS || bare.on ? ' disabled' : ''}>${ic(sign)}</button>`;
  return `<div class="level"><p id="${id}">Water<b data-says="${pre}water">${esc(say(n))}</b></p><div class="slide">${drop(n - 1, 'drop1', 'Less water')}<input type="range" id="r-${pre}water" min="1" max="${STEPS}" value="${n}" data-slide="${pre}water" style="--at:${(n - 1) / (STEPS - 1)}" aria-labelledby="${id}" aria-valuetext="${esc(say(n))}"${off()}>${drop(n + 1, 'drop3', 'More water')}</div></div>`;
};

/** The volume, in steps of 5%. It stands in Settings, with its own title. */
export const volumeSlide = n => `<div class="slide"><input type="range" id="r-volume" min="0" max="100" step="5" value="${n}" data-slide="volume" style="--at:${n / 100}" aria-labelledby="l-volume" aria-valuetext="${SAYS.volume(n)}"${off()}></div>`;

/** h: the choice now. one: only for one room. mid: while it's cleaning, so only what can be changed on the way. most: how often at most. */
export function levels(h, { pre = '', one = false, mid = false, most = 2 } = {}) {
  const c = can(), kinds = [['vac', 'Vacuum'], ['mop', 'Mop'], ['both', 'Vac & Mop'], c.first && !mid && ['first', 'Vac, then Mop']].filter(Boolean), kind = h.type === 'both' && h.first && !mid ? 'first' : h.type;
  const often = !mid && (!one || c.roomTimes) && (!h.first || c.firstTwice) && track(pre, 'times', 'Passes', Array.from({ length: most }, (_, i) => [i + 1, '×' + (i + 1)]), h.times), ways = routes(h, c), way = c.route && !mid && ways.length > 1 && track(pre, 'route', 'Route', ways, h.route);
  return `<div class="box">${c.mop ? `<div class="kinds" role="radiogroup" aria-label="What it does">${kinds.map(([k, t]) => `<button role="radio" aria-checked="${k === kind}" tabindex="${k === kind ? 0 : -1}" data-do="${pre}type" data-v="${k}"${off()}>${k === kind ? modeSign(k, !bare.on, h.suction) : ''}${esc(t)}</button>`).join('')}</div>` : ''}${[
    h.type !== 'mop' && track(pre, 'suction', 'Suction', suctions(h, c), h.suction), c.mop && h.type !== 'vac' && (c.wet.slide ? slide(pre, h.water) : track(pre, 'water', 'Water', waters(c), h.water)),
    often && way && most < 3 && ways.length < 4 ? `<div class="pair">${often}${way}</div>` : (often || '') + (way || '')].filter(Boolean).join('')}</div>`;
}
/** What a press means for the choice: { suction: 'max' } */
export const picked = (k, v) => k === 'type' ? { type: v === 'first' ? 'both' : v, first: v === 'first' } : k === 'times' ? { times: +v } : k === 'water' ? { water: Number(v) ? waterAt(+v) : v } : { [k]: v };

/* A slider shows its value while it moves, and counts once it's let go. In between nothing may be drawn over it, see `sliding`. */
let held = null;
export const sliding = box => !!held && box.contains(held);
export const SAYS = { water: say, volume: n => n ? n + '%' : 'Off' };                   // what stands next to a slider, by the end of its name
document.addEventListener('input', e => {
  const el = e.target.closest?.('[data-slide]'); if (!el) return; held = el; const k = Object.keys(SAYS).find(x => el.dataset.slide.endsWith(x)), text = SAYS[k](+el.value), out = document.querySelector(`[data-says="${el.dataset.slide}"]`);
  el.style.setProperty('--at', (el.value - el.min) / (el.max - el.min)); el.setAttribute('aria-valuetext', text); if (out) out.textContent = text;
});
for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, () => setTimeout(() => { held = null; }));   // also when it was let go where it began
document.addEventListener('change', e => {
  const el = e.target.closest?.('[data-slide]'); if (!el) return; held = null; const k = el.dataset.slide; (TAB[tab]?.acts?.[k] || ACT[k])?.(el, el.value);
});
