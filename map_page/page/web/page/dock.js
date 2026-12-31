/* Dock: what it can do right now, how long each part still lasts, and what it does by itself.
   The first half is shared with Settings: asking the vacuum for its settings, saving one, and drawing without a jump. */
import { CONSUMABLE_LIFETIME_S as LIFE, CONSUMABLE_LIFETIME_RUNS as RUNS, newFeatureBit, percentLeft } from '../../shared/codes.ts';
import { DockCapabilities } from '../../shared/dock.ts';
import { featureDef, featureEnabled } from '../../shared/features.ts';
import { $, ACT, ask, esc, ic, TAB, tab, drawn, sw, toast, big, bare, pickOne } from './kit.js';
import { live, on, call, run, name } from './live.js';
import { now, dockSays, problem } from './state.js';
import { can } from './how.js';
import { dockCan, trio } from './map.js';
import { sliding } from './picks.js';
import { cleansTray } from '../../shared/docks.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const offline = () => ['link', 'offline'].includes(now().key);
export const repaint = () => { if (tab === 'dock' || tab === 'settings' || tab === 'setup' || tab === 'map') TAB[tab].live('vac'); };

/* ---- Asking: a screen says what it needs, each thing is asked once and again after a minute ---- */
const asked = {}, ask1 = a => asked[live.duid + ' ' + a];
export function need(list, age = 6e4) {
  if (!live.snap || bare.on || offline()) return;                               // asking a silent vacuum would wipe what is known
  for (const a of list) {
    const was = ask1(a); if (was && (was.busy || Date.now() - was.at < age)) continue;
    const x = asked[live.duid + ' ' + a] = { busy: true, at: Date.now(), ok: was?.ok, tried: was?.tried, got: was?.got };
    call(a).then(r => { x.got = r; x.ok = true; }, () => {}).then(() => sleep(150)).then(() => { x.busy = false; x.tried = true; x.at = Date.now(); repaint(); });
  }
}
/** Has the vacuum answered this one? */
export const told = a => { const x = ask1(a); return !!x && !!x.ok && (!x.busy || !!x.tried); };
export const waiting = list => !bare.on && !offline() && list.some(a => !ask1(a)?.tried);
export const answerOf = a => ask1(a);
/** For our own actions that answer with how things are now, like 'quiet': does it, and keeps the answer as what is known. */
export const via = (action, args) => { const duid = live.duid; return async () => { const r = await call(action, args, duid); (asked[duid + ' ' + action] ??= { at: Date.now(), ok: true, tried: true }).got = r; }; };

/* ---- Saving: the control changes at once and stays so until the vacuum reports it, or goes back with a reason ---- */
const hold = {}; let line = Promise.resolve();
/** What to show: what a person just chose, or what the vacuum reports. */
export const shown = (key, real) => { const h = hold[key]; return h && h.duid === live.duid ? h.v : real; };
/** save('volume', 60, () => call(…), () => what the vacuum reports now, { pause: ms to wait for more changes }) */
export async function save(key, value, act, real, { pause = 0, done = 'Saved' } = {}) {
  if (value === shown(key, real())) return;
  const h = hold[key] = { v: value, duid: live.duid }, mine = () => hold[key] === h; repaint();
  if (pause) await new Promise(r => { h.go = r; setTimeout(r, pause); });
  return line = line.then(async () => {
    if (!mine()) return; h.go = null;                                // changed again meanwhile: only the last choice counts
    const ok = await run(act), same = () => live.duid !== h.duid || real() === value;
    for (let i = 0; ok && i < 40 && mine() && !same(); i++) await sleep(100);
    if (!mine()) return; delete hold[key]; repaint(); if (!ok) return;
    if (same()) toast(done); else toast(`${name()} didn't keep that setting`, true);
  });
}
/** Saves right away what still waits for more changes. */
export const flush = () => Object.values(hold).forEach(h => h.go?.());
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

/* ---- Drawing: changes only what is different, so focus, scroll place and typing stay as they are ---- */
const keyOf = n => n.nodeType !== 1 ? '#' + n.nodeType : n.id || n.dataset.key || [n.tagName, n.dataset.do, n.dataset.v].join();
function morph(a, b) {
  if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; return; }
  if (a.hasAttribute('aria-busy')) return;                           // run() is showing something on it
  const own = a.dataset.own !== undefined && b.dataset.own !== undefined; // what's in there draws itself
  for (const { name: n } of [...a.attributes]) if (!b.hasAttribute(n)) a.removeAttribute(n);
  for (const { name: n, value } of b.attributes) if (a.getAttribute(n) !== value) a.setAttribute(n, value);
  if (own) return;
  if (a.tagName === 'INPUT') { if (a.value !== b.value && !(a === document.activeElement && !a.value)) a.value = b.value; return; }
  const next = [...b.childNodes], stay = new Set(next.map(keyOf)), kids = a.childNodes;
  for (const n of [...kids]) if (!stay.has(keyOf(n))) n.remove();
  next.forEach((n, i) => {
    let j = i; while (j < kids.length && keyOf(kids[j]) !== keyOf(n)) j++;
    if (j === kids.length) return a.insertBefore(n, kids[i] || null);
    if (j !== i) a.insertBefore(kids[j], kids[i]); morph(kids[i], n);
  });
  while (kids.length > next.length) a.lastChild.remove();
  if (a.tagName === 'SELECT' && a.value !== b.value) a.value = b.value;
}
/** Puts a screen on the page, the first time as it is, later only what changed. */
export function paint(main, html) {
  const t = document.createElement('template'); t.innerHTML = `<div class="sheet-page ds">${html}</div>`; const page = $(':scope>.ds', main);
  if (sliding(main)) return;                                         // someone is moving a slider, it's drawn once they let go
  if (page) morph(page, t.content.firstChild); else main.replaceChildren(t.content);
}

/** Under the title of a screen while no vacuum is added */
export const LATER = 'These turn on once a vacuum is paired. Some models have fewer.';
/* One setting with its choices: the row says which one is on, and a press opens the list. list: [[value, name, what it does], …] */
const CHOICE = {};
export const choice = (key, title, list, value, say = '') => {
  if (bare.on) value = say = '';                                      // no vacuum yet: nothing is chosen
  else if (!list.some(([v]) => String(v) === String(value))) list = [...list, [value, 'Other']];
  CHOICE[key] = { title, list, value }; const is = list.find(([v]) => String(v) === String(value))?.[1] || '';
  return `<div class="set tall" data-key="${key}"><span><b>${esc(title)}</b><small>${esc(say)}</small></span><button class="val" data-do="choose" data-v="${key}" aria-label="${esc(title)}: ${esc(is || 'not set')}"${bare.on ? ' disabled' : ''}><span>${esc(is)}</span>${ic('right')}</button></div>`;
};
ACT.choose = async (el, key) => {
  const c = CHOICE[key], at = live.duid, f = TAB[tab]?.acts?.[key]; if (!c || !f) return;
  const v = await pickOne(c.title, '', c.list.filter(([, t]) => t !== 'Other'), c.value); if (v !== String(c.value) && v !== '' && at === live.duid) f(el, v);
};
export const toggle = (key, title, isOn, say = '') => `<div class="set" data-key="${key}"><span><b>${esc(title)}</b><small>${esc(say)}</small></span>${sw(key, isOn, title)}</div>`;
export const away = () => `<p class="ds-away" data-key="away">${esc(now().key === 'link' ? "There's no connection right now." : `${name()} is offline.`)} Here is what was last set. You can change it once it's back.</p>`;
export const askingLine = () => `<p class="ds-asking" data-key="asking" role="status">Asking ${esc(name())}…</p>`;
document.addEventListener('change', e => { const k = e.target.dataset?.set; if (k) TAB[tab]?.acts?.[k]?.(e.target, e.target.value); });

/* One of the vacuum's own options: its value, or null when this vacuum doesn't have it. Switches count as 0 and 1. */
export const option = id => { const f = live.snap?.features.find(x => x.id === id), d = featureDef(id); return !f || !d ? null : d.choices ? f.value : +featureEnabled(d, f.value); };
export const setOption = (id, value) => { const duid = live.duid; return save(id, value, () => call('setFeature', { id, value }, duid), () => option(id)); };

/* ==== The screen ==== */
/* job: what a person does with it. Hours of cleaning are counted in seconds, the dock's own parts in washes. */
const PARTS = [
  { id: 'main', key: 'mainBrushWorkTime', field: 'main_brush_work_time', name: 'Main Brush', life: LIFE.mainBrush, job: 'change', care: 'Pull off hair every 2 weeks.' },
  { id: 'side', key: 'sideBrushWorkTime', field: 'side_brush_work_time', name: 'Side Brush', life: LIFE.sideBrush, job: 'change', care: 'Pull off hair once a month.' },
  { id: 'filter', key: 'filterWorkTime', field: 'filter_work_time', name: 'Filter', life: LIFE.filter, job: 'change', care: 'Rinse every 2 weeks and let it dry for 24 hours.' },
  { id: 'sensor', key: 'sensorDirtyTime', field: 'sensor_dirty_time', name: 'Sensors', life: LIFE.sensor, job: 'wipe', care: 'Wipe with a soft, dry cloth.' },
  { id: 'scrub', key: 'cleaningBrushWorkTime', field: 'cleaning_brush_work_times', name: 'Dock Brush', life: RUNS.cleaningBrush, job: 'both', washes: true, care: "Scrubs the mop. Rinse it when it's dirty." },
  { id: 'sieve', key: 'strainerWorkTime', field: 'strainer_work_times', name: 'Dock Filter', life: RUNS.strainer, job: 'both', washes: true, care: "Catches dirt from the mop. Rinse it when it's dirty." }
];
const JOB = {
  change: { did: 'I changed it', now: 'Change it now', soon: 'Change soon', head: 'needs changing', done: 'Just changed', ask: n => `Is there a new ${n} in?` },
  wipe: { did: 'I cleaned them', now: 'Wipe them now', soon: 'Wipe soon', head: 'need wiping', done: 'Just cleaned', ask: () => 'Did you wipe the sensors?' },
  both: { did: 'I did it', now: 'Clean or change it now', soon: 'Clean or change soon', head: 'needs cleaning or changing', done: 'Just done', ask: n => `Did you clean or change the ${n}?` }
};
let asking = '', done = '', of = null;                                // the part being asked about, the one just done, and of which vacuum
const parts = () => { const c = live.snap?.consumables; return c ? PARTS.filter(p => c[p.key] != null).map(p => ({ ...p, used: c[p.key], left: Math.max(0, p.life - c[p.key]), share: percentLeft(c[p.key], p.life) / 100 })) : []; };
const level = p => p.left <= 0 ? 'b' : p.share <= .1 ? 'w' : '';
const amount = p => { if (p.washes) return `${p.left} ${p.left === 1 ? 'wash' : 'washes'}`; const h = Math.round(p.left / 3600); return h < 1 ? 'less than 1 hour' : h === 1 ? 'about 1 hour' : `about ${h} hours`; };
const from = p => p.washes ? `${p.life} washes` : `${p.life / 3600} hours`;
const words = p => { const j = JOB[p.job]; if (bare.on) return `${{ change: 'Change', wipe: 'Wipe', both: 'Clean or change' }[p.job]} after ${from(p)}`; const left = `<i>${amount(p)} left</i>`; return p.id === done && !level(p) ? `${j.done}, ${left}` : level(p) === 'b' ? j.now : level(p) === 'w' ? `${j.soon}, ${left}` : `${big(amount(p))} left`; };
/** The names of the parts that need attention, for the line beside every screen */
export const due = () => parts().filter(level).map(p => p.name);

/* Each part is a ring that empties. A press says more, and starts its count again. */
const ring = p => { const c = level(p), n = Math.round(p.share * 100); return `<button class="ds-ring ${c}" data-do="ask" data-v="${asking === p.id ? '' : p.id}" data-key="ring-${p.id}" aria-expanded="${asking === p.id}" aria-label="${p.name}: ${esc(words(p).replace(/<[^>]+>/g, ''))}"${bare.on ? ' disabled' : ''}><i style="--n:${bare.on ? 0 : n}"><b>${bare.on ? '' : n + '%'}</b></i>${p.name}</button>`; };
const about = p => { const c = level(p), j = JOB[p.job]; return `<div class="ds-ask" data-key="ask-${p.id}"><p><b>${p.name}</b><span class="${c === 'b' ? 'bad' : c === 'w' ? 'warn' : p.id === done ? 'good' : 'soft'}">${words(p)}</span></p><p class="soft">${p.care} ${j.ask(p.name.toLowerCase())} Then the count starts again at ${from(p)}.</p><div class="two"><button class="btn" data-do="ask" data-v="">Not yet</button><button class="btn go" data-do="renew" data-v="${p.id}">${j.did}</button></div></div>`; };

/* What the dock does by itself: only what this dock has and what the vacuum has answered */
const caps = () => { const s = live.snap; return new DockCapabilities(s.model, s.featureSet, s.newFeatureSet); };
const WHEN = ['dust_collection_frequency', 'dust_collection_switch'];
const wet = () => dockCan().wash, dries = () => { const s = live.snap.dockSettings.dryTimeSeconds; return s === null ? null : String(s); };
/* When it dries: '' = after a clean, '14:00' = every day then, 'other' = on days set elsewhere, null = this vacuum has no such choice */
const dryAt = () => { const d = answerOf('drying')?.got; return !d ? null : !d.timed ? '' : d.at === null ? 'other' : `${String(d.at / 60 | 0).padStart(2, '0')}:${String(d.at % 60).padStart(2, '0')}`; };
const setDryAt = v => save('dryat', v, via('drying', { at: v ? v.split(':').reduce((h, m) => h * 60 + +m, 0) : null }), dryAt, { pause: v ? 1200 : 0 });
/* How drying starts: off = only when someone presses Dry mop, auto = after a clean, day = at a set time */
const dry = () => !live.snap.dockSettings.mopDrying ? 'off' : dryAt() ? 'day' : 'auto';
const every = () => { const w = live.snap.dockSettings.smartWash; return !w ? '' : w.mode === 1 ? 'room' : w.mode === 2 ? 'smart' : String(w.intervalSeconds / 60); };
const thorough = () => { const s = live.snap; return caps().washModeCode(s.dockSettings.washMode, s.status.dockType); };
/* The minutes between two washes this vacuum can be told, with the one it has now */
const washTimes = now_ => { const t = caps().washIntervals.map(String); return /^\d/.test(now_) && !t.includes(now_) ? [...t, now_] : t; };
/* The rows of each card: { wash, dust, dry, care } */
function autos() {
  const s = live.snap, d = s.dockSettings, c = caps(), t = s.status.dockType, has = dockCan(), all = { wash: [], dust: [], dry: [], care: [] }; if (!t) return { wash: '', dust: '', dry: '', care: '' };
  if (wet() && d.smartWash) {
    const v = shown('every', every()), timed = /^\d/.test(v), smart = c.washFrequencyOptions.some(o => o.mode === 2);
    all.wash.push(choice('every', 'Mop Wash Frequency', [...(smart ? [['smart', 'Smart Mop Wash', 'When the mop is dirty.']] : []), ['room', 'By Room', 'After every room.'], ['time', 'By Time', 'After some minutes of cleaning.']], timed ? 'time' : v, v === 'room' ? 'Washes the mop after every room.' : v === 'smart' ? 'Washes the mop when it is dirty.' : ''));
    if (timed) all.wash.push(choice('minutes', 'Time between washes', washTimes(v).map(m => [m, m + ' min']), v));
  }
  const modes = c.washModes(t, s.status.dockStatus), has10 = modes.some(m => m[0] === 10), said = { 0: ['Light', 'Quick, for light dirt.'], 1: ['Balanced', ''], 2: ['Deep', 'Takes longer, for a dirty mop.'], 8: ['Soak', 'Soaks the mop first.'] }, levels = modes.filter(m => m[0] !== 10).map(([m, l]) => [m, ...(m === 8 ? [big(l.toLowerCase()), said[8][1]] : said[m] || [l, ''])]);
  if (wet() && d.washMode !== null && modes.length > 1) {
    const v = shown('thorough', thorough()), own = v !== 10, volume = (key, title) => choice(key, title, levels, v, levels.find(l => l[0] === v)?.[2]);
    if (!has10) all.wash.push(volume('thorough', 'Washing Mode'));
    else { all.wash.push(choice('thorough', 'Washing Mode', [[10, 'Smart', 'The dock decides each time.'], ['own', 'Custom', 'You pick how much water.']], own ? 'own' : 10, own ? '' : 'The dock decides each time.')); if (own) all.wash.push(volume('volume', 'Water Volume for Mop Washing')); }
  }
  if (wet() && d.washWaterTemperature !== null) all.wash.push(choice('warm', 'Water Temperature', [[0, 'Room Temperature'], [1, 'Warm Water'], [2, 'Hot Water']], shown('warm', d.washWaterTemperature), 'For washing the mop.'));
  if (option('clean_fluid_delivery') !== null) all.wash.push(choice('fluid', 'Cleaning Solution Filling', [[0, 'None'], [1, 'Standard'], [3, 'High Volume']], shown('clean_fluid_delivery', option('clean_fluid_delivery')), 'From the dock, into the water for the mop.'));
  const when = has.empty ? WHEN.find(id => option(id) !== null) : null;
  if (when) {
    const v = shown(when, option(when)), quiet = s.dnd?.enabled && answerOf('quiet')?.got?.dust !== 0 ? ', but not in quiet hours' : '', often = when === WHEN[0];
    all.dust.push(choice(when, 'Dustbin Auto-Empty Frequency', [[0, 'Off', 'You empty it yourself.'], [1, often ? 'Balanced' : 'On', 'After each clean.'], ...(often ? [[2, 'High', 'While it cleans too. Good with pets or many carpets.']] : [])], v, v === 0 ? 'You empty the dustbin yourself.' : v === 2 ? `While it cleans too${quiet}.` : `After each clean${quiet}.`));
  }
  if (has.empty && d.autoEmptyMode !== null && c.autoEmptyModes.length) {
    const v = shown('strong', d.autoEmptyMode);
    all.dust.push(choice('strong', 'Empty Mode', [[0, 'Smart', 'The dock picks how strong.'], [1, 'Light'], [2, 'Balanced'], ...(d.autoEmptyMode === 3 ? [[3, 'Strong']] : []), [4, 'Max']], v, v === 0 ? 'The dock picks how strong.' : ''));
  }
  if (d.mopDrying !== null) {
    const v = shown('dry', dry()), at = shown('dryat', dryAt()), long = d.dryTimeSeconds === null ? [] : c.dryTimeOptions(d.dryTimeSeconds).map(([sec, l], i) => [String(sec), i < 3 ? `${['Eco', 'Standard', 'Deep'][i]}, ${l}` : l]);
    all.dry.push(choice('dry', 'Drying Start Method', [['off', 'Manually Start Drying', 'Only when you press Dry mop.'], ['auto', 'Auto Drying', 'After each clean.'], ...(dryAt() === null ? [] : [['day', 'Scheduled Drying', 'Every day at a set time.']])], v, v === 'off' ? 'Only when you press Dry mop.' : v === 'day' ? '' : 'After each clean.'));
    if (v === 'day' && at) all.dry.push(`<label class="set" data-key="dryat"><span><b>Dries at</b><small>${at === 'other' ? 'Other days were set in another app.' : 'Every day.'}</small></span>${at === 'other' ? '' : `<input type="time" id="dryat" data-set="dryat" value="${at}" required>`}</label>`);
    if (long.length) all.dry.push(choice('drylong', 'Duration', long, shown('drylong', dries()), 'Longer helps in a humid room.'));
  }
  const press = (key, title, small) => `<div class="set" data-key="${key}"><span><b>${title}</b><small>${small}</small></span><button class="btn" data-do="${key}"${bare.on ? ' disabled' : ''} aria-label="Start: ${title}">Start</button></div>`;
  if (wet() && cleansTray(t)) all.care.push(press('tray', 'Self-Cleaning for Cleaning Tray', 'Takes about a minute.'));
  if (wet() && newFeatureBit(s.newFeatureSet, 27)) all.care.push(press('tank', 'Drain On-Board Water Tank', 'The dock pumps it out.'));
  const mops = live.own?.mops; if (mops) { const on = shown('mops', mops.on);
    all.care.push(toggle('mops', 'Leave the mops off after vacuuming', on, !on ? 'It puts them on after every clean.' : mops.fails > 1 ? 'It puts them on anyway, so this does nothing on your vacuum.' : mops.worked === false ? 'It put them on anyway last time. The next clean without mopping tries once more.' : mops.worked ? 'They stayed off last time. It then stays set to vacuum only until the next clean.' : 'After the next clean without mopping, you see here if it worked.')); }
  return Object.fromEntries(Object.entries(all).map(([k, rows]) => [k, rows.join('')]));
}

/** How often it washes the mop while it cleans, for More options on Clean: { is: 'smart' | 'room' | '15', smart, times }, or null when this dock can't */
export const washing = () => { const d = live.snap?.dockSettings; if (!live.snap?.status.dockType || !wet() || !d.smartWash) return null; const is = bare.on ? '' : shown('every', every()); return { is, smart: caps().washFrequencyOptions.some(o => o.mode === 2), times: washTimes(is) }; };
const NEEDS = ['fetchConsumables', 'fetchDockSettings', 'fetchFeatures', 'fetchDnd', 'quiet', 'drying'];
/* The line under the title: a problem first, else what the dock does and where the vacuum is */
function says() {
  if (bare.on) return LATER; const v = now(), d = dockSays(v), n = name(), code = live.snap.status.dockErrorStatus; if (code) return ''; if (['washing', 'emptying'].includes(v.key)) return v.head + '.';
  const at = v.away || v.job && !['refill'].includes(v.key) || !v.rest && v.key !== 'refill' ? '' : v.battery < 100 && ['charging', 'drying', 'refill'].includes(v.key) ? `${n} is in and charging.` : `${n} is in.`; return [d.text && d.text + '.', at].filter(Boolean).join(' ');
}
const card = (key, title, body) => body ? `<section data-key="${key}">${title ? `<h3>${title}</h3>` : ''}<div class="ds-card">${body}</div></section>` : '';
function html() {
  if (of !== live.duid) { of = live.duid; asking = done = ''; }
  if (!live.snap) return `${live.duid ? askingLine() : ''}`;
  const all = parts(), off = offline(), c = dockCan(), auto = autos(), still = waiting(NEEDS.slice(1, 3)) && !off && !!live.snap.status.dockType, code = bare.on ? 0 : live.snap.status.dockErrorStatus, open = all.find(p => p.id === asking);
  const look = [can().mop && ['Mop cloths', 'New ones after 1 to 3 months'], c.empty && ['Dust bag', "Change it when it's full"], c.wash && ['Dirty water tank', 'Rinse it when you empty it'], c.wash && ['Cleaning tray', 'Wipe it when it looks dirty'], ['Dustbin and wheels', 'Clean them when needed']].filter(Boolean);
  const [head, fix] = code ? problem(code) : ['', []], shut = off || bare.on ? ' disabled' : '';
  return `${code ? `<div class="bubble plain" data-key="trouble"><b class="warn">${esc(head)}</b><ol class="fix">${fix.map(x => `<li><span>${esc(x)}</span></li>`).join('')}</ol></div>` : `<p class="sub" data-key="says" aria-live="polite">${esc(off ? '' : says())}</p>`}${off ? away() : ''}
    <div class="ds-half"><div data-key="left"><div data-key="trio">${trio(true)}</div>
      ${card('parts', bare.on ? 'Maintenance' : 'Maintenance, tap a part to reset it', `${all.length ? `<fieldset${shut}><div class="ds-rings">${all.map(ring).join('')}</div>${open ? about(open) : ''}</fieldset>` : waiting(NEEDS.slice(0, 1)) ? askingLine() : `<p class="soft">${esc(name())} hasn't said how its parts are.</p>`}
        <details data-key="care"><summary><span><b>Look at these yourself</b><small>${look.map(([t]) => t).join(', ')}</small></span>${ic('right')}</summary><p class="soft">${esc(big(name()))} doesn't keep count of them.</p><dl>${look.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl></details>`)}</div>
      <fieldset data-key="right"${shut}>${['wash', 'dust', 'dry', 'care'].map(k => card(k, '', auto[k])).join('')}${still ? askingLine() : ''}</fieldset></div>`;
}
/* Other words to find a row by */
const ALSO = { every: 'wash while cleaning', minutes: 'wash while cleaning', thorough: 'how well it washes', volume: 'how well it washes', warm: 'water for washing hot cool', fluid: 'add cleaning fluid detergent soap', dust_collection_frequency: 'empty the dust', dust_collection_switch: 'empty the dust', strong: 'how strong it empties', dry: 'dry the mop when it dries', drylong: 'dry the mop hours', dryat: 'when it dries', tray: 'clean the washing tray', tank: "empty the vacuum's water tank" };
/** Every row of this screen, for the search on the page around this one */
export const index = () => { if (!live.snap) return []; const a = autos(); return [...rowsOf(a.wash + a.dust + a.dry + a.care, 'Dock', 'dock//', ALSO), ...parts().map(p => ({ text: p.name, small: bare.on ? '' : words(p).replace(/<[^>]+>/g, ''), group: 'Dock', to: 'dock//ring-' + p.id }))]; };
export const rowsOf = (html, group, to, also = {}) => { const t = document.createElement('template'); t.innerHTML = html; return [...t.content.querySelectorAll('.set[data-key]')].map(r => ({ text: $('b', r)?.textContent || '', small: $('small', r)?.textContent || '', group, to: to + r.dataset.key, also: also[r.dataset.key] || '' })).filter(r => r.text); };

/* A choice with arrow keys keeps the keyboard on the chosen one. */
export const pick = f => (el, v) => { if (el.isConnected && el.tagName === 'BUTTON') el.focus({ preventScroll: true }); f(v, el); };
const say = (action, args) => { const duid = live.duid; return () => call(action, args, duid); };
const setEvery = v => save('every', v, say('setWashFrequency', { mode: v === 'room' ? 1 : v === 'smart' ? 2 : 0, intervalMinutes: /^\d/.test(v) ? +v : null }), every), setWash = v => save('thorough', v, say('setWashMode', { mode: v }), thorough);
TAB.dock = {
  draw(main) { need(NEEDS); paint(main, html()); },
  live(what) { if (what !== 'vac' && what !== 'own' || !$('#main')) return; need(NEEDS.filter(a => !told(a)), 15e3); paint($('#main'), html()); },
  leave() { asking = done = ''; flush(); },
  acts: {
    ask(el, id) { const was = asking; asking = id; repaint(); $(id ? '.ds-ask .go' : `[data-key="ring-${was}"]`)?.focus({ preventScroll: true }); $('.ds-ask')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
    async renew(el, id) {
      const p = parts().find(x => x.id === id), used = () => parts().find(x => x.id === id)?.used ?? 0; if (!p) return;
      if (!await run(say('resetConsumable', { field: p.field }), { el, wait: 'One moment…' })) return;
      const fresh = () => used() < p.used || p.used < 60; for (let i = 0; i < 40 && !fresh(); i++) await sleep(100);
      if (!fresh()) return toast(`${name()} didn't start the count again. Try once more.`, true);
      const kept = document.activeElement === el || document.activeElement === document.body; asking = ''; done = id; repaint(); toast(`${p.name}: counting again from ${from(p)}`);
      if (kept) $(`[data-key="ring-${id}"]`)?.focus({ preventScroll: true });
    },
    dust_collection_frequency: pick(v => setOption(WHEN[0], +v)), dust_collection_switch: pick(v => setOption(WHEN[1], +v)),
    strong: pick(v => save('strong', +v, say('setAutoEmptyMode', { mode: +v }), () => live.snap.dockSettings.autoEmptyMode)),
    /* By Time starts with the minutes it had before, or a quarter of an hour. */
    every: pick(v => { if (v === 'time') { if (/^\d/.test(shown('every', every()))) return; const t = washTimes(''), was = String((live.snap.dockSettings.smartWash?.intervalSeconds || 0) / 60); v = t.includes(was) ? was : t.includes('15') ? '15' : t[0]; } setEvery(v); }), minutes: pick(v => setEvery(v)),
    thorough: pick(v => { if (v !== 'own') return setWash(+v); if (shown('thorough', thorough()) === 10) setWash(caps().washModes(live.snap.status.dockType, live.snap.status.dockStatus).some(m => m[0] === 1) ? 1 : 0); }), volume: pick(v => setWash(+v)),
    warm: pick(v => save('warm', +v, say('setWashWaterTemperature', { value: +v }), () => live.snap.dockSettings.washWaterTemperature)),
    /* Off, after a clean, or at a set time: the vacuum keeps the first apart from the last. */
    dry: pick(v => {
      const on = live.snap.dockSettings.mopDrying, at = dryAt(), power = say('setMopDrying', { enabled: v !== 'off' }), again = via('drying'), set = via('drying', { at: v === 'day' ? 14 * 60 : null });
      save('dry', v, async () => { if ((v !== 'off') !== on) await power(); if (at !== null) await again(); if (v !== 'off' && dryAt() !== null && !!dryAt() !== (v === 'day')) await set(); }, dry);
    }),
    drylong: pick(v => save('drylong', v, say('setDryTime', { seconds: +v }), dries)), dryat(el, v) { if (v) setDryAt(v); else repaint(); },
    mops() { const on = !shown('mops', live.own.mops.on); save('mops', on, say('mopsOff', { on }), () => live.own?.mops?.on); },
    fluid: pick(v => setOption('clean_fluid_delivery', +v)),
    async tray(el) { if (await ask('Clean the tray?', `The dock rinses the tray it washes the mop in. ${name()} has to be in the dock.`, 'Start')) run(say('tray'), {}, { el, wait: 'Starting…', done: 'The dock cleans its tray' }); },
    async tank(el) { if (await ask('Drain the water tank?', `The dock pumps the water out of the tank in ${name()}. It stays in the dock until that is done.`, 'Start')) run(say('emptyInbuiltWaterTank'), {}, { el, wait: 'Starting…', done: 'Emptying the water tank' }); }
  }
};
on('link', repaint);
drawn.push(() => { if (tab === 'dock' && $('#main .ds')) paint($('#main'), html()); });   // a pressed button says what it does right now
