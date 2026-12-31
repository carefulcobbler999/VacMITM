/* What the vacuum marked on the map by itself: where it keeps getting stuck, drops, and dirty spots. map.js draws them, and shows the card of the one that was tapped. */
import { esc, ic } from './kit.js';
import { live } from './live.js';
import { photoOf } from './photos.js';
import { zoneContains } from '../../shared/map.ts';
import { DRY, marksOf } from '../../shared/marks.ts';

const corners = [0, 1, 2, 3], had = {};
/** [{ kind: 'stuck' | 'drop' | 'dirt', key, p: its place on the map, q: its corners there (not for stuck), from: how the vacuum sent it }]
    Where it got stuck inside a no-go zone it can't get stuck again, so that isn't shown. Kept until the next map, because every frame asks for it. */
export function marks() {
  const { map, home } = live; if (had.map === map && had.home === home) return had.list; let list = [];
  if (map && home) {
    const m = marksOf(map), area = (kind, z, from) => { const q = corners.map(i => home.toUnits(z['x' + i], z['y' + i])); return { kind, key: [kind, ...corners.flatMap(i => [z['x' + i], z['y' + i]])].join(), q, p: [0, 1].map(i => q.reduce((s, c) => s + c[i], 0) / 4), from }; };
    list = [...m.dirt.map(d => area('dirt', d.zone, d)), ...m.drops.map(z => area('drop', z, z)),
      ...m.stuck.filter(s => !map.noGoZones.some(z => zoneContains(z, s.x, s.y))).map(s => ({ kind: 'stuck', key: ['stuck', s.x, s.y].join(), p: home.toUnits(s.x, s.y), from: s }))];
  }
  Object.assign(had, { map, home, list }); return list;
}
/* What each kind is called, what it means, and the button that says the vacuum is wrong */
const SAYS = {
  stuck: () => ['It keeps getting stuck here', 'Make this a no-go zone and it drives around it. You can still move or resize it.', 'Ignore'],
  drop: () => ["There's a drop here", 'It found this by itself and stays away from it.', ''],
  dirt: d => [d.type === DRY ? 'Dry dirt' : 'Wet dirt', `It found this on its last clean and ${d.type === DRY ? 'used more suction' : 'mopped harder'} here.`, 'Not dirt? Ignore it']
};
export const SIGN = { stuck: 'bang', drop: 'ledge', dirt: 'dirt' };
export const markName = m => SAYS[m.kind](m.from)[0];
/** The card of one of them. waiting: the button that was pressed says this for now. stop: why nothing can be changed right now, or ''. */
export function markCard(m, waiting, stop) {
  const [head, text, no] = SAYS[m.kind](m.from), pic = photoOf(m.from.photoId), off = waiting || stop ? ' disabled' : '';
  return `<section class="mark-card"><header><i class="${m.kind}">${ic(SIGN[m.kind])}</i><h2>${head}</h2><button class="closer" data-do="mark-x" aria-label="Close">${ic('x')}</button></header><div class="said">${pic ? `<img src="${pic}" alt="Photo of this spot">` : ''}<p>${text}</p></div>${stop && no ? `<p class="about">${esc(stop)}</p>` : ''}${
    no ? `<div class="do"><button class="btn" data-do="mark-no"${off}>${waiting ? esc(waiting) : no}</button>${m.kind === 'stuck' ? `<button class="btn go" data-do="mark-zone"${off}>Make a no-go zone</button>` : ''}</div>` : ''}</section>`;
}
