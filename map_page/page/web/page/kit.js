/* Shared by every screen: small helpers, going from one screen to another, and one place that hands a click to the right screen. */
import { ICON } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/* cls: how it's called in the style sheet, for the few that have a color of their own */
export const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ''}</svg>`;

export const TAB = {};     // TAB.schedule = { draw(main), acts: { name(el, value) }, live?(what) }
export const ACT = {};     // actions every screen can use
/* The screens. Four of the five menus of the page around this one lead here (dashboard.html); its Home and its list of settings are its own. setup opens by itself, see setup.js */
export const NAMES = { map: 'Clean', schedule: 'Schedule', history: 'Past cleans', dock: 'Dock', settings: 'Settings', setup: 'First-time setup' };
/* The parts of Settings, each a screen: #settings/carpet. In the order and with the names of the vacuum's own app, so nobody has to learn them twice */
export const GROUPS = { alerts: 'Alerts', screen: 'Map on this screen', carpet: 'Carpet Cleaning Setting', floor: 'Floor Cleaning Setting', near: 'Reactive Obstacle Avoidance', pet: 'Pet', maps: 'Manage Maps', voice: 'Voice Assistant', matter: 'Connect to the Matter Network', more: 'More Options', dnd: 'Do Not Disturb Mode' };
const WAS = { clean: 'floor', sound: 'more', light: 'more', power: 'more' };   // how some of them were called before, for a kept address
const TOOLS = { pin: 'pin', drive: 'drive', furn: 'furn', steps: 'steps', rug: 'rug' };     // #map/pin opens the map with that tool, see openAt in map.js
export let tab = '';       // the screen that is open now
export let part = '';      // which part of it: the group of settings, or the past clean
export const heard = [];   // functions told when the screen changes
export const drawn = [];   // functions told when what the vacuum does was drawn anew, see all() in map.js

/* on: no vacuum is added yet. Every screen shows what it has, but with no values, and nothing can be pressed. See blank.js. */
export const bare = { on: false };

/* A row of choices you can read, one of them chosen: opts('suction', [['quiet', 'Quiet'], …], 'quiet', 'Suction') */
export const opts = (name, list, value, label, off = bare.on) => `<div class="opts" role="radiogroup" aria-label="${esc(label || name)}">${list.map(o => {
  const [v, text] = Array.isArray(o) ? o : [o, o], on = String(v) === String(value);
  return `<button role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-do="${name}" data-v="${esc(v)}"${off ? ' disabled' : ''}>${esc(text)}</button>`;
}).join('')}</div>`;
export const sw = (name, on, label, v = '', off = bare.on) => `<button class="sw" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-do="${name}" data-v="${esc(v)}"${off ? ' disabled' : ''}></button>`;

let toastTimer;
/* Home, on the page around this one, can start things here while this page isn't in view. What it says then shows there, and a question brings this page into view. */
const around = () => { try { return document.body.hasAttribute('data-away') && window.parent.vacShell || null; } catch { return null; } };
export function toast(text, bad = false) { const o = around(); if (o) return o.say(text, bad); const t = $('#toast'); t.textContent = text; t.classList.toggle('bad', bad); t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), bad ? 6000 : 2800); }

/* Asks something with a few answers: [[value, text, look], …]. Resolves to the value picked, or '' when it's closed. */
export function askFor(title, text, answers, look = 'two') {   // look: 'two' = next to each other, 'list' = below each other
  around()?.open('map');
  return new Promise(done => {
    const d = document.createElement('dialog'); d.className = 'ask';
    d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="${look}">${answers.map(([v, say, look = '', more = '']) => `<button class="btn ${look}" value="${esc(v)}">${esc(say)}${more ? `<small>${esc(more)}</small>` : ''}</button>`).join('')}</div>`;
    document.body.append(d); d.addEventListener('click', e => { if (e.target === d) d.close(); const b = e.target.closest('button'); if (b) d.close(b.value); });
    d.addEventListener('close', () => { d.remove(); done(d.returnValue); }); d.showModal();
  });
}
/* Asks before something that can't be taken back. Resolves to true or false. */
export const ask = async (title, text, yes, danger = false) => await askFor(title, text, [['', 'Cancel'], ['yes', yes, 'go' + (danger ? ' danger' : '')]]) === 'yes';
/* One of several values, on a phone: a list from the bottom, with a mark on the one that's on. list: [[value, name, what it does], …]. Resolves to the value picked, or ''. */
export function pickOne(title, text, list, value) {
  return new Promise(done => {
    const d = document.createElement('dialog'); d.className = 'ask';
    d.innerHTML = `<h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}<div class="list picking" role="radiogroup" aria-label="${esc(title)}">${list.map(([v, t, more = '']) => `<button class="btn" role="radio" aria-checked="${String(v) === String(value)}" value="${esc(v)}"><span>${esc(t)}${more ? `<small>${esc(more)}</small>` : ''}</span>${ic('check')}</button>`).join('')}<button class="btn quiet" value="">Cancel</button></div>`;
    document.body.append(d); d.addEventListener('click', e => { if (e.target === d) d.close(''); const b = e.target.closest('button'); if (b) d.close(b.value); });
    d.addEventListener('close', () => { d.remove(); done(d.returnValue); }); d.showModal();
  });
}
/* A larger window for a list or a form. Returns the dialog; its clicks reach ACT and the open tab like everywhere else. */
export function windowed(html, label) { const d = document.createElement('dialog'); d.className = 'win'; d.setAttribute('aria-label', label); d.innerHTML = html; document.body.append(d); d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); }); d.addEventListener('close', () => d.remove()); d.showModal(); return d; }

/* Keeps what a person chose in this browser. */
export const keep = { get(k, or) { try { return JSON.parse(localStorage.getItem('map.' + k)) ?? or; } catch { return or; } }, set(k, v) { try { localStorage.setItem('map.' + k, JSON.stringify(v)); } catch { /* private window: for this visit only */ } } };

/* Words and numbers */
export const m2 = n => (n < 10 ? n.toFixed(1).replace('.0', '') : Math.round(n)) + '\u00a0m²';
export const long = min => { min = Math.max(1, Math.round(min)); return min < 60 ? min + '\u00a0min' : Math.floor(min / 60) + '\u00a0h' + (min % 60 ? ' ' + min % 60 + '\u00a0min' : ''); };
export const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1);
export const big = s => s ? s[0].toUpperCase() + s.slice(1) : s;
/* 24-hour or am/pm, the way this browser writes a time */
export const clock = (h, m = 0) => new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const when = ms => { const d = new Date(ms), n = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), ago = Math.round((day(n) - day(d)) / 864e5); return { ago, day: ago === 0 ? 'today' : ago === 1 ? 'yesterday' : d.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' }), time: clock(d.getHours(), d.getMinutes()) }; };

/* An address is a screen, maybe a part of it, and maybe one row in there: #settings/carpet/f-carpet_first */
const top_ = () => {
  const back = (to, out) => `<a class="up" href="${to}"${out ? ' target="_top"' : ''} aria-label="Back">${ic('left')}</a>`, h = t => `<h1>${esc(t)}</h1>`;
  if (tab === 'map') return ''; if (tab === 'settings') return `${part === 'dnd' ? back('#settings/more') : back('/admin#settings', true)}${h(GROUPS[part] || NAMES.settings)}${part === 'carpet' && !bare.on ? `<a class="up to-map" href="#map/rug" aria-label="Carpets on the map">${ic('edit')}</a>` : ''}`; if (tab === 'setup') return h(NAMES.setup);
  // On a phone the planned cleans and the past ones are two halves of one screen.
  const half = (to, t) => `<a href="#${to}"${tab === to ? ' aria-current="page"' : ''}>${t}</a>`; if (tab === 'dock') return h(NAMES.dock);
  return `${tab === 'history' ? back('#schedule') : ''}<h1><span class="phone-only">${NAMES.schedule}</span><span class="pc-only">${NAMES[tab]}</span></h1><nav class="halves phone-only" aria-label="Schedule">${half('schedule', 'Planned')}${half('history', 'Past cleans')}</nav>`;
};
export function go(to) {
  let [name, sub = '', row = ''] = to.split('/'); if (!NAMES[name]) [name, sub] = ['map', '']; if (name === 'settings' && !GROUPS[sub]) sub = WAS[sub] || 'carpet';
  const tool = name === 'map' && TOOLS[sub]; if (name === 'map') sub = '';
  if (tab && (tab !== name || part !== sub || tool)) document.querySelectorAll('dialog.ask[open]').forEach(d => d.close(''));   // a question belongs to the screen it was asked on
  if (tab && (tab !== name || part !== sub)) TAB[tab]?.leave?.();
  const came = tab !== name || part !== sub; tab = name; part = sub; document.body.dataset.tab = name; document.body.dataset.part = sub;
  $('#bar').innerHTML = top_(); const main = $('#main'); main.scrollTop = 0; main.innerHTML = ''; delete main.dataset.now;
  if (came) { main.classList.remove('comes'); void main.offsetWidth; main.classList.add('comes'); }          // it comes in softly, see page.css
  TAB[tab]?.draw(main); heard.forEach(f => f(tab)); if (row) point(row); if (tool) { try { history.replaceState(null, '', '#map'); } catch { /* the same link then works once */ } ACT.openAt?.(null, tool); }
}
/* Goes to one row and lights it up for a moment: from the search, or from another screen */
function point(key) {
  const at = tab + part; let n = 0; const look = setInterval(() => { const el = $(`#main [data-key="${CSS.escape(key)}"]`); if (tab + part !== at || ++n > 40) return clearInterval(look); if (!el) return; clearInterval(look); el.scrollIntoView({ block: 'center' }); const c = 'color-mix(in srgb,var(--blue) 26%,transparent)', on = { background: c, boxShadow: `0 0 0 9px ${c}`, borderRadius: '6px' }; el.animate([on, { ...on, offset: .6 }, {}], { duration: 2200, easing: 'ease-out' }); }, 100);
}
addEventListener('hashchange', () => go(location.hash.slice(1)));
document.addEventListener('click', e => {
  const el = e.target.closest('[data-do]'); if (!el || el.matches(':disabled')) return;
  const f = TAB[tab]?.acts?.[el.dataset.do] || ACT[el.dataset.do]; if (!f) return;
  const { do: d, v } = el.dataset; f(el, v);
  if (!document.contains(el)) $(`[data-do="${d}"][data-v="${CSS.escape(v || '')}"]`)?.focus({ preventScroll: true });   // redrawn: keep the keyboard where it was
});
document.addEventListener('keydown', e => {
  const r = e.target.closest?.('[role=radio]'), step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!r || !step) return;
  const all = $$('[role=radio]', r.parentElement); e.preventDefault(); all[(all.indexOf(r) + step + all.length) % all.length].click();
});
