/* Clean: the map, and what stands around it: what the vacuum is doing, what to clean, its dock, and the round button that starts or pauses it. */
import { modeSign } from './signs.js';
import { CLEANING_STATES, newFeatureBit } from '../../shared/codes.ts';
import { TO_EMPTY } from '../../shared/docks.ts';
import { DockCapabilities } from '../../shared/dock.ts';
import { $, $$, esc, ic, sw, TAB, ACT, tab, heard, drawn, toast, keep, bare, askFor, m2, long, and, big, when } from './kit.js';
import { live, on, call, run, name, choose, reconnect } from './live.js';
import { thingsOf, furnitureOf, wayOf, covered, boxOf } from './home.js';
import { Floor } from './floor.js';
import { quicken } from './fast.js';
import { FEET } from './zones.js';
import { now, dockSays, percent, leftText, fullText, problem } from './state.js';
import { moreRows, moreNames, moreAsks, askMore } from './more.js';
import { HOW, TYPE, can, fit, howNow, howOfRoom, sayNow, smartNow, suctionName, waterName } from './how.js';
import { levels, picked, sliding } from './picks.js';
import { marks, markCard, markName } from './marks.js';
import * as E from './edit.js';
import * as schedule from './schedule.js';
import * as dock from './dock.js';

/* What a person is putting together: what to clean and how. The way of cleaning is kept on the server, so a phone and a PC show the same one, and in this browser until the server has answered.
   plan: same = one way for all rooms, rooms = each room its own, smart = the vacuum decides. per: what was changed for single rooms, sel: the room whose settings show. */
const J = { target: 'all', picks: [], zones: [], routine: null, plan: keep.get('plan', 'same'), how: { ...HOW, ...keep.get('how', {}) }, per: {}, sel: null };
let sending = 0;
function keepChoice() {
  keep.set('plan', J.plan); keep.set('how', J.how); clearTimeout(sending); const duid = live.duid, mine = sending = setTimeout(() => { call('choose', { plan: J.plan, how: J.how }, duid).catch(() => {}).then(() => { if (sending === mine) sending = 0; }); }, 400);
}
on('own', () => { const c = live.own?.choice; if (c && !sending) { J.plan = c.plan; J.how = { ...HOW, ...c.how }; } });
let floor = null, three = false, v = now(), waiting = null, was = null;
let picking = false;   // on a phone: the choices for a clean are open. On a PC they always are
let sheet = '';        // what came up over everything: '' | 'more' = more options | 'mode' = changing the clean that runs | 'dock'
let open = false;      // the list of rooms in the panel, while it's cleaning
let marked = '';       // the card of something it marked on the map is open: which one, see marks.js
let plan_ = null;      // and the no-go zone it would get
const mark = () => marked && marks().find(m => m.key === marked) || null;
/* Opens a card and moves the map close to that place, once the card has its height. Closing it shows the whole map again. */
function openMark(m) { marked = m.key; plan_ = m.kind === 'stuck' ? E.zoneFor(m) : null; sheet = ''; if (!live.snap.floorMapsLoaded) call('fetchFloorMaps').catch(() => {}); all(); requestAnimationFrame(() => requestAnimationFrame(() => { if (marked !== m.key || !floor) return; const [x, y] = m.p; floor.size(); floor.near([x - 30, y - 30, x + 30, y + 30]); })); }
function closeMark() { if (!marked) return; marked = ''; if (!tool()) floor?.whole(); }

const tool = () => E.tool?.name || '', home = () => live.home, rooms = () => live.home?.rooms || [];
/* A phone gets the map over the whole screen with everything on top of it. More room than that: a column on the right. */
const wide = () => { const { clientWidth: w, clientHeight: h } = $('.page'), b = document.body; return w >= 720 || w >= 540 && w > h || b.dataset.tab === 'settings' && b.hasAttribute('data-framed') && !b.hasAttribute('data-narrow'); };   // beside the list of settings it's never the one of a phone
let size = null; const shape = () => { size = wide(); document.body.classList.toggle('pc', size); document.body.classList.toggle('phone', !size); }; shape();
/* The page stands in a frame of the dashboard, and a frame isn't told about the notch and the bar at the bottom of an iPhone. So the page around it is asked. */
function notch() {
  const px = side => { try { const d = top.document, p = d.createElement('i'); p.style.cssText = `position:fixed;visibility:hidden;width:1px;height:env(safe-area-inset-${side},0px)`; d.body.append(p); const n = p.getBoundingClientRect().height; p.remove(); return n; } catch { return 0; } };
  const f = window.frameElement?.getBoundingClientRect(), put = (k, n) => document.documentElement.style.setProperty(k, Math.max(0, Math.round(n)) + 'px'); put('--sat', px('top') - (f?.top || 0)); put('--sab', px('bottom') - (f ? top.innerHeight - f.bottom : 0));
}
notch(); addEventListener('resize', notch);

const roomName = id => home()?.room[id]?.name || "a room that's no longer on the map";
const choosing = () => !!v.rest && !tool() && (size || picking);
const how = id => { const h = fit(plan() === 'rooms' && id ? J.per[id] || howOfRoom(id) || J.how : J.how); return h.times > 2 && J.target !== 'zones' ? { ...h, times: 2 } : h; };   // three times is only for an area
const zoneM2 = z => Math.abs((z.a[0] - z.b[0]) * (z.a[1] - z.b[1])) * .0025;
const routine = () => (live.own?.saved || []).find(s => s.id === J.routine);
const area = () => { const of = l => l.reduce((s, id) => s + (home().room[id]?.m2 || 0), 0); return !home() ? 0 : J.target === 'rooms' ? of(J.picks) : J.target === 'zones' ? J.zones.reduce((s, z) => s + zoneM2(z), 0) : J.target === 'routines' ? routine() ? routine().rooms.length ? of(routine().rooms) : home().m2 : 0 : home().m2; };
/* Only once it has learned from its past cleans how long a square meter takes. */
const minutes = () => {
  const p = live.own?.pace; if (!p || !area()) return 0;
  const m = p * (J.target === 'routines' ? area() * (!routine()?.plan && routine()?.how.times || 1) : plan() === 'smart' ? area() : plan() === 'rooms' ? (J.target === 'rooms' ? J.picks : rooms().map(r => r.id)).reduce((s, id) => s + (home().room[id]?.m2 || 0) * how(id).times, 0) : area() * how().times);
  return m > 90 ? Math.round(m / 30) * 30 : Math.max(5, Math.round(m / 5) * 5); };
const size_ = () => [area() ? m2(area()) : '', minutes() ? 'about ' + long(minutes()) : ''].filter(Boolean).join(', ');

/* Changes a part of the page only when it says something new. What someone is typing in, and where they scrolled to, stays. */
const put = (sel, html) => {
  const el = $(sel); if (el.dataset.now === html || sliding(el)) return; const f = el.contains(document.activeElement) ? document.activeElement : null, typed = f?.matches('input:not([type=range])') ? [f.value, f.selectionStart, f.selectionEnd] : null, at = $$('[data-scroll]', el).map(x => [x.dataset.scroll, x.scrollTop, x.scrollLeft]); el.innerHTML = html; el.dataset.now = html;
  if (el.id === 'start' || el.id === 'jobs') for (const a of el.getAnimations({ subtree: true })) a.startTime = 0;   // what turns goes on where it was
  for (const [k, y, x] of at) { const s = $(`[data-scroll="${k}"]`, el); if (s) { s.scrollTop = y; s.scrollLeft = x; } }
  if (f?.id) { const n = $('#' + f.id, el); if (n) { n.focus({ preventScroll: true }); if (typed) { n.value = typed[0]; try { n.setSelectionRange(typed[1], typed[2]); } catch { /* not a text field */ } } } }
};

/* ---- On top: what it's doing, its battery, and what to look at ---- */
const scene = new Scene(); let picks = {}; // the color or dock the owner picked on My vacuum
fetch('/admin/api/progress').then(r => r.json()).then(r => { picks = r.pictures || {}; drawVac(); }).catch(() => {});
const lookOf = (duid, model) => { const code = (model || '').split('.').pop(); return picks[duid] in Scene.LOOKS ? picks[duid] : LOOK_OF[code] || 'edge'; };
const preview = () => { try { return localStorage.getItem('previewModel'); } catch { return null; } };   // the model someone picked on Overview, before there is a vacuum
export const lookNow = () => bare.on ? lookOf(live.devices[0]?.duid, live.devices[0]?.model || preview()) : lookOf(live.duid, live.snap?.model);
/* The title says what it's doing in two or three words. A problem has its own words, those stand below it. */
const TITLE = { stuck: 'Stopped', trouble: 'Needs your help', link: 'No connection', offline: 'Not answering', slow: 'Charging', dock: 'The dock needs you', unsaved: 'New map', emptying: 'Emptying its dust' }, JOB = { all: 'Whole home clean', rooms: 'Room clean', zones: 'Area clean', spot: 'Spot clean' };
const title = () => v.key === 'cleaning' ? live.own?.job?.name || JOB[live.own?.job?.target] || 'Cleaning' : TITLE[v.key] || v.head;
const battery = (n, on) => `<svg viewBox="0 0 26 13" aria-hidden="true"><rect x=".7" y=".7" width="21" height="11.600" rx="3.200" fill="none" stroke="currentColor" stroke-width="1.300"/><rect x="23.200" y="4" width="1.800" height="5" rx=".9" fill="currentColor"/><rect x="2.600" y="2.600" width="${(17.2 * n / 100).toFixed(1)}" height="7.800" rx="1.600" fill="${n <= 20 && !on ? 'var(--bad)' : on ? 'var(--good)' : 'currentColor'}"/>${on && n < 100 ? '<path class="zap" d="M12.500.8 7.300 7.300h3.200l-.9 4.900 5.300-6.600h-3.200z"/>' : ''}</svg>`;
function nextUp() { const p = v.key === 'cleaning' && home() ? progress() : null; return !p ? '' : p.next ? 'Next: ' + roomName(p.next) : p.now && p.sure ? redo().length ? 'Then ' + sayRedo() : 'Then it goes home' : ''; }
/* What the bubble beside the picture says: { tone, head, text, fix, to, close, does: [action, text] }, or null when there is nothing to add. close: the action of its cross */
function bubble() {
  if (!v.tone && v.rest && live.own?.mapped && E.canSteps()) return { tone: 'good', head: 'Your new map is ready', text: `Set it up in ${E.howMany()} short steps.`, does: ['steps', 'Start'], close: 'nosteps' };
  if (v.tone) return { tone: v.tone, head: v.head, text: v.why, fix: v.fix }; const last = live.own?.last, rests = v.rest && !v.away;
  if (last && rests && Date.now() - last.at < 12 * 36e5 && keep.get('read', 0) !== last.at) return { tone: last.end === 'ok' ? 'good' : '', head: last.end === 'ok' ? 'Finished cleaning' : 'The clean ended early', text: [last.m2 && m2(last.m2), last.min && long(last.min)].filter(Boolean).join(' in '), to: 'history', close: 'read' };
  const why = v.why || (size ? nextUp() : ''); return why && (size || v.key !== 'ready') ? { text: why } : null;
}
function drawVac() {
  const look = lookNow(), box = scene.show(look, v.pic, bare.on ? 'A vacuum in its dock' : `${name()}: ${v.head}`), view = tool() && !size ? E.toolView() : null, pic = $('#pic'); if (box.parentElement !== pic) pic.replaceChildren(box);
  const b = v.battery, all = (live.devices || []).filter(d => d.paired && !d.unpaired), charging = ['charging', 'drying', 'refill', 'slow', 'ready'].includes(v.key), more = v.job ? leftText() : charging ? fullText() : '', t = title();
  const who = all.length > 1 ? `<select aria-label="Vacuum" data-pick="vacuum">${all.map(d => `<option value="${esc(d.duid)}"${d.duid === live.duid ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : '';
  put('#back', view ? ic('left') : ''); $('#back').hidden = !view;
  put('#words', view ? `<h1 class="mid">${view.title}</h1>` : `<h1 class="${t.length > 27 ? 'long' : t.length > 19 ? 'mid' : ''}">${esc(t)}</h1><div class="bat num">${b === null ? bare.on ? '' : `<span>${esc(name())}</span>` : `${battery(b, charging)}<span>${b}%${more ? ', ' + esc(more[0].toLowerCase() + more.slice(1)) : ''}</span>`}${who}</div>`);
  put('#rounds', view ? view.rounds || '' : canEdit() ? `<button class="round" data-do="edit" aria-label="Edit the map">${ic('edit')}</button>` : '');
  const s = view ? null : bubble(), text = s && `${s.head ? `<b class="${s.tone}">${esc(s.head)}</b>` : ''}${s.text ? esc(s.text) : ''}${s.fix?.length ? `<ol class="fix">${s.fix.map(x => `<li><span>${esc(x)}</span></li>`).join('')}</ol>` : ''}`;
  put('#bubble', view?.tip ? `<p class="tip ${view.bad ? 'bad' : ''}">${view.tip}</p>` : s ? `<div class="bubble">${s.to ? `<a href="#${s.to}">${text}</a>` : text}${s.does ? `<button class="btn go" data-do="${s.does[0]}">${s.does[1]}</button>` : ''}${s.close ? `<button class="close" data-do="${s.close}" aria-label="Close">${ic('x')}</button>` : ''}</div>` : '');
  pic.hidden = !size && !!view; pic.classList.toggle('alone', !s); document.body.dataset.tool = view ? view.name : tool(); if (!tool()) delete document.body.dataset.tool;
}
const glance = () => {
  const due = dock.due?.() || [], plan = schedule.nextText?.(), last = live.own?.last, row = (t, x, to) => `<div><dt>${t}</dt><dd><a href="#${to}">${esc(x)}</a></dd></div>`;
  const html = (live.own ? row('Next clean', plan ? big(plan.split(',')[0]) : 'None planned', 'schedule') : '') + (last ? row('Last clean', `${big(when(last.at).day)}, ${m2(last.m2)}`, 'history') : '') + (live.snap?.consumables && !bare.on ? row(due.length ? 'Needs attention' : 'Parts', due.length ? due.join(', ') : 'All fine', 'dock') : ''); return html ? `<dl class="glance num">${html}</dl>` : '';
};

/* ---- The dock: only the buttons for what this dock can do ---- */
export function dockCan() {
  const s = live.snap, type = s?.status.dockType; if (!s || !type) return { empty: false, wash: false, dry: false };
  return { empty: true, wash: new DockCapabilities(s.model, s.featureSet, s.newFeatureSet).washModes(type, s.status.dockStatus).length > 1, dry: s.dockSettings.mopDrying !== null };
}
export function trio(icons) {
  const c = dockCan(), off = bare.on || !v.rest || v.away || waiting || tool() === 'drive', dry = v.key === 'drying' || live.snap?.status.dryStatus === 1, b = (act, icon, t) => `<button class="btn${act === 'dry' && dry ? ' hot' : ''}" data-do="${act}"${off ? ' disabled' : ''}>${icons ? ic(icon) : ''}${waiting?.act === act ? esc(waiting.text) : t}</button>`;
  return c.empty || c.wash || c.dry ? `<div class="trio">${c.empty ? b('empty', 'bin', 'Empty dust') : ''}${c.wash ? b('wash', 'wash', 'Wash mop') : ''}${c.dry ? b('dry', 'dry', dry ? 'Stop drying' : 'Dry mop') : ''}</div>` : '';
}
/* A dock names one problem at a time. With a problem, nothing is said about the rest. */
function dockHtml() {
  const c = dockCan(), s = live.snap?.status || {}, code = s.dockErrorStatus, says = dockSays(v), look = lookNow(), here = [c.wash && ['Clean water', [38]], c.wash && ['Dirty water', [39, 44]], c.empty && ['Dust bag', [34, 46]]].filter(Boolean), line = ([t]) => `<li>${t}<b class="good">OK</b></li>`;
  const [head, fix] = code ? problem(code) : ['', []], list = code ? `<div class="bubble"><b class="warn">${esc(head)}</b><ol class="fix">${fix.map(x => `<li><span>${esc(x)}</span></li>`).join('')}</ol></div>` : code === 0 && !says.text.startsWith("Can't") ? `<ul>${here.map(line).join('')}</ul>` : `<p>${esc(says.text)}</p>`;
  return `<header><h2>Dock</h2><button class="closer" data-do="shut" aria-label="Close">${ic('x')}</button></header><div class="dockbox"><img src="/admin/pictures/${look}-dock.webp" alt="">${list}</div>${trio(true)}<div class="golist">${v.key === 'drying' && says.text ? `<p>${ic('dry')}<span>${esc(says.text)}</span></p>` : ''}<a href="#dock">${ic('gear')}<span>Dock settings and parts</span>${ic('right')}</a></div>`;
}

/* ---- What to clean and how. On a phone the button Clean opens it over the lower part of the map, so rooms can still be tapped. On a PC it always stands beside the map. ---- */
const plansNow = () => { const c = can(); return [c.smart && 'smart', 'same', c.mop && (rooms().length || bare.on) && (J.target === 'all' || J.target === 'rooms') && 'rooms'].filter(Boolean); };
const plan = () => !bare.on && plansNow().includes(J.plan) ? J.plan : 'same';
const TARGETS = () => [['all', 'Whole home', 'whole'], ...(rooms().length || bare.on ? [['rooms', 'Rooms', 'rooms']] : []), ...(home() || bare.on ? [['zones', 'Area', 'area']] : []), ['routines', 'Saved', 'saved']];
/* One sentence that says what gets cleaned, and which room the settings below are for */
function promise() {
  const all_ = J.target === 'all', what = `It cleans <b>${all_ ? 'every room' : 'only the rooms you pick'}</b>`; if (plan() === 'rooms' && J.sel) return `${what}. Settings for <b>${esc(roomName(J.sel))}</b>:`;
  return all_ ? what + '.' : J.target === 'rooms' ? what + (J.picks.length > 1 ? '.' : ', here or on the map.') : J.target === 'routines' ? (live.own?.saved || []).length || bare.on ? 'It runs <b>a clean you saved</b>, with its own settings.' : 'Keep a clean you do often, and start it here with one press.'
    : J.zones.length ? `It cleans <b>only ${J.zones.length === 1 ? 'this area' : 'these areas'}</b>. Drag to move one, tap it to take it away.` : 'Draw a box on the map, or tap it for one spot. It cleans <b>only that</b>.';
}
/* The rooms. A press picks one, another press takes it out again. With each room its own way, the first press on a picked one shows its settings. */
function roomChips(own) {
  const all_ = J.target === 'all', list = rooms().map(r => { const i = J.picks.indexOf(r.id), on = all_ || i >= 0, s = brief(how(r.id)), now = own && on && r.id === J.sel; return `<button class="chip${now ? ' now' : ''}" ${all_ ? `role="radio" aria-checked="${now}" data-do="sel"` : `aria-pressed="${on}" data-do="pick"`} data-v="${r.id}">${i >= 0 && !all_ && J.picks.length > 1 ? `<i>${i + 1}</i>` : ''}<span>${esc(r.name)}${own && on ? `<small>${esc(s[0])}, ${esc(s[1])}</small>` : ''}</span></button>`; });
  return `<div class="rooms${own ? ' own' : ''}" data-scroll="rooms" role="${all_ ? 'radiogroup' : 'group'}" aria-label="Rooms">${list.join('')}</div>`;
}
function pickHtml() {
  const t = J.target, p = plan(), own = p === 'rooms', off = bare.on ? ' disabled' : '', list = t === 'rooms' ? J.picks : rooms().map(r => r.id); if (own && !list.includes(J.sel)) J.sel = list[0] ?? null;
  const both = p !== 'smart' && plansNow().includes('rooms') && (own || t === 'all' || J.picks.length > 1), draws = t === 'zones' && !J.zones.length && !size;   // the map needs the room while someone draws
  return `<div class="pick" data-scroll="pick"><div class="tiles" role="radiogroup" aria-label="What to clean">${TARGETS().map(([k, name_, icon]) => `<button role="radio" aria-checked="${k === t}" tabindex="${k === t ? 0 : -1}" data-do="target" data-v="${k}"${off}>${ic(icon)}<span>${name_}</span></button>`).join('')}</div><div class="promise"><p aria-live="polite">${promise()}</p>${both ? `<button data-do="plan" data-v="${own ? 'same' : 'rooms'}"${off}>${own ? 'Same for all' : 'Set each room'}</button>` : ''}</div>`
    + (t === 'routines' ? routines() : (!bare.on && rooms().length && (t === 'rooms' || t === 'all' && own) ? roomChips(own) : '')
      + (draws ? '' : `<hr>${p === 'smart' ? `<div class="smart"><p><b>SmartPlan is on.</b> ${esc(name())} picks suction, water and route itself.</p><button class="btn" data-do="plan" data-v="same">Pick myself</button></div>` : levels(how(J.sel), { most: t === 'zones' ? 3 : 2, one: own })}`))
    + (draws || t === 'routines' ? '' : `<button class="more" data-do="more"><b>More options</b><span>${moreNames()}</span>${ic('right')}</button>`) + '</div>';
}
/* The button that starts it, with what and about how long */
const ready = () => J.target === 'all' || !!(J.target === 'rooms' ? J.picks.length : J.target === 'zones' ? J.zones.length : routine());
function startHtml(hold) {
  const n = J.picks.length, m = minutes(), what = J.target === 'rooms' ? n <= 2 ? and(J.picks.map(roomName)) : n + ' rooms' : J.target === 'zones' ? J.zones.length === 1 ? 'One area' : J.zones.length + ' areas' : J.target === 'routines' ? routine()?.name || '' : 'Whole home';
  const say = ready() ? [what, m ? 'about ' + long(m) : area() ? m2(area()) : ''].filter(Boolean).join(', ') : { rooms: 'Pick a room first', zones: 'Draw an area first', routines: (live.own?.saved || []).length ? 'Pick a saved clean first' : 'Nothing is saved yet' }[J.target];
  return `<button class="starter" data-do="start"${hold || (!ready() || bare.on ? ' disabled' : '')}><span class="ring${ready() && !bare.on ? ' run' : ''}">${ic('go')}</span><b>${waiting?.act === 'start' ? esc(waiting.text) : 'Start cleaning'}</b><small>${esc(say)}</small></button>`;
}
/* More options, over the choices */
const moreHtml = (rows_ = moreRows()) => `<div class="how">${rows_ ? `<div class="box tall">${rows_}</div><p class="about">${esc(name())} keeps these for every clean, until you change them.</p>` : `<p class="about">${esc(name())} ${moreAsks() ? "hasn't said what it has here" : 'has nothing more to set here'}.</p>`}</div><div class="golist">${plansNow().includes('smart') ? `<div>${ic('star')}<span>SmartPlan<small>${plan() === 'smart' ? 'On. The vacuum decides for you.' : 'Off. The vacuum would decide for you.'}</small></span>${sw('plan', plan() === 'smart', 'SmartPlan', plan() === 'smart' ? 'same' : 'smart')}</div>` : ''}${keepable() ? `<button data-do="keep">${ic('plus')}<span>Save as a routine</span>${ic('right')}</button>` : ''}<a href="#settings/floor">${ic('gear')}<span>More cleaning settings</span>${ic('right')}</a></div>`;
const changeHtml = () => (changeable() ? `<div class="how">${levels(howNow(), { mid: true })}<p class="about">Changes the rest of this clean.</p></div>` : `<p class="about">${esc(usesNow())}</p>`) + `<div class="golist"><a href="#settings/floor">${ic('gear')}<span>More cleaning settings</span>${ic('right')}</a></div>`;
const keepable = () => !v.job && !bare.on && home() && (J.target === 'all' || J.target === 'rooms' && J.picks.length);
/* How it cleans in two short words and a sign: ['Vacuum', 'Max', 'vac']. Without a `how` it's about the clean that runs. */
const KIND = { both: 'Vac & Mop', vac: 'Vacuum', mop: 'Mop' };
function brief(h) {
  const id = progressId(), set = h || (live.snap ? howNow() || !smartNow() && id && howOfRoom(id) : how()); if (!set) return [smartNow() ? 'SmartPlan' : 'Room by room', '', 'both', 'standard'];
  const first = set.type === 'both' && set.first; return [first ? 'Vac, then Mop' : KIND[set.type], (set.type === 'mop' ? waterName(set.water) + (h ? '' : ' water') : suctionName(set.suction)) + (h && set.times > 1 ? `, ×${set.times}` : ''), first ? 'first' : set.type, set.suction];
}
const progressId = () => v.job && live.snap ? progress().now : null;

/* ---- Changing the clean while it runs. The buttons stand by Pause and Send home; a tap on a room of the map offers the same for that room.
   The server does the work, also after this page is closed, see server/vacmitm.ts ---- */
let aim = false;                                                                 // the next tap on the map is the spot to clean now
const skips = () => live.own?.skip || { rooms: [], passed: [], had: [], early: null }, isOut = id => { const s = skips(); return !s.had.includes(id) && (s.rooms.includes(id) || s.passed.includes(id)); };
const canSkip = () => can().skip && v.job && progress().ids.length > 0 && !live.snap?.offlineMap, canNow = () => can().area && v.key === 'cleaning' && rooms().length > 0 && !live.snap?.offlineMap;
const soon = async ok => { if (await ok) setTimeout(follow, 1500, true); };           // then the list of rooms is read again
const skipOne = (id, on) => soon(ask('skip', 'Skipping…', 'skip', { id, on }, on ? progress().now === id ? `It leaves ${roomName(id)} now` : `It skips ${roomName(id)}` : `It cleans ${roomName(id)} after all`));
const mmBox = (a, b) => { const p = home().toMm(...a), q = home().toMm(...b), c = n => Math.max(0, n); return { x1: c(Math.min(p[0], q[0])), y1: c(Math.min(p[1], q[1])), x2: Math.max(p[0], q[0]), y2: Math.max(p[1], q[1]) }; };
function roomNow(id) {
  const b = boxOf(home(), id), p = progress(); if (!b) return toast('That room is too small for this', true);
  // If the area covers the whole room, its own turn later is left out: once is enough.
  const whole = b.share > .93 && p.ids.includes(id) && !p.done.has(id) && p.now !== id;
  soon(ask('now', 'Sending…', 'areaNow', { zone: mmBox(b.a, b.b), ...(whole ? { room: id } : {}) }, `It cleans ${roomName(id)} now, then goes on`));
}
const spotNow = p => soon(ask('now', 'Sending…', 'areaNow', { zone: mmBox([p[0] - 15, p[1] - 15], [p[0] + 15, p[1] + 15]) }, 'It cleans that spot now, then goes on'));
/* Only some vacuums can empty their dust in the middle of a clean. When it only mops there's nothing to empty. */
const canEmpty = () => v.key === 'cleaning' && dockCan().empty && newFeatureBit(live.snap.newFeatureSet, 85) && howNow()?.type !== 'mop';
const midButtons = () => [canEmpty() && ['empty', 'Empty dust', 'bin'], canNow() && ['now', 'Clean now', 'add'], canSkip() && ['skip', 'Skip', 'skip'], canRedo() && ['again', 'Clean again', 'again']].filter(Boolean);
async function askMid(what) {
  if (what === 'empty') return ask('empty', 'Sending…', 'collectDust', {}, 'It empties its dust, then goes on');
  const p = progress(), list = rooms(), say = id => p.now === id ? "It's in there now" : p.done.has(id) ? 'Done' : isOut(id) ? 'Skipped' : '', sorted = [...list].sort((a, b) => (p.now === b.id) - (p.now === a.id));
  const cancel = ['', 'Cancel', 'quiet'];
  if (what === 'skip') {
    const l = sorted.filter(r => p.ids.includes(r.id) && !p.done.has(r.id) && !skips().passed.includes(r.id)); if (!l.length) return toast('No room left to skip');
    const id = await askFor('Which room should it skip?', 'It goes on with the next one.', [...l.map(r => isOut(r.id) ? [r.id, `Don't skip ${r.name}`, '', 'Skipped'] : [r.id, r.name, '', say(r.id)]), cancel], 'list'); if (id) skipOne(+id, !isOut(+id));
  } else if (what === 'now') {
    const id = await askFor('What should it clean now?', 'It goes there first, then carries on with the rest.', [['spot', 'A spot on the map', '', 'You tap it'], ...list.filter(r => r.id !== p.now).map(r => [r.id, r.name, '', say(r.id)]), cancel], 'list');
    if (id === 'spot') { aim = true; sheet = ''; all(); } else if (id) roomNow(+id);
  } else { const id = await askFor('Which room should it clean again?', 'It does that right after this clean, with the same settings.', [...sorted.map(r => { const on = redo().find(x => x.id === r.id); return [r.id, r.name, '', on ? big(TIMES[on.times]) : '']; }), cancel], 'list'); if (id) askRedo(+id); }
}
/* A room tapped on the map: everything that can be done with it. p: where the tap was. */
async function askRoom(id, p) {
  const q = progress(), here = q.now === id, done = q.done.has(id), out = isOut(id), had = redo().find(r => r.id === id), part = q.ids.includes(id);
  const l = [canSkip() && part && !done && !skips().passed.includes(id) && (out ? ['keep', "Don't skip it"] : ['skip', here ? 'Skip the rest of this room' : 'Skip this room']), canNow() && !here && ['room', done ? 'Clean it again now' : 'Clean this room now'], p && canNow() && ['spot', 'Clean just this spot now'],
    canRedo() && ['again', had ? `Clean it again after: ${TIMES[had.times]}` : 'Clean it again after this clean'], ['', 'Cancel', 'quiet']].filter(Boolean); if (l.length < 2) return;
  const a = await askFor(roomName(id), here ? "It's in this room now." : done ? 'This room is done.' : out ? 'It skips this room.' : part ? "It hasn't been here yet." : "This room isn't part of this clean.", l, 'list');
  if (a === 'skip' || a === 'keep') skipOne(id, a === 'skip'); else if (a === 'room') roomNow(id); else if (a === 'spot') spotNow(p); else if (a === 'again') askRedo(id);
}
/* Rooms again: done right after this clean. The server keeps them and starts them. */
const redo = () => live.own?.again?.rooms || [], TIMES = { 1: 'once more', 2: 'twice more' }, canRedo = () => !!live.own && v.job && rooms().length > 0 && !live.snap?.offlineMap;
const sayRedo = () => [...new Set(redo().map(r => r.times))].map(n => [redo().filter(r => r.times === n).map(r => roomName(r.id)), n]).map(([l, n]) => `${and(l)} ${TIMES[n]}`).join(', ');
async function askRedo(id) {
  const had = redo().find(r => r.id === id), n = await askFor(had ? roomName(id) : `Clean ${roomName(id)} again?`, 'It does that right after this clean, with the same settings.', [['1', 'Once more', had?.times === 1 ? 'go' : ''], ['2', 'Twice more', had?.times === 2 ? 'go' : ''], had ? ['0', 'Leave it out'] : ['', 'Cancel']]);
  if (n === '' || +n === had?.times) return; if (!canRedo() && !live.own?.again) return toast('This clean is already over', true);
  const list = redo().filter(r => r.id !== id); if (+n) list.push({ id, times: +n }); ask('redo', '', 'againSet', { rooms: list }, +n ? `${roomName(id)}: ${TIMES[n]} after this clean` : `${roomName(id)} is left out`);
}

/* ---- How far it is. Rooms count as done from the way it drove, because the vacuum doesn't report them. ---- */
function progress() {
  const job = live.own?.job, s = live.snap.status, h = home(), order = live.snap.defaultCleanOrder, c = live.course; if (!h) return { ids: [], done: new Set(), now: null, next: null };
  // The vacuum tells itself which rooms are done and which still come. Not every model does; then the way it drove has to do.
  if (c?.rooms && v.job) {
    const k = skips(), first = c.between && k.early ? k.early.id : null, now = first ?? c.now, done = new Set([...c.done, ...k.had].filter(id => id !== now)), rest = [c.now, c.going, ...(job?.target === 'rooms' ? job.rooms : order).filter(id => c.todo.includes(id)), ...c.todo], ids = [...new Set([...c.done, ...k.had, now, ...rest])].filter(id => id !== null && h.room[id]);
    const sure = job?.target === 'rooms' || order.length > 0, left = ids.filter(id => !done.has(id) && id !== now && !isOut(id)); return { ids, done, now, next: first !== null ? c.now : c.going ?? (sure || left.length === 1 ? left[0] ?? null : null), sure: sure || !c.todo.length, job };
  }
  const all = !job && s.state === 5 || job?.target === 'all', ids = job?.target === 'rooms' ? job.rooms.filter(id => h.room[id]) : all ? [...order.filter(id => h.room[id]), ...h.rooms.map(r => r.id).filter(id => !order.includes(id))] : [];
  const sure = job?.target === 'rooms' || order.length > 0, cov = trail.cover, at = live.map.robotMm && h.roomAt(...h.toUnits(live.map.robotMm.x, live.map.robotMm.y)), here = at && ids.includes(at.id) && (CLEANING_STATES.has(s.state) || v.key === 'paused' || v.key === 'stuck') ? at.id : null, done = new Set();
  if (!job?.how?.first) ids.forEach((id, i) => { const c = cov[id] || 0; if (id !== here && (c > .8 || c > .4 && sure && ids.slice(i + 1).some(o => (cov[o] || 0) > .15))) done.add(id); });
  const left = ids.filter(id => !done.has(id) && id !== here);
  return { ids: sure ? ids : [...ids.filter(id => done.has(id)), ...ids.filter(id => id === here), ...left], done, now: here, next: sure ? left[0] ?? null : null, sure, job };
}
/* Its settings can be changed on the way, unless each room has its own or it decides itself. */
const changeable = () => v.job && howNow() && ['cleaning', 'paused', 'towash'].includes(v.key) && (live.own?.job ? live.own.job.plan === 'same' : true);
const usesNow = () => { const id = progress().now; return sayNow(id ? { id, name: roomName(id) } : null); };

/* What it does in which room, in a few words for the line on top of the panel */
const doingText = () => { if (!live.snap) return v.head; const p = progress(), at = v.key === 'cleaning' && /^Cleaning (?!one|your)(.+)/.exec(v.head); return at ? `Cleaning: ${at[1]}` : v.key === 'paused' && p.now ? 'Paused in ' + roomName(p.now) : v.key === 'stuck' ? 'Stopped' : v.head; };
function todo() {
  const p = progress(), word = id => p.done.has(id) ? 'Done' : isOut(id) ? 'Skipped' : p.now === id ? { paused: 'Paused', stuck: 'Stuck', cleaning: 'Now' }[v.key] || 'Next' : p.next === id ? 'Next' : m2(home().room[id].m2);
  if (!p.ids.length) return ''; return `<ol class="todo" data-scroll="todo">${p.ids.map(id => { const d = p.done.has(id), n = p.now === id; return `<li class="${d ? 'done' : n ? 'now' : isOut(id) ? 'out' : ''}"${n ? ' aria-current="step"' : ''}><button data-do="room" data-v="${id}">${d ? ic('check') : '<i></i>'}<span>${esc(roomName(id))}</span><span class="num">${word(id)}</span></button></li>`; }).join('')}${redo().map(r => `<li><button data-do="room" data-v="${r.id}"><i></i><span>${esc(roomName(r.id))}</span><span class="num">${big(TIMES[r.times])}</span></button></li>`).join('')}</ol>`;
}

/* ---- The large part on a PC: how it cleans, or the rooms of the clean that runs, or the tool that's open ---- */
function drawJobs() {
  const el = $('#jobs'), view = tool() ? E.toolView() : null; el.classList.toggle('tooling', !!view); let h = '';
  if (mark()) h = ''; else if (view) h = (size ? `<div class="toolhead"><h2>${view.title}</h2>${view.rounds || ''}</div>${view.tip ? `<p class="tip${view.bad ? ' bad' : ''}">${view.tip}</p>` : ''}` : '') + (view.more || ''); else if (size) h = v.job ? `${todo()}${live.course?.low ? '<p class="about">The battery may not last. Then it charges and goes on by itself.</p>' : ''}` : v.rest ? pickHtml() + glance() : glance();
  el.hidden = !h; put('#jobs', h);
}

/* ---- The panel at the bottom: Clean, or what to clean, or the clean that runs with its round button ---- */
/* The buttons of now() get a place: one in the ring, one on the right, the rest in a row above the panel. */
function places() {
  const l = [...v.buttons], take = (...acts) => { const i = l.findIndex(b => acts.includes(b.act)); return i < 0 ? null : l.splice(i, 1)[0]; };
  const ring = v.rest ? null : take('pause', 'resume'), right = take('home') || (v.away ? { act: 'home', text: 'Send home', wait: 'Sending…' } : null); if (v.away && !l.some(b => b.act === 'find')) l.push({ act: 'find', text: 'Find it', wait: 'Calling…' }); return { ring, right, rest: l };
}
function drawStart() {
  const el = $('#start'), w = waiting, hold = w ? ' disabled aria-busy="true"' : '', view = tool() ? E.toolView() : null; el.classList.toggle('bare-panel', !!view);
  if (view) { el.hidden = !view.panel; put('#start', view.panel || ''); return; } el.hidden = false; const m = mark();
  if (m) return put('#start', markCard(m, w?.act === 'mark' ? w.text : '', m.kind === 'stuck' && E.zonesStop() || E.marksStop()));
  const at = places(), s = live.snap?.status || {}, away = at.right ? `<button class="NAME" data-do="home"${hold}>${ic('home', 'home')}<span>${esc(w?.act === 'home' ? at.right.wait : 'Send home')}</span></button>` : `<button class="NAME" data-do="dockinfo">${ic('dock', 'dock')}<span>Dock${s.dockErrorStatus ? '<small class="warn">Needs you</small>' : ''}</span></button>`, beside = away.replace('NAME', 'beside');
  if (v.rest) return put('#start', size ? `<div class="foot">${startHtml(hold)}${beside}</div>` : picking ? `<button class="grab" data-do="unpick" aria-label="Close"></button>${pickHtml()}<div class="foot">${startHtml(hold)}</div>` : `<div class="foot"><button class="starter open" data-do="clean"${hold}><b>${w?.act === 'start' ? esc(w.text) : 'Clean'}</b></button>${beside}</div>`);
  const pc = percent(), p = v.job && pc !== null ? pc / 100 : 0, [mode, more, sign, suction] = brief(), works = WORKS.includes(v.key), ring = at.ring ? [at.ring.act, at.ring.act === 'pause' ? 'pause' : 'play', w?.act === at.ring.act ? at.ring.wait : at.ring.text, false] : ['pause', works ? 'pause' : 'play', 'Nothing to pause right now', true];
  const time = s.cleanTime > 0 && v.job, did = s.cleanArea > 0 && v.job ? m2(s.cleanArea / 1e6) : '', list = !size && v.job && todo(), inner = `<b>${esc(doingText())}</b>${time ? `<span class="num" id="took"></span>` : ''}${did ? `<span class="num">${did}</span>` : ''}`;
  const head = list ? `<button class="strip" data-do="rooms" aria-expanded="${open}" aria-label="The rooms of this clean">${inner}${ic('up')}</button>${open ? list : ''}` : `<div class="strip">${inner}</div>`;
  /* The ring: how far the clean is. It moves while the vacuum works, runs around when it does something without a known end, and stands still otherwise. */
  const run = works && !(p > 0), sparks = works && p > 0 && p < 1;
  put('#start', `${head}<div class="card"><${v.job ? 'button data-do="mode"' : 'div'} class="cell">${modeSign(sign, v.key === 'cleaning', suction)}<span>${esc(mode)}</span>${more ? `<small>${esc(more)}</small>` : ''}${changeable() ? '<b>Change</b>' : ''}</${v.job ? 'button' : 'div'}><button class="ring${run ? ' run' : works ? ' works' : ''}${p > 0 ? ' some' : ''}" style="--p:${p.toFixed(3)}" data-do="${ring[0]}" aria-label="${esc(ring[2])}" title="${esc(ring[2])}"${hold || (ring[3] ? ' disabled' : '')}>${sparks ? '<i class="sparks"><i></i><i></i><i></i><i></i><i></i><i></i></i>' : ''}${ic(ring[1] === 'pause' ? 'hold' : 'go')}</button>${away.replace('NAME', 'cell')}</div>`); tick();
}
/* The clock of the clean. The vacuum tells its time every few seconds; in between it's counted on here. */
const WORKS = ['other', 'cleaning', 'towash', 'returning', 'washing', 'emptying', 'mapping', 'going', 'looking', 'refill'], timer = { sec: -1, at: 0 };
function tick() {
  const el = $('#took'), s = live.snap?.status; if (!el || !s) return; if (timer.sec !== s.cleanTime) Object.assign(timer, { sec: s.cleanTime, at: Date.now() });
  const n = Math.max(0, Math.round(s.cleanTime + (v.key === 'cleaning' ? Math.min(30, (Date.now() - timer.at) / 1000) : 0))), two = x => String(x).padStart(2, '0'); el.textContent = `${two(n / 3600 | 0)}:${two(n / 60 % 60 | 0)}:${two(n % 60)}`;
}
setInterval(tick, 1000);
function routines() {
  const l = live.own?.saved || []; if (l.length === 1) J.routine = l[0].id;
  return `<ul class="routines" aria-label="Routines" data-scroll="routines">${l.map(s => `<li><button role="radio" aria-checked="${s.id === J.routine}" data-do="routine" data-v="${esc(s.id)}"><b>${esc(s.name)}</b>${ic('check')}<small>${esc(s.rooms.length ? and(s.rooms.map(roomName)) : 'Every room')}</small></button></li>`).join('')}<li><button data-do="newroutine"${bare.on ? ' disabled' : ''}><b>Add a routine</b>${ic('plus')}<small>Pick its rooms and settings once</small></button></li></ul>`;
}
/* The row above the panel: what to do on the map, and what doesn't fit in the panel. */
function drawPills() {
  const w = waiting, hold = w ? ' disabled aria-busy="true"' : '', view = tool() ? E.toolView() : null; if (view || mark()) return put('#pills', view?.pills || '');
  const b = x => `<button class="pill${x.act === 'end' || x.act === 'stop' && v.job ? ' bad' : ['again', 'check', 'savemap', 'stop'].includes(x.act) && x.look?.includes('go') ? ' go' : ''}" data-do="${x.act}"${hold}>${esc(w?.act === x.act ? x.wait : x.act === 'end' ? 'End the clean' : x.text)}</button>`, low = live.snap?.status.battery < 30, [a, small] = hint();
  put('#pills', `${a ? `<p class="hint" id="hint" aria-live="polite">${esc(a)}${small ? `<small> ${esc(small)}</small>` : ''}</p>` : ''}${aim ? '<button class="pill" data-do="aim-off">Cancel</button>' : ''}${!v.job && redo().length ? `<p class="hint">${esc(sayRedo())}, ${low ? 'once the battery is at 30%' : 'in a moment'}</p><button class="pill" data-do="redo-off">Cancel</button>` : ''}${places().rest.map(b).join('')}`);
}
function hint() {
  if (tab !== 'map') return []; if (aim) return ['Tap where the mess is', `${FEET ? '5 by 5 ft' : '1.5 by 1.5 m'} around it`]; if (live.snap?.offlineMap) return ['The last map your server kept'];
  return v.rest && !bare.on && home() && !choosing() && J.target === 'all' && minutes() ? [size_()] : [];
}
/* What comes up from the bottom */
function drawSheet() {
  const el = $('#sheet'), up = !!sheet && !tool(); el.hidden = $('#scrim').hidden = !up; if (!up) return put('#sheet', ''); const title_ = { dock: 'Dock', more: 'More options', mode: changeable() ? 'Change it while it cleans' : 'How it cleans' }[sheet]; el.setAttribute('aria-label', title_);
  put('#sheet', sheet === 'dock' ? dockHtml() : `<header><h2>${title_}</h2><button class="closer" data-do="shut" aria-label="Close">${ic('x')}</button></header>${sheet === 'more' ? moreHtml() : changeHtml()}`);
}

/* ---- The way it drove. New points come every few seconds; it drives along them in between, so the map moves like the vacuum does. ---- */
const trail = {
  way: [], i: 0, clean: new Path2D(), drive: new Path2D(), bits: [], at: null,   // bits: the same pieces as in clean and drive, as numbers, for fast.js
  cover: {}, speed: 0, then: 0,
  add(to) { for (; this.i < to; this.i++) { const a = this.way[this.i], b = this.way[this.i + 1], t = b.wash ? this.drive : this.clean; t.moveTo(...a.p); t.lineTo(...b.p); this.bits.push(...a.p, ...b.p, +b.wash); } this.part = 0; },
  take(map, h) {
    const way = wayOf(map, h), n = way.length, driving = ['mapping', 'driven', 'going', 'looking'].includes(v.key), old = this.way, same = old.length > 1 && n >= old.length && this.home === h.w + 'x' + h.h + (map.pixelOffsetLeft + ',' + map.pixelOffsetTop) && [0, old.length >> 1, old.length - 1].every(i => way[i].p[0] === old[i].p[0] && way[i].p[1] === old[i].p[1]);
    this.home = h.w + 'x' + h.h + (map.pixelOffsetLeft + ',' + map.pixelOffsetTop); if (driving) way.forEach(p => { p.wash = true; }); this.way = way;   // not cleaning: a thin line only
    // A vacuum that can skip rooms also tells which are done. Until its first answer nothing counts as done, the old way may still be on the map.
    if (!live.course?.rooms || v.key === 'returning') this.cover = v.key === 'returning' || (v.job && (live.course || !can().skip)) ? covered(way, h) : {};
    if (!same) { this.i = 0; this.clean = new Path2D(); this.drive = new Path2D(); this.bits = []; if (n) this.add(n - 1); }
    // It drives the new piece in the time until the next map comes, so it's never further behind than that.
    const left = n - 1 - this.i, t = performance.now(), gap = Math.min(8, Math.max(1, (t - (this.took || 0)) / 1000)) * .85; this.took = t; this.speed = left > 0 ? left / gap : 0; this.then = t; this.place(map, h);
  },
  place(map, h) { // where it is: on its way along the points, else where the vacuum says it is
    const a = this.way[this.i], b = this.way[this.i + 1], f = this.part || 0, r = map.robotMm;
    if (a && b) this.at = { p: [a.p[0] + (b.p[0] - a.p[0]) * f, a.p[1] + (b.p[1] - a.p[1]) * f], a: Math.atan2(b.p[1] - a.p[1], b.p[0] - a.p[0]) };
    else if (r) { const p = h.toUnits(r.x, r.y), q = this.way.at(-2)?.p; this.at = { p, a: r.angle ? -r.angle * Math.PI / 180 : q ? Math.atan2(p[1] - q[1], p[0] - q[0]) : 0 }; } else this.at = null;
  },
  step(t) { if (!this.speed || !live.map || !home()) return; const d = Math.min(.2, (t - this.then) / 1000) * this.speed; this.then = t; let to = this.i + (this.part || 0) + d; const end = this.way.length - 1; if (to >= end) { to = end; this.speed = 0; } this.add(Math.floor(to)); this.part = to - Math.floor(to); this.place(live.map, home()); }
};
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* On a phone the map has the whole screen, and what lies over it takes some room. When that changes, the map glides along instead of jumping. */
let high = 0, low = 0, pad = null;
const padTo = () => size ? [tool() ? 40 : 92, 26, 30, 26] : [high + (floor?.show.badge && floor.show.robotMode === 'home' ? 46 : 10), ...document.body.dataset.tool === 'steps' ? [34, low + 26, 34] : [12, low + 14, 12]];
function settle() { const to = padTo(); if (!pad || calm.matches || document.hidden) { pad = to; floor.pad = pad; return false; } let far = 0; pad = pad.map((x, i) => { const d = to[i] - x; far = Math.max(far, Math.abs(d)); return Math.abs(d) < .8 ? to[i] : x + d * .24; }); floor.pad = pad; return far > 0; }
const measure = () => { const was = [high, low].join(); high = $('#upper').offsetHeight; if (!open) low = $('#lower').offsetHeight; document.documentElement.style.setProperty('--low', (size ? 0 : $('#lower').offsetHeight) + 'px'); if (floor && was !== [high, low].join()) floor.show.low = size ? 20 : low + 16; };
new ResizeObserver(measure).observe($('#lower')); new ResizeObserver(measure).observe($('#upper'));
function frame(t) {
  requestAnimationFrame(frame); if (!floor || document.hidden || tab !== 'map' || document.body.hasAttribute('data-away')) return; const out = floor.show.robotMode !== 'home', moved = settle(), each = out ? 33 : floor.show.badge ? 50 : floor.show.charging ? 110 : 0;   // how often the signs on the map move
  if (trail.speed && out) { if (calm.matches) { trail.add(trail.way.length - 1); trail.speed = 0; trail.place(live.map, home()); } else trail.step(t); if (floor.fast && trail.at && floor.show.robot) { floor.show.robot = trail.at; floor.draw(); } else look(); } else if (moved || each && !calm.matches && t - (frame.last || 0) > each) { frame.last = t; floor.draw(); }
}
requestAnimationFrame(frame);

/* ---- The map ---- */
let shown = keep.get('things', true);   // the things it saw, on the map
const gone = () => ['link', 'offline', 'asking', 'updating'].includes(v.key), canEdit = () => !!home() && E.canEdit?.() !== false && (!gone() || tool() === 'edit'), canDrive = () => !!home() && E.canDrive?.() !== false && (!gone() || tool() === 'drive');
function drawMap() {
  const main = $('#main'), h = home(), html = h ? '<canvas tabindex="0" id="floor" role="img"></canvas>' : noMap(); if (main.dataset.now === html) return false;
  main.dataset.now = html; floor?.gone(); floor = null; main.innerHTML = `<div class="map">${html}</div>`; if (!h) return true;
  measure(); floor = window.__floor = new Floor($('#floor'), h, { tap, draw: dragged, drawn: () => { drawing = null; if (floor) floor.show.glass = null; E.toolDrawn?.(); all(); }, pinched: () => { floor.show.glass = null; E.toolPinched?.(); all(); }, grab, glass: up => $('#pills')?.classList.toggle('off', up) }); floor.goal = padTo; floor.watch.observe($('.page')); pad = null; settle(); floor.show.low = size ? 20 : low + 16;
  if (three) { floor.flat = false; floor.tilt = .62; } const turn = keep.get('turn.' + live.duid); if (turn != null) { floor.turn = turn; floor.angle = turn * Math.PI / 2; } else if (!size || $('.page').clientHeight < 480) { look(); floor.size(); floor.best(); }
  look(); document.fonts.ready.then(() => floor?.draw()); quicken(floor); return true;
}
/* The square buttons on the map: how to look at it on the left, what to do with it on the right. */
function drawTools() {
  const b = (act, icon, t, on, more = '') => `<button data-do="${act}"${more}${on === undefined ? '' : ` aria-pressed="${on}"`}>${ic(icon)}${esc(t)}</button>`, view = tool() ? E.toolView() : null; if (!home() || tab !== 'map') return put('#tools', '');
  const dots = E.seen().length + marks().length, see = [b('lay', 'cube', '3D', three), b('turn', 'turn', 'Turn'), dots ? b('dots', 'dots', 'Items', shown) : ''], zones = canEdit() ? b('zones', 'nogo', 'No-go', false) : '', pin = canDrive() ? b('pin', 'pin', 'Pin n Go', false) : '', drive = canDrive() ? b('drive', 'drive', 'Remote', false) : '', w = waiting;
  const mid = v.job && midButtons().length ? midButtons().map(([k, t, icon]) => b('mid', icon, w?.act === k ? w.text : t, undefined, ` data-v="${k}"${w ? ' disabled' : ''}`)) : [];
  const l = view ? see : size ? [canEdit() ? b('edit', 'edit', 'Edit map', false) : '', zones, ...see, pin, drive] : see, r = view ? [] : mid.length ? mid : size ? [] : [zones, pin, drive];
  put('#tools', `<div class="tools l">${l.join('')}</div>${r.join('') ? `<div class="tools r">${r.join('')}</div>` : ''}`);
}
function noMap() {
  if (!live.snap) return '<div class="nomap"></div>'; const n = esc(name());
  if (bare.on) return `<div class="nomap"><h2>Your map shows here</h2><p>${n} draws it on its first drive through your home. You can then clean single rooms, an area or a spot, and mark where it shouldn't go.</p></div>`;
  const t = v.key === 'mapping' ? ['The map appears here as it drives', 'Leave the doors open.'] : v.job ? ['The map shows here when it arrives', ''] : gone() ? ['No map to show right now', ''] : ['No map yet', `${n} drives through your home once to draw it. It doesn't clean on that trip. Open the doors and pick up cables first.`];
  return `<div class="nomap"><h2>${t[0]}</h2><p>${t[1]}</p>${t[0] === 'No map yet' ? `<button class="btn go" data-do="mapit"${v.rest && !waiting ? '' : ' disabled'}>${waiting?.act === 'mapit' ? 'Starting…' : 'Quick mapping'}</button><button class="txt" data-do="setup">Before the first clean</button>` : ''}</div>`;
}
TAB.map = { draw(main) { main.dataset.now = ''; drawMap(); }, live(what) { if (what === 'vac' && choosing()) { askMore(); drawJobs(); drawStart(); drawSheet(); } }, leave() { floor?.gone(); floor = null; E.leaveTool?.(); picking = false; sheet = later = marked = ''; $('#main').dataset.now = ''; }, acts: {} };

/* The job on the map: the one being put together, or the one it's doing. */
const inUnits = z => { const h = home(), a = h.toUnits(z.x1, z.y1), b = h.toUnits(z.x2, z.y2); return { a: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], b: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] }; };
/* What the badge on the map shows: over the vacuum, or over the dock while it's in there. '' for nothing */
const sign_ = () => ({ cleaning: { first: 'both' }[brief()[2]] || brief()[2], paused: 'paused', still: v.away ? 'paused' : '', stuck: 'stuck', returning: 'home', towash: live.snap.status.backType === TO_EMPTY ? 'empty' : 'wash', washing: 'wash', emptying: 'empty', drying: 'dry', mapping: 'map', going: 'home', driven: 'drive', looking: 'look', offline: 'offline', link: 'offline', other: /mops/.test(v.head) ? 'mops' : 'busy' })[v.key] || '';
function look() {
  if (!floor || !home()) return; const s = floor.show, t = tool(), job = live.own?.job, busy = !v.rest, away = busy && ['cleaning', 'paused', 'stuck', 'returning', 'towash', 'mapping', 'going', 'driven', 'looking', 'offline', 'link', 'other'].includes(v.key) || v.away;
  const on_ = choosing(); floor.tool = !v.rest ? 'none' : on_ && { zones: 'zone', routines: 'none' }[J.target] || 'rooms';
  const p = v.job || v.key === 'returning' ? progress() : null, moving = v.job || ['returning', 'mapping', 'driven', 'going', 'looking'].includes(v.key), chosen = on_ && J.target === 'routines' && routine() ? routine().rooms : null;
  Object.assign(s, { picks: on_ ? J.target === 'rooms' ? J.picks : chosen || [] : [], order: null, faint: null, furniture, zones: t ? [] : busy ? v.job && job?.target === 'zones' ? job.zones.map(inUnits) : [] : on_ && J.target === 'zones' ? J.zones : [], spot: t ? null : E.pinNow(), spotAt: 0, spotLive: !t && v.key === 'going',
    walls: things, held: null, cut: null, dots: shown ? E.seen() : [], marks: shown ? marks() : [], mark: mark(), plan: mark() && plan_ && planOf(plan_), rugs: shown ? E.rugsShown() : [], feet: FEET, names: v.key !== 'mapping', dim: p?.ids.length ? new Set(p.ids.filter(id => !isOut(id))) : null, trail: moving && !trail.old && trail.way.length ? trail : null, ended: p?.done || new Set(), now: v.key === 'returning' ? null : p?.now ?? null, chosen: on_ && plan() === 'rooms' ? J.sel : null, notes: {}, reveal: null });
  if (p) { for (const id of p.ids) if (p.done.has(id)) s.notes[id] = 'Done'; else if (isOut(id)) s.notes[id] = 'Skipped'; for (const r of redo()) s.notes[r.id] = big(TIMES[r.times]); if (p.now) s.notes[p.now] = { paused: 'Paused here', stuck: 'Stuck here', cleaning: 'Cleaning now' }[v.key] || 'Goes on here'; else if (p.next && v.job) s.notes[p.next] = 'Next'; }
  else if (on_ && plan() === 'rooms') for (const r of rooms()) { const h = how(r.id); s.notes[r.id] = J.target === 'all' || J.picks.includes(r.id) ? TYPE[h.type] : ''; }
  s.robot = away && trail.at ? trail.at : null; s.robotMode = s.robot ? { paused: 'paused', stuck: 'stuck', offline: 'offline', link: 'offline', still: 'paused' }[v.key] || 'cleaning' : 'home';
  s.badge = sign_(); s.charging = v.key === 'charging' || v.key === 'refill'; s.away = v.away || !v.rest && !s.robot && ['link', 'offline', 'asking'].includes(v.key); s.zoning = on_ && J.target === 'zones'; s.gaps = []; s.size = s.edge = null; if (t) E.toolShow?.(s, floor);
  $('#floor')?.setAttribute('aria-label', `Map of ${rooms().length} rooms: ${rooms().map(r => r.name).join(', ')}. ${v.head}`); floor.act?.(); floor.draw();
}
const planOf = z => [[z.x0, z.y1], [z.x1, z.y1], [z.x1, z.y0], [z.x0, z.y0]].map(q => home().toUnits(...q));
const inside = (p, z, more = 0) => p[0] > Math.min(z.a[0], z.b[0]) - more && p[0] < Math.max(z.a[0], z.b[0]) + more && p[1] > Math.min(z.a[1], z.b[1]) - more && p[1] < Math.max(z.a[1], z.b[1]) + more;
/* A room was pressed, on the map or in the list. On a phone that also opens the choices. */
function pickRoom(id) {
  const own = plan() === 'rooms', was = choosing(); if (!size) picking = true;
  if (was && own && J.target === 'all') { J.sel = id; return all(); }                       // every room is part of it already: show the settings of this one
  if (!was || J.target !== 'rooms') { J.target = 'rooms'; J.picks = [id]; } else if (!J.picks.includes(id)) J.picks = [...J.picks, id]; else if (!own || J.sel === id) J.picks = J.picks.filter(x => x !== id);
  J.sel = J.picks.includes(id) ? id : J.picks.at(-1) ?? null; if (!was) askMore(true); all();
}
function tap(p, room) {
  /* A tap on a thing it saw tells about it. Not while the tap has to place something right there. */
  const placing = tool() ? E.placing?.() : aim || J.target === 'zones' && choosing(), far = d => Math.hypot(d.p[0] - p[0], d.p[1] - p[1]) * floor.k, [hit] = placing ? [] : [...floor.show.dots, ...(tool() ? [] : floor.show.marks)].filter(d => far(d) < 15).sort((a, b) => far(a) - far(b));
  if (hit) { if (!hit.key) return E.openDot?.(hit); return v.rest ? openMark(hit) : toast(markName(hit)); } closeMark();
  if (tool()) { E.toolTap?.(p, room); return all(); }
  if (!v.rest) { if (aim) { if (!home().onFloor(...p)) return; aim = false; spotNow(p); return all(); } if (room && v.job) askRoom(room.id, p); return; }
  if (J.target === 'zones' && choosing()) { const old = J.zones.findLastIndex(z => inside(p, z)); if (old >= 0) { J.zones.splice(old, 1); toast('Area removed'); } else if (home().onFloor(...p) && J.zones.length < 10) J.zones.push({ a: [p[0] - 15, p[1] - 15], b: [p[0] + 15, p[1] + 15], spot: true }); return all(); }
  if (room && !(J.target === 'routines' && choosing())) pickRoom(room.id);
}
let drawing = null;
const atLeast = z => { for (const i of [0, 1]) if (Math.abs(z.a[i] - z.b[i]) < 10) z.b[i] = z.a[i] + (z.b[i] < z.a[i] ? -10 : 10); };   // the vacuum takes areas from 50 cm on
function dragged(a, b) { if (!drawing || drawing.from !== a) { if (J.zones.length >= 10) return; drawing = { from: a, z: { a, b } }; J.zones.push(drawing.z); } drawing.z.b = b; atLeast(drawing.z); }
function grab(p, r) {
  if (tool()) return E.toolGrab?.(p, r); if (J.target !== 'zones' || !choosing()) return null;
  for (const z of [...J.zones].reverse()) {
    if (Math.hypot(p[0] - z.b[0], p[1] - z.b[1]) < r) return q => { z.spot = false; z.b = [...q]; atLeast(z); };
    if (inside(p, z)) { const { a, b } = z; return (q, o) => { const d = [q[0] - o[0], q[1] - o[1]]; z.a = [a[0] + d[0], a[1] + d[1]]; z.b = [b[0] + d[0], b[1] + d[1]]; }; }
  }
  return null;
}

/* ---- Doing something: the pressed button says so until the vacuum has answered ---- */
async function doing(act, text, f, done) { if (waiting) return false; if (act !== 'find') E.dropPin(); waiting = { act, text }; all(); const ok = await run(f); waiting = null; refresh(); if (ok && done) toast(done); return ok; }
const ask = (act, text, action, args, done) => doing(act, text, () => call(action, args), done);
/* A vacuum that reports a problem says yes to a command, tries, and may stop again a few seconds later. So look again before the button is done, and say so. */
const again = (act, text, action) => v.key !== 'stuck' ? ask(act, text, action) : doing(act, text, async () => {
  await call(action); await pause_(7000); await call('refreshStatus'); await pause_(400);
  if (now().key === 'stuck') throw new Error(`${name()} tried, but stopped again with the same problem.`);
});
const pause_ = ms => new Promise(ok => setTimeout(ok, ms));
/** Starts a clean from any screen. job: see server/vacmitm.ts. title: what a saved clean is called. */
ACT.startJob = async (job, title = '') => {
  v = now(); if (!v.rest) { toast(v.job ? `${name()} is still cleaning. End that first.` : `${v.head}. Try again after that.`, true); return false; }
  if (!await (E.zonesFine?.(job) ?? true)) return false;
  E.leaveTool?.(); sheet = ''; if (tab !== 'map') location.hash = 'map';
  return doing('start', 'Starting…', async () => { const r = await call('start', { job: { by: 'page', zones: [], rooms: [], per: {}, ...job, name: title } }); if (r && r.started === false) throw new Error(`${name()} took it, but hasn't started yet. Have a look at it.`); });
};
/* set: what changes, like { suction: 'max' }. While it cleans it goes to the vacuum right away. */
const change = set => {
  if (v.job) { return ask('change', '', 'change', { how: fit({ ...howNow(), ...set }) }, 'Changed for the rest of this clean'); }
  if (plan() === 'rooms' && J.sel) J.per[J.sel] = fit({ ...how(J.sel), ...set }); else { J.how = fit({ ...J.how, ...set }); keepChoice(); } all();
};
Object.assign(ACT, {
  target(el, t) { J.target = t; all(); },
  pick: (el, id) => pickRoom(+id), routine(el, id) { J.routine = id; all(); }, sel(el, id) { J.sel = +id; all(); }, room: (el, id) => askRoom(+id, null),
  plan(el, p) { J.plan = p; keepChoice(); if (p === 'rooms' && !live.snap.roomCleanModesLoaded) call('fetchRoomCleanModes').then(all, () => {}); all(); },
  ...Object.fromEntries(['type', 'suction', 'water', 'route', 'times'].map(k => [k, (el, x) => change(picked(k, x))])),
  /* Clean opens the choices, also from Home on the page around this one. */
  clean() { picking = true; sheet = ''; askMore(true); if (tab !== 'map') location.hash = 'map'; all(); $('#start .tiles [aria-checked=true]')?.focus({ preventScroll: true }); }, unpick() { picking = false; all(); $('#start .starter')?.focus({ preventScroll: true }); },
  more() { sheet = 'more'; askMore(true); all(); }, newroutine() { location.hash = 'schedule'; setTimeout(() => TAB.schedule.acts.sadd(), 60); },
  mode() { sheet = sheet === 'mode' ? '' : 'mode'; all(); }, dockinfo() { sheet = sheet === 'dock' ? '' : 'dock'; all(); }, shut() { sheet = ''; all(); }, rooms() { open = !open; all(); }, read() { keep.set('read', live.own?.last?.at || 0); all(); },
  async keep() {
    const list = J.target === 'rooms' ? [...J.picks] : [], p = plan(); sheet = ''; all();
    if (p === 'rooms' && Object.keys(J.per).length) { if (!await ask('keep', 'Saving…', 'keepRooms', { per: J.per })) return; J.per = {}; }   // each room's own settings are kept on the vacuum
    schedule.keepThis(list, how(), p);
  },
  start() {
    if (J.target === 'routines') return schedule.begin(J.routine); const h = home(), mm = z => { const a = h.toMm(...z.a), b = h.toMm(...z.b); return { x1: Math.min(a[0], b[0]), y1: Math.min(a[1], b[1]), x2: Math.max(a[0], b[0]), y2: Math.max(a[1], b[1]) }; };
    ACT.startJob({ target: J.target === 'zones' && J.zones.length === 1 && J.zones[0].spot ? 'spot' : J.target, rooms: J.target === 'rooms' ? [...J.picks] : [], zones: J.target === 'zones' ? J.zones.map(mm) : [], plan: plan(), how: how(), per: plan() === 'rooms' ? Object.fromEntries((J.target === 'rooms' ? J.picks : rooms().map(r => r.id)).map(id => [id, how(id)])) : {} });
  },
  pause: () => ask('pause', 'Pausing…', 'pause'), resume: () => again('resume', 'Starting…', 'resume'), home: () => again('home', 'Sending…', 'dock'), stop: () => ask('stop', 'Stopping…', 'stop'), find: () => ask('find', 'Calling…', 'findMe', {}, name() + ' is calling out'),
  // Ending a clean on its way home means: forget the rest, but still go home.
  mid: (el, what) => askMid(what),
  /* The card of something it marked */
  'mark-x'() { closeMark(); all(); }, 'mark-zone'() { marked = ''; E.zoneAt(plan_); all(); },
  'mark-no'() { const { kind, from } = mark(); ask('mark', 'Saving…', 'marks', kind === 'stuck' ? { kind, x: from.x, y: from.y } : { kind, type: from.type, zone: from.zone }, 'Taken off the map'); },
  'aim-off'() { aim = false; all(); }, 'redo-off': () => ask('redo', '', 'againSet', { rooms: [] }, 'It stays home'),
  end: () => { const back = now().key === 'returning'; return doing('end', 'Ending…', async () => { if (redo().length) await call('againSet', { rooms: [] }).catch(() => {}); await call('stop'); if (back) await call('dock'); }, back ? 'Clean ended, going home' : 'Clean ended'); }, stopwash: () => ask('stopwash', 'Stopping…', 'stopWash'), check: () => ask('check', 'Asking…', 'refreshStatus'), again() { reconnect(); toast('Trying again'); },
  empty: () => ask('empty', 'Starting…', 'collectDust', {}, 'Emptying the dust. It gets loud for a moment.'), wash: () => ask('wash', 'Starting…', 'washMop'), dry: () => live.snap.status.dryStatus === 1 || v.key === 'drying' ? ask('dry', 'Stopping…', 'stopDryer') : ask('dry', 'Starting…', 'startDryer'),
  savemap: () => ask('savemap', 'Saving…', 'saveNewMap', {}, 'Map saved'), notnow() { live.keptMap = live.duid; refresh(); }, mapit: () => ask('mapit', 'Starting…', 'startMapping'),
  lay() { three = !three; floor.lay(three); drawTools(); }, turn(el, way) { floor.rotate(way === 'left' ? -1 : 1); keep.set('turn.' + live.duid, (floor.turn % 4 + 4) % 4); }, dots() { shown = !shown; if (marked) { closeMark(); all(); } keep.set('things', shown); drawTools(); look(); },
  level: () => E.openFloors?.(), zones() { sheet = ''; E.openTool('edit', 'nogo'); all(); }, edit() { sheet = ''; E.openTool('edit'); all(); }, drive() { sheet = ''; tool() === 'drive' ? E.leaveTool() : E.openTool?.('drive'); all(); }, pin() { sheet = ''; tool() === 'pin' ? E.leaveTool() : E.openTool('pin'); all(); },
  steps() { sheet = ''; E.openSteps(); all(); }, nosteps: () => { call('mapSeen').catch(() => {}); },
  /* A tool asked for by an address, like #map/pin from the list of settings. It opens as soon as the map is here. */
  openAt(el, which) { later = which; openLater(); }
});
$('#back').addEventListener('click', () => { if (tool()) { E.closeTool(); all(); } });
document.addEventListener('click', e => { if (sheet && e.target.closest('#sheet a')) { sheet = ''; all(); } });

/* The choices on a phone also close when their upper edge is pulled down. */
document.addEventListener('pointerdown', e => { const el = e.target.closest?.('.grab'); if (!el) return; const from = e.clientY, up = x => { document.removeEventListener('pointerup', up); if (x.clientY - from > 36 && picking) ACT.unpick(); }; document.addEventListener('pointerup', up); });

let later = '';
function openLater() {
  if (!later || tab !== 'map' || !home() || !live.snap || bare.on) return; const w = later; later = ''; sheet = '';
  if (w === 'steps') E.openSteps(); else if (['furn', 'rug'].includes(w) ? canEdit() : canDrive()) E.openTool(...['furn', 'rug'].includes(w) ? ['edit', w] : [w, '']); else toast("This page can't do that with this vacuum", true); all();
}

/* ---- Drawing it all again when something changed ---- */
let things = [], furniture = [];
export function all() {
  if (marked && (tool() || !v.rest || !mark())) closeMark();
  if (tool() || v.job) picking = false; document.body.toggleAttribute('data-picking', !size && choosing());
  $('#frame').classList.toggle('calm', tab !== 'map'); if (tab === 'map') drawMap();
  drawVac(); drawJobs(); drawPills(); drawStart(); drawTools(); drawSheet(); E.toolDrew?.(); measure(); look(); document.body.dataset.state = v.key; drawn.forEach(f => f());
}
function refresh() {
  const before = v; v = now(); if (!v.job) open = false; if (sheet === 'mode' && !v.job || sheet === 'more' && !v.rest) sheet = ''; if (v.key !== 'cleaning') aim = false; if (v.job !== before.job) { sheet = ''; follow(); }
  if (before.rest && v.job) { trail.old = true; trail.cover = {}; }                          // until the next map arrives, the way on it is that of the clean before
  if (before.job && v.rest) { J.target = 'all'; J.picks = []; J.zones = []; }                // the clean is over: start fresh
  empty(); all(); openLater();
}
function takeMap() {
  const h = home(); trail.old = false; if (h) { things = thingsOf(live.map, h); furniture = furnitureOf(live.map, h); trail.take(live.map, h); J.picks = J.picks.filter(id => h.room[id]); if (!h.room[J.sel]) J.sel = null; if (floor && floor.home !== h) floor.use(h); if (!TARGETS().some(([k]) => k === J.target)) J.target = 'all'; }
  refresh();
}
export const resting = () => !!v.rest;
/** What Home, on the page around this one, shows and offers: see shell.js. The same words and buttons as here, so the two never say different things. */
export function desk() {
  const at = places(), b = x => x && { act: x.act, text: waiting?.act === x.act ? x.wait || waiting.text : x.act === 'end' ? 'End the clean' : x.text }, says = dockSays(v), charging = ['charging', 'drying', 'refill', 'slow', 'ready'].includes(v.key), more = v.job ? leftText() : charging ? fullText() : '';
  return { key: v.key, head: v.head, why: v.why || '', fix: v.fix, pic: v.pic, tone: v.tone, battery: v.battery, more, rest: v.rest, away: !!v.away, job: v.job, percent: v.job ? percent() : null, next: v.job ? nextUp() : '', busy: waiting?.act || '', saying: waiting?.text || '', main: b(at.ring), home: b(at.right), others: at.rest.map(b), dock: says, works: WORKS.includes(v.key), kind: v.key === 'cleaning' ? brief()[2] : '' };
}
/** The whole home, the way it was set the last time: after the steps for a new map. */
ACT.everything = () => { J.target = 'all'; all(); return ACT.start(); };
/* Nothing to show yet, or no vacuum at all */
function empty() {
  const el = $('#empty'), d = live.devices, app = live.app, has = !!live.duid || bare.on; let t = null;
  if (!has) t = !live.connected && !d ? ['Connecting…', ''] : app?.sessionProblem ? ['Your server needs a moment', app.sessionProblem] : d && !live.devicesError ? ['No vacuum connected yet', 'As soon as one is paired with your server, it shows up here.', '<a class="btn go" href="/admin#guide" target="_top">Open the setup guide</a>'] : live.devicesError ? ["Can't read your vacuums right now", 'Trying again.'] : ['Connecting…', ''];
  el.hidden = !t; $('#frame').inert = !!t; if (t) put('#empty', `<div><h1>${esc(t[0])}</h1><p>${esc(t[1])}</p>${t[2] || ''}</div>`);
}
/* How far the clean is, asked for every five seconds while someone looks at it. */
let asking = false, asked = 0;
async function follow(again) {                                                   // again: something was just changed, so don't wait
  if (!v.job || !live.duid || !live.connected) { if (live.course) { live.course = null; all(); } return; } if (asking || document.hidden || (again !== true && live.course && Date.now() - asked < 4800)) return; asking = true; asked = Date.now(); const duid = live.duid;
  try { const c = await call('course'); if (duid === live.duid) { live.course = v.job ? c : null; refresh(); } } catch { /* the next time */ } asking = false;
}
setInterval(follow, 2500); document.addEventListener('visibilitychange', follow);
on('map', takeMap); on('vac own link app', refresh);
on('devices', () => { if (was !== live.duid) { was = live.duid; Object.assign(J, { target: 'all', picks: [], zones: [], routine: null, per: {}, sel: null }); trail.way = []; trail.at = null; things = []; furniture = []; if (live.duid) setTimeout(() => { call('fetchDockSettings').catch(() => {}); call('fetchConsumables').catch(() => {}); call('fetchFloorMaps').catch(() => {}); call('fetchMopMode').catch(() => {}); if (J.plan === 'rooms') call('fetchRoomCleanModes').catch(() => {}); }, 600); } refresh(); });
E.onTool?.push(() => all());
heard.push(() => { v = now(); all(); empty(); });
document.addEventListener('change', e => { if (e.target.dataset.pick === 'vacuum') choose(e.target.value); });
document.addEventListener('keydown', e => { if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return; if (sheet) { sheet = ''; all(); } else if (marked) ACT['mark-x'](); else if (picking && !size) ACT.unpick(); else if (aim) { aim = false; all(); } else if (tool()) { E.closeTool?.(); all(); } });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', look);
heard.push(() => { if (size !== wide()) { shape(); all(); } });
new ResizeObserver(() => { if (size !== wide()) { shape(); sheet = ''; pad = null; if (tab === 'map') $('#main').dataset.now = ''; all(); } }).observe($('.page'));
