/* The first time: four short screens before the first drive through the home. They open by themselves once, only for a vacuum that has no map yet,
   and stay behind "Before the first clean" until it has one. The switches are the same ones as in Settings and Manage Maps. */
import { TAB, ACT, tab, bare, esc, ic, keep, toast } from './kit.js';
import { live, on, name, call } from './live.js';
import { mapSavingEnabled, multiLevelEnabled } from '../../shared/codes.ts';
import { need, told, paint, repaint, flush, toggle, shown, save, waiting, askingLine, offline, away } from './dock.js';
import { NEEDS, rows, acts } from './settings.js';
import { dockCan, resting, lookNow } from './map.js';
import { placeRug } from './pictures.js';
import { can } from './how.js';

let at = 0, busy = false;
const say = (action, args) => { const duid = live.duid; return () => call(action, args, duid); }, status = () => live.snap?.status || {};
const tip = (icon, title, text) => `<li>${ic(icon)}<div><b>${title}</b><p>${text}</p></div></li>`;
const card = body => body ? `<section class="ds-card">${body}</section>` : '';
/* Each screen: [title, what stands on it]. A setting the vacuum doesn't have is left out. */
const STEPS = [
  ['Before it cleans', () => `<ul class="tips">${tip('cable', 'Pick up small things', 'Cables, socks, toys and thin rugs with long fringes.')}${tip('sill', 'Open the doors', 'It only finds rooms it can drive into.')}${dockCan().wash ? tip('drop2', 'Fill the clean water tank', 'And check that the dirty water tank is empty.') : can().mop ? tip('drop2', 'Fill the water tank', 'With clean water only.') : ''}${tip('dock', 'Give the dock some room', 'Against a wall, with nothing in front of it.')}</ul>`],
  ['Your home', () => card(rows.pets()) + card(rows.carpet()) + card([
    mapSavingEnabled(status()) === undefined ? '' : toggle('keepmaps', 'Keep the map', shown('keepmaps', mapSavingEnabled(status())), 'Without it there are no rooms to choose from.'),
    multiLevelEnabled(status()) === undefined ? '' : toggle('floors', 'More than one floor', shown('floors', multiLevelEnabled(status())), 'It keeps a map for each floor.')].join(''))],
  ['Sound and quiet', () => card(rows.sound()) + card(rows.quiet())],
  ['Make the map', () => `<div class="intro"><div class="intro-pic">${ic('layers')}</div><p>${esc(name())} drives through every room once to draw the map. It doesn't clean on that trip.</p></div>`]
];
const html = () => {
  const [title, body] = STEPS[at], last = at === STEPS.length - 1, ask = at && !last && waiting(NEEDS);
  return `<div class="setup" data-key="step${at}"><p class="dots" role="img" aria-label="Step ${at + 1} of ${STEPS.length}">${STEPS.map((_, i) => `<i${i === at ? ' class="on"' : ''}></i>`).join('')}</p><h2>${title}</h2>${offline() ? away() : ask ? askingLine() : ''}<fieldset${offline() ? ' disabled' : ''}>${body()}</fieldset>
    <div class="two">${at ? '<button class="btn" data-do="su-back">Back</button>' : '<button class="btn" data-do="su-skip">Skip</button>'}${last ? `<button class="btn go" data-do="su-map"${resting() && !busy ? '' : ' disabled'}>${busy ? 'Starting…' : 'Quick mapping'}</button>` : '<button class="btn go" data-do="su-next">Next</button>'}</div>${last ? '<button class="txt" data-do="su-skip">Later</button>' : ''}</div>`;
};
const told_ = () => keep.set('setup', [...new Set([...keep.get('setup', []), live.duid])]);
const step = n => { at = n; const main = document.querySelector('#main'); main.scrollTop = 0; repaint(); };
TAB.setup = {
  draw(main) { if (!live.snap) return; told_(); need(NEEDS); paint(main, html()); placeRug(main, lookNow()); },
  live(what) { if (what === 'own' || what === 'map') return; need(NEEDS.filter(a => !told(a)), 15e3); const main = document.querySelector('#main'); paint(main, html()); placeRug(main, lookNow()); },
  leave() { flush(); at = 0; },
  acts: { ...acts,
    'su-next': () => step(at + 1), 'su-back': () => step(at - 1), 'su-skip': () => { location.hash = 'map'; },
    async 'su-map'() { busy = true; repaint(); try { await call('startMapping'); location.hash = 'map'; } catch (e) { toast(e.message, true); } busy = false; if (tab === 'setup') repaint(); },
    keepmaps() { if (!mapSavingEnabled(status())) save('keepmaps', true, say('enableMapSaving'), () => mapSavingEnabled(status())); else toast('The map is kept. That stays on.'); },
    /* Turning it off means choosing which map stays, so without a map the vacuum can't. */
    floors() { const v = !shown('floors', multiLevelEnabled(status())); if (!v) return toast('You can turn this off once it has a map'); save('floors', v, say('setMultiLevel', { enabled: v, keepMapFlag: null }), () => multiLevelEnabled(status())); }
  }
};
ACT.setup = () => { at = 0; location.hash = 'setup'; };
/* A vacuum without any map: on this device it opens once, by itself. */
const look = () => { const s = live.snap; if (bare.on || tab !== 'map' || document.body.hasAttribute('data-away') || !s?.floorMapsLoaded || s.floorMaps.length || s.unsavedMap || live.map || offline() || !resting() || keep.get('setup', []).includes(live.duid)) return; location.hash = 'setup'; };
on('vac', () => setTimeout(look, 1500));
