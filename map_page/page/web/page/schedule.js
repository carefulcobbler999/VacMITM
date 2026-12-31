/* Schedule: the next clean in words, the planned cleans, the routines you start yourself with one press, and the coming seven days. With room for it the past cleans stand beside them.
   The plans live on the VacMITM server (server/vacmitm.ts) and are started there, so this page doesn't have to be open. */
import { $, esc, ic, opts, sw, toast, ask, keep, and, big, clock, when, TAB, ACT, tab, bare, windowed } from './kit.js';
import { live, name, named, call, run } from './live.js';
import { HOW as USUAL, can, fit, sayHow } from './how.js';
import { levels, picked } from './picks.js';
import { askPast, past } from './history.js';

const LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'], DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], ALL = [0, 1, 2, 3, 4, 5, 6];
const IDEAS = [[540, ALL], [600, [0, 1, 2, 3, 4]], [660, [5]]];     // offered while nothing is planned: [time, days]

let main = null, form = null, gone = null, goneTimer, shown = '', shownFor = null, asked = null;   // form = the one clean that is open for changes; gone = what Undo brings back

/* ---- Times. Every plan keeps the time zone of the home it was made in. ---- */
const HERE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
const formats = {}, ZONE = z => formats[z] ??= (() => { const make = timeZone => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); try { return make(z); } catch { return make(HERE); } })();
/* What a clock on the wall shows there: { date: '2026-12-25', min: minutes after midnight } */
const wall = (z = HERE, ms = Date.now()) => { const p = Object.fromEntries(ZONE(z).formatToParts(ms).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, min: p.hour * 60 + +p.minute }; };
const ahead = (z, n) => { const d = new Date(wall(z).date + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d; };
const weekday = (n, z) => (ahead(z, n).getUTCDay() + 6) % 7, key = (n, z) => ahead(z, n).toISOString().slice(0, 10);
const time = m => clock(m / 60 | 0, m % 60), AMPM = /[a-z]/i.test(time(780));
const dayName = (n, z) => n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 7 ? DAY[weekday(n, z)] : 'next ' + DAY[weekday(n, z)];
const due = (p, n) => (p.date ? p.date === key(n, p.zone) : p.days.includes(weekday(n, p.zone))) && (n > 0 || p.at > wall(p.zone).min);
const comes = p => { for (let n = 0; n < 8; n++) if (due(p, n)) return n; return -1; };                                               // the very next one, skipped or not
const runs = p => { for (let n = 0; n < 22; n++) if (due(p, n) && !p.skip.includes(key(n, p.zone))) return n; return -1; };           // the next one that will really run
const days = p => p.days.length === 7 ? 'every day' : p.days.length === 5 && !p.days.includes(5) && !p.days.includes(6) ? 'Monday to Friday' : p.days.length === 2 && p.days[0] === 5 ? 'Saturday and Sunday' : and(p.days.map(d => DAY[d]));

/* ---- What is planned ---- */
const plans = () => live.own?.plans || [], saved = () => live.own?.saved || [], others = () => live.own?.other || [];
const find = id => plans().find(p => p.id === id);
/* Everything that will run by itself, also what another app planned. */
const running = () => [...plans().filter(p => p.on), ...others().filter(o => o.on).map(o => ({ ...o, other: true, skip: [], zone: HERE }))];
const first = () => running().map(p => [runs(p), p]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0] || a[1].at - b[1].at)[0];
/** The next clean in words: "tomorrow at 9:00, Kitchen", or '' when none is planned. */
/** The routines, for Home: a press there starts one */
export const routines = () => saved().map(s => ({ id: s.id, name: s.name, text: [where(s), line(s)].filter(Boolean).join(', ') }));
export const nextText = () => { const f = first(); if (!f) return ''; const to = where(f[1]); return `${dayName(f[0], f[1].zone)} at ${time(f[1].at)}${to ? ', ' + to : ''}`; };

/* ---- Rooms. Names of a saved map that isn't in use now come from the last time this browser saw it. ---- */
const flag = () => live.snap?.currentFloorFlag ?? 0, floor = f => { const n = live.snap?.floorMaps.find(m => m.mapFlag === f)?.name; return n ? 'the map ' + n : 'map ' + (f + 1); };
const away = p => !p.other && !!live.snap && p.mapFlag !== undefined && p.mapFlag !== flag();
const rooms = () => live.home?.rooms || [];
function remember() { if (!live.home || !live.snap || live.snap.offlineMap || !live.duid) return; const all = keep.get('rooms.' + live.duid, {}), now = Object.fromEntries(rooms().map(r => [r.id, [r.name, r.m2]])); if (JSON.stringify(all[flag()]) !== JSON.stringify(now)) keep.set('rooms.' + live.duid, { ...all, [flag()]: now }); }
const room = (id, p) => { const r = !away(p) && live.home?.room[id]; if (r) return r; if (live.home && !away(p)) return null; const k = keep.get('rooms.' + live.duid, {})[p.mapFlag ?? flag()]?.[id]; return k ? { name: k[0], m2: k[1] } : null; };
const lost = p => !!live.home && !live.snap?.offlineMap && !away(p) && !!p.rooms?.some(id => !live.home.room[id]);
function where(p) {
  if (!p.rooms) return ''; if (!p.rooms.length) return 'Whole home';
  const known = p.rooms.map(id => room(id, p)?.name).filter(Boolean), n = p.rooms.length - known.length;
  if (!n) return and(known); if (!lost(p)) return known.length ? and([...known, n === 1 ? 'one more room' : n + ' more rooms']) : p.rooms.length === 1 ? 'One room' : p.rooms.length + ' rooms';
  return and([...known, n === 1 ? "a room that's no longer on the map" : n + ' rooms that are no longer on the map']);
}
/* How long it takes, from how fast this vacuum was before. 0 = not known. */
function minutes(p) {
  const pace = live.own?.pace; if (!pace || !p.rooms) return 0; if (!p.rooms.length && away(p)) return 0;
  const list = p.rooms.length ? p.rooms.map(id => room(id, p)) : rooms(); if (!list.length || list.some(r => !r)) return 0;
  return list.reduce((s, r) => s + r.m2, 0) * pace * (!p.plan && p.how?.times || 1);
}
const about = m => { m = Math.max(5, Math.round(m / 5) * 5); if (m < 60) return `about ${m}\u00a0minutes`; const h = Math.round(m / 30) / 2; return h === 1 ? 'about an hour' : `about ${h % 1 ? (h | 0) + '½' : h} hours`; };

/* ---- How it cleans, in words. A vacuum without a mop gets no words about mopping. ---- */
const mops = () => !live.snap || can().mop;
/* What was saved, as this vacuum does it: without what it doesn't have */
const fitted = h => live.snap ? fit(h) : h;
const how = p => !p.how ? '' : mops() || p.plan ? sayHow(fitted(p.how), p.plan).replace(', standard settings', '') : sayHow({ ...fitted(p.how), type: 'vac' }).replace(/^Vacuum(, standard settings|, )?/, '');
const line = p => { const m = minutes(p); return big([how(p), m && about(m)].filter(Boolean).join(', ')); };
const low = s => s && s[0].toLowerCase() + s.slice(1);
/* Its quiet hours, only when they are on: [from, to] in minutes */
const quiet = () => { const d = live.snap?.dnd; return d?.enabled ? [d.startHour * 60 + d.startMinute, d.endHour * 60 + d.endMinute] : null; };
const inQuiet = at => { const q = quiet(); return !!q && (q[0] > q[1] ? at >= q[0] || at < q[1] : at >= q[0] && at < q[1]); };
/* A time as large text, with a small am or pm where this browser uses it */
const bigTime = m => { const [, t, half] = time(m).match(/^(.*?)\s*([ap]\.?\s?m\.?)?$/i) || []; return half ? `${esc(t)}<small>${esc(half)}</small>` : esc(time(m)); };

/* ---- The coming seven days ---- */
const pen = document.createElement('canvas').getContext('2d');
function week() {
  const box = main && $('.wk', main); if (!box) return;
  const wide = $('.wk-rail', box)?.clientWidth || 600, small = wide < 460, NOW = wall().min, list7 = running();
  const from = list7.some(p => p.at < 360) ? 0 : 6, to = 24, x = m => Math.max(0, Math.min(wide, (m / 60 - from) / (to - from) * wide)), q = quiet();
  pen.font = `550 ${small ? 13 : 13.5}px Geist, "Segoe UI", system-ui, sans-serif`;
  const marks = []; for (let h = from; h <= to; h += small && (!from || AMPM) ? 6 : 3) marks.push(h);
  const zone = (a, b) => x(b) > x(a) ? `<i class="q" style="left:${x(a)}px;width:${x(b) - x(a)}px"></i>` : '';
  const hatch = (!q ? '' : q[0] > q[1] ? zone(0, q[1]) + zone(q[0], 1440) : zone(...q)) + marks.slice(1, -1).map(h => `<i class="l" style="left:${x(h * 60)}px"></i>`).join('');
  const hour = h => AMPM ? `${h % 12 || 12} ${h % 24 < 12 ? 'am' : 'pm'}` : h, had = document.activeElement?.closest?.('.wk button')?.dataset.v;
  /* Today's cleans that are over: only those the server really tried to start */
  const tried = p => { if (!p.ran) return false; const t = wall(p.zone, p.ran.at); return t.date === key(0, p.zone) && t.min === p.at; };
  box.innerHTML = Array.from({ length: 7 }, (_, n) => {
    const d = ahead(HERE, n), list = [...list7.filter(p => due(p, n)), ...(n ? [] : plans().filter(p => tried(p) && !due(p, 0)))].sort((a, b) => a.at - b.at), lines = [];
    const html = list.map((p, i) => {
      const past = n === 0 && !due(p, 0), bad = past && !p.ran.ok, off = !past && p.skip.includes(key(n, p.zone)), left = x(p.at), w = Math.max(6, x(p.at + minutes(p)) - left), t = time(p.at), to = where(p) || 'in another app';
      const after = off ? ' skipped' : bad ? " didn't start" : '', space = Math.min(wide, list[i + 1] ? x(list[i + 1].at) - 8 : wide) - left - w - 7, short = t + after, full = after ? short : `${t} ${to}`;
      const fits = pen.measureText(full).width + 4, bare = pen.measureText(short).width + 4;
      let side = 'after', text = full, max = space;
      if (space < Math.min(fits, bare + 46)) { text = short; if (space < bare) { side = left - 7 > bare && !i ? 'before' : 'after'; max = side === 'before' ? left - 7 : wide - left - w - 7; } }
      let row = 0; const a = side === 'before' ? left - 7 - bare : left, b = side === 'before' ? left + w : left + w + 7 + Math.min(max, text === full ? fits : bare);
      while (lines[row] > a) row++; lines[row] = b + 4;
      const cap = `<span style="max-width:${Math.floor(max)}px"><b>${esc(t)}</b>${after || (text === full ? ' ' + esc(to) : '')}</span>`;
      const style = `top:${row * 26}px;${side === 'before' ? `right:${wide - left - w}px` : `left:${left}px`}`, words = `${where(p) || 'A clean from another app'}, ${dayName(n, p.zone)} at ${t}`;
      if (past || p.other) return `<span class="b ${side}${past ? ' past' : ' other'}${bad ? ' bad' : ''}" style="${style}"><em style="width:${w}px"></em>${cap}</span>`;
      return `<button class="b${off ? ' off' : ''} ${side}" style="${style}" data-do="skip" data-v="${esc(p.id)}:${n}" aria-pressed="${off}" aria-label="${esc(off ? `Skipped: ${words}, bring it back` : `${words}, skip this one`)}"><em style="width:${w}px"></em>${cap}</button>`;
    }).join('');
    return `<div class="wk-day${n ? '' : ' today'}"><span>${n ? DAY[weekday(n)].slice(0, 3) : 'Today'}${small ? '' : `<small>${d.getUTCDate()}</small>`}</span><div class="wk-rail" style="height:${Math.max(1, lines.length) * 26 + (small ? 14 : 10)}px">${hatch}${n || NOW < from * 60 ? '' : `<i class="now" style="left:${x(NOW)}px"></i>`}<div class="wk-in">${html}</div></div></div>`;
  }).join('') + `<div class="wk-day wk-h"><span></span><div class="wk-rail">${marks.map(h => `<span style="left:${x(h * 60)}px">${hour(h)}</span>`).join('')}</div></div>`;
  if (had) $(`.wk [data-v="${CSS.escape(had)}"]`, main)?.focus({ preventScroll: true });
}

/* ---- The form for a new clean, or for changing one where it stands ---- */
const letters = (p, act) => `<div class="days" role="group" aria-label="Days">${LETTER.map((l, d) => `<button aria-pressed="${p.days.includes(d)}" aria-label="${DAY[d]}" data-do="${act}" data-v="${esc(p.id)}:${d}">${l}</button>`).join('')}</div>`;
const promise = f => { const what = [where(f), f.plan === 'smart' ? how(f) : low(how(f))].filter(Boolean).join(', '); return f.kind === 'saved' ? `Save${f.name.trim() ? ' ' + f.name.trim() : ''}: ${what}` : !f.days.length ? 'Pick at least one day' : `Save: ${days(f)} at ${time(f.at)}, ${what}`; };
function places(f) {
  if (away(f)) return `<p class="soft">${esc(where(f))}. The rooms can be changed while ${esc(floor(f.mapFlag))} is in use.</p>`;
  const chip = (id, text, on) => `<button aria-pressed="${on}" data-do="froom" data-v="${id}">${esc(text)}</button>`;
  return `<div class="chips" role="group" aria-label="Where">${chip('', 'Whole home', !f.rooms.length)}${rooms().map(r => chip(r.id, r.name, f.rooms.includes(r.id))).join('')}</div>${rooms().length ? '' : `<p class="soft">The rooms show here once ${esc(named())} has a map.</p>`}`;
}
/* One way for everything, or the vacuum's own plan, or each room as it is set on Clean */
const plansOf = f => { const c = can(); return [c.smart && ['smart', 'SmartPlan'], ['same', 'Same for all'], c.mop && (rooms().length || f.plan === 'rooms') && ['rooms', 'Each room']].filter(Boolean); };
const PLAN = { smart: () => `${esc(name())} picks suction, water and route itself, from what it finds in each room.`, rooms: () => 'Each room its own way, as it is set on Clean.' };
function editor() {
  const f = form, row = (t, b) => `<div class="line"><span>${t}</span>${b}</div>`, planned = f.kind !== 'saved', m = minutes(f), q = quiet();
  return `<div class="new ed" id="ed" role="group" aria-label="${f.fresh ? 'New clean' : 'Change this clean'}">
    ${planned ? row('Time', `<div class="ed-time"><input id="ed-at" type="time" value="${String(f.at / 60 | 0).padStart(2, '0')}:${String(f.at % 60).padStart(2, '0')}" aria-label="Time"><span id="ed-quiet" class="warn"${inQuiet(f.at) ? '' : ' hidden'}>${q ? `That's in its quiet hours, ${esc(time(q[0]))} to ${esc(time(q[1]))}` : ''}</span></div>`) + row('Days', `<div class="ed-days"><div class="big">${letters(f, 'fday')}</div><button class="txt" data-do="fall">${f.days.length === 7 ? 'Clear' : 'Every day'}</button></div>`)
      : row('Name', `<input id="ed-name" type="text" maxlength="30" value="${esc(f.name)}" placeholder="For example, After dinner" aria-label="Name" autocomplete="off">`)}
    ${row('Where', `<div>${places(f)}</div>`)}
    ${row('How', `<div class="ed-how">${plansOf(f).length > 1 ? opts('fplan', plansOf(f), f.plan || 'same', 'How') : ''}${f.plan ? `<p class="soft">${PLAN[f.plan]()}</p>` : levels(f.how, { pre: 'f' })}</div>`)}
    <div class="ed-end"><button class="btn go" data-do="fsave" id="ed-save"${planned && !f.days.length ? ' disabled' : ''}>${esc(promise(f))}</button>${bare.on ? '' : '<button class="btn" data-do="fclose">Cancel</button>'}${f.fresh ? '' : `<button class="btn quiet" data-do="${planned ? 'del' : 'sdel'}" data-v="${esc(f.id)}">Delete</button>`}</div>
    ${m ? `<p class="soft">Takes ${about(m)}.</p>` : ''}</div>`;
}

/* ---- The lists ---- */
/* Why the last start didn't work, until it worked again. Older than a week is no news any more. */
const failed = p => { if (!p.ran || p.ran.ok || Date.now() - p.ran.at > 7 * 864e5) return ''; const w = when(p.ran.at); return `<span class="warn">Didn't start ${esc(w.day)} at ${esc(time(wall(p.zone, p.ran.at).min))}: ${esc(p.ran.why.replace(/\bthe robot\b/gi, name()))}</span>`; };
const elsewhere = p => wall(p.zone).min === wall().min ? '' : `<span>The time in ${esc(p.zone.split('/').pop().replaceAll('_', ' '))}</span>`;
const row = p => {
  if (form && form.id === p.id) return `<li class="open">${editor()}</li>`;
  const n = comes(p), off = n >= 0 && p.skip.includes(key(n, p.zone)), then = runs(p), to = where(p), day = dayName(n, p.zone);
  const notes = [line(p) && `<span>${esc(line(p))}</span>`, elsewhere(p), !p.on ? '<span>Switched off</span>' : off ? `<span><span class="warn">Skipping ${day}.</span> Next is ${then < 0 ? 'later' : dayName(then, p.zone)}</span>` : '',
    away(p) ? `<span>Only starts while ${esc(floor(p.mapFlag))} is in use</span>` : lost(p) ? '<span class="warn">It won\'t start like this. Press Change and pick the rooms again.</span>' : '', failed(p)];
  return `<li class="${p.on ? '' : 'is-off'}" data-key="${esc(p.id)}"><button class="t num" data-do="edit" data-v="${esc(p.id)}" aria-label="${esc(time(p.at))}, change it">${bigTime(p.at)}</button>${letters(p, 'day')}
    <div class="what"><b>${esc(to)}</b>${notes.filter(Boolean).join('')}</div>
    <div class="do">${p.on && n >= 0 ? `<button class="txt" data-do="skip" data-v="${esc(p.id)}:${n}">${off ? 'Don’t skip' : 'Skip ' + day}</button>` : ''}<button class="txt" data-do="edit" data-v="${esc(p.id)}">Change</button><button class="txt" data-do="del" data-v="${esc(p.id)}">Delete</button></div>
    ${sw('turn', p.on, `${to} at ${time(p.at)}`, p.id)}</li>`;
};
const one = s => form && form.id === s.id ? `<li class="open">${editor()}</li>` : `<li><div class="what"><b>${esc(s.name)}</b><span>${esc(where(s))}</span>${line(s) ? `<span>${esc(line(s))}</span>` : ''}${away(s) ? `<span>For ${esc(floor(s.mapFlag))}</span>` : ''}</div><button class="txt" data-do="sedit" data-v="${esc(s.id)}">Change</button><button class="btn" data-do="begin" data-v="${esc(s.id)}" aria-label="Start ${esc(s.name)}">Start</button></li>`;
const foreign = o => { const own = o.kind === 'vacuum', to = where(o), on = o.once ? (o.date ? 'Once, on ' + new Date(o.date + 'T00:00').toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Once') : big(days(o));
  return `<li class="${o.on ? '' : 'is-off'}"><span class="t num">${bigTime(o.at)}</span><div class="what"><b>${esc(to || 'Its rooms are set in that app')}</b><span>${esc(on)}</span>${o.on ? '' : '<span>Switched off</span>'}</div>${own ? `<button class="txt" data-do="odel" data-v="${esc(o.id)}">Delete</button>${sw('oturn', o.on, `${to || 'Clean'} at ${time(o.at)}`, o.id)}` : ''}</li>`; };

/* ---- The page ---- */
const planning = () => form?.fresh && form.kind !== 'saved', saving = () => form?.fresh && form.kind === 'saved';
const SERVER = 'Your VacMITM server starts these, so its computer has to be on.';
function draw(el) {
  if (el) { main = el; shownFor = live.duid; form = null; gone = null; }
  if (!main || tab !== 'schedule') return; const at = main.scrollTop, side = $('[data-scroll]', main)?.scrollLeft || 0, n = plans().length, o = others(), text = nextText(), act = document.activeElement?.dataset;
  shown = look(); remember();
  if (bare.on) { // no vacuum yet: the form for a new clean and an empty week, to look at
    form = { fresh: true, at: 600, days: [0, 1, 2, 3, 4], rooms: [], how: fit(USUAL), mapFlag: 0, zone: HERE };
    main.innerHTML = `<div class="sheet-page sched${AMPM ? ' ampm' : ''}"><div class="top"><div><p>Once a vacuum is paired, your server can start cleans by itself. Its computer has to be on for that.</p></div></div><fieldset disabled><h3>New clean</h3>${editor()}
      <section class="sect"><h3>The coming seven days</h3><div class="wk"><div class="wk-day"><span></span><div class="wk-rail"></div></div></div></section>
      <section class="sect"><div class="sh"><h3>Routines</h3><button class="txt">Add one</button></div><p class="soft none">Keep a clean you do often, like the kitchen after dinner, and start it with one press.</p></section></fieldset></div>`;
    form = null; week(); watch.disconnect(); watch.observe(main); return;
  }
  if (!live.own) { main.innerHTML = `<div class="sheet-page sched"><div class="top"><div><p>${live.duid ? `Asking ${esc(name())}…` : ''}</p></div></div></div>`; return; }
  const any = running().length || n, q = quiet(), list = past();
  main.innerHTML = `<div class="sheet-page sched${AMPM ? ' ampm' : ''}"><p class="sub" id="next">${text ? 'Next clean: ' + esc(text) : n ? 'Every planned clean is switched off' : 'Nothing planned yet'}</p>
    <div class="half"><div>
    ${n ? `<section><h3 class="pc-only">Planned</h3><ul class="plan">${[...plans()].sort((a, b) => a.at - b.at).map(row).join('')}</ul></section>`
      : planning() ? '' : `<section class="ideas"><h3>${esc(name())} can clean by itself</h3><p class="soft">Pick a start. You can change the time, the days and the rooms before you save it.</p>
        <ul>${IDEAS.map(([m, d], i) => `<li><button data-do="idea" data-v="${i}"><b class="num">${bigTime(m)}</b><span>${esc(big(days({ days: d })))}</span><span class="go">Set it up</span></button></li>`).join('')}</ul></section>`}
    ${planning() ? editor() : `<button class="btn go big plus" data-do="add">${ic('plus')}${n ? 'Plan a clean' : 'Choose another time'}</button>`}
    <section class="sect" data-key="routines"><div class="sh"><h3>Routines</h3><button class="txt" data-do="sadd"${saving() ? ' disabled' : ''}>Add one</button></div>
    ${saving() ? editor() : ''}${saved().length ? `<ul class="saved">${saved().map(one).join('')}</ul>` : saving() ? '' : '<p class="soft none">Keep a clean you do often, like the kitchen after dinner, and start it with one press.</p>'}</section>
    ${any ? `<section class="sect" aria-label="The coming seven days"><h3>The coming seven days</h3><div class="wk"><div class="wk-day"><span></span><div class="wk-rail"></div></div></div>
      <p class="soft key">${plans().some(p => p.on) ? '<span>Tap a clean to skip just that one.</span>' : ''}${q ? `<span><i class="q"></i>Quiet hours, ${esc(time(q[0]))} to ${esc(time(q[1]))}</span>` : ''}</p></section>` : ''}
    ${o.length ? `<section class="sect"><h3>Planned in another app</h3><ul class="other">${o.map(foreign).join('')}</ul>${o.some(x => x.kind === 'server') ? `<p class="soft by">${o.some(x => x.kind === 'vacuum') ? 'The ones without a switch' : 'These'} can only be changed in the app they were made with.</p>` : ''}</section>` : ''}
    <p class="soft by">${SERVER}</p></div>
    <section class="pc-only past"><h3>Past cleans</h3>${list || `<p class="soft">After each clean you see here how it went.</p>`}</section></div></div>
    ${gone ? `<div class="undo" role="status"><span>${esc(gone.text)}</span><button data-do="undo">Undo</button></div>` : ''}`;
  week(); main.scrollTop = at; const kinds = $('[data-scroll]', main); if (kinds) kinds.scrollLeft = side;
  if (act?.slide) $(`[data-slide="${act.slide}"]`, main)?.focus({ preventScroll: true });
  if (act?.do && !main.contains(document.activeElement)) $(`[data-do="${act.do}"][data-v="${CSS.escape(act.v || '')}"]`, main)?.focus({ preventScroll: true });
  const input = $('#ed-at', main), called = $('#ed-name', main), heard = () => { $('#ed-save').textContent = promise(form); };
  input?.addEventListener('input', () => { const [h, m] = input.value.split(':').map(Number); if (!input.value || Number.isNaN(h + m)) return; form.at = h * 60 + m; $('#ed-quiet').hidden = !inQuiet(form.at); heard(); });
  called?.addEventListener('input', () => { form.name = called.value; heard(); });
  watch.disconnect(); watch.observe(main);
}
/* The width changed, or the typeface arrived: the week is measured again. */
let lastWide = 0; const watch = new ResizeObserver(() => { const w = main?.clientWidth; if (tab === 'schedule' && w && w !== lastWide) { lastWide = w; week(); } });
document.fonts?.ready.then(() => tab === 'schedule' && week());

/* Everything the page shows, as one text: only when that changed it is drawn again. The clock is separate, it only moves the week and the headline. */
let minute = '';
const look = () => JSON.stringify([live.duid, name(), live.own && [live.own.plans, live.own.saved, live.own.other, live.own.pace], rooms().map(r => [r.id, r.name, Math.round(r.m2 * 4)]), flag(), live.snap?.floorMaps.map(m => [m.mapFlag, m.name]), quiet(), mops(), !!live.snap?.offlineMap, wall().date, past()]);
function hear() {
  if (!main || tab !== 'schedule') return;
  if (live.duid !== shownFor) { shownFor = live.duid; form = null; gone = null; draw(); }
  // The vacuum's quiet hours are asked for once each time this tab opens.
  if (live.snap && !bare.on && asked !== live.duid) { asked = live.duid; call('fetchDnd').catch(() => {}); }
  if (live.snap && !bare.on && document.body.classList.contains('pc')) askPast();
  if (!form && look() !== shown) { minute = wall().min; return draw(); }
  if (wall().min !== minute) { minute = wall().min; const t = nextText(), p = $('#next', main); if (p && t) p.textContent = 'Next clean: ' + t; week(); }
}

/* ---- What the buttons do ---- */
/* Shown right away, then sent. If the server says no, everything goes back to how it was, and the reason is told. */
async function put(change, action, args, done) {
  const was = structuredClone(live.own); change(live.own); draw();
  const ok = await run(action, args); if (!ok) { live.own = was; draw(); } else if (done) toast(done); return ok;
}
const swap = p => own => { own.plans = own.plans.some(x => x.id === p.id) ? own.plans.map(x => x.id === p.id ? p : x) : [...own.plans, p]; };
const change = (p, done) => put(swap(p), 'planSave', { plan: p }, done);
const parts = v => { const i = v.lastIndexOf(':'); return [v.slice(0, i), +v.slice(i + 1)]; };
const open = f => { form = f.how ? { ...f, how: fitted(f.how) } : f; draw(); $('#ed', main)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); $(f.kind === 'saved' ? '#ed-name' : '#ed-at', main)?.focus({ preventScroll: true }); };
const fresh = o => open({ id: '', fresh: true, at: 600, days: [0, 1, 2, 3, 4], rooms: [], how: fit(USUAL), mapFlag: flag(), zone: HERE, ...o });
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
/* Takes it away at once and offers Undo for a moment. */
async function remove(list, id, action, text, back) {
  const it = live.own[list].find(x => x.id === id); if (!it) return; if (form?.id === id) form = null;
  gone = { text: text(it), back: () => put(own => { own[list] = [...own[list].filter(x => x.id !== id), it]; }, ...back(it)) };
  clearTimeout(goneTimer); goneTimer = setTimeout(() => { gone = null; $('.undo', main)?.remove(); }, 8000);
  if (!await put(own => { own[list] = own[list].filter(x => x.id !== id); }, action, { id })) { gone = null; draw(); }
}
/** Starts a saved clean, also from Saved on Clean and from Home. */
export function begin(id) {
  const s = saved().find(x => x.id === id); if (!s) return;
  if (away(s)) return toast(`${s.name} is for ${floor(s.mapFlag)}. Switch to that map first.`, true);
  if (lost(s)) return toast('One of its rooms is no longer on the map. Open Schedule, press Change and pick the rooms again.', true);
  return ACT.startJob?.({ target: s.rooms.length ? 'rooms' : 'all', rooms: s.rooms, plan: s.plan || 'same', how: fit(s.how), by: 'saved' }, s.name);
}
/** Keeps what is picked on the map as a saved clean. Only its name is asked for. */
export function keepThis(list, how, plan = 'same') {
  const it = { id: newId(), name: '', rooms: list.length === rooms().length ? [] : list, ...(plan !== 'same' && { plan }), how: fit(how), mapFlag: flag() }, d = windowed(`<h2>Save as a routine</h2><form method="dialog" class="ask-name"><label class="field"><span>Name</span><input id="keep-name" maxlength="30" autocomplete="off" placeholder="${esc(where(it).slice(0, 30))}"></label><p class="soft">${esc([where(it), line(it)].filter(Boolean).join(', '))}</p><div class="two"><button class="btn" type="button" data-close>Cancel</button><button class="btn go">Save</button></div></form>`, 'Save as a routine');
  $('form', d).addEventListener('submit', () => { it.name = $('#keep-name', d).value.trim() || where(it).slice(0, 30); put(own => { own.saved = [...own.saved, it]; }, 'savedSave', { saved: it }, `Saved. You find it on Clean under Saved, and on Home.`); }); $('#keep-name', d).focus();
}
const acts = {
  add: () => fresh(), idea: (el, i) => fresh({ at: IDEAS[i][0], days: [...IDEAS[i][1]] }), sadd: () => fresh({ kind: 'saved', name: '' }),
  edit: (el, id) => { const p = find(id); if (p) open(structuredClone(p)); },
  sedit: (el, id) => { const s = saved().find(x => x.id === id); if (s) open({ ...structuredClone(s), kind: 'saved' }); },
  fclose: () => { form = null; draw(); },
  fday: (el, v) => { const d = parts(v)[1]; form.days = form.days.includes(d) ? form.days.filter(x => x !== d) : [...form.days, d].sort(); draw(); },
  fall: () => { form.days = form.days.length === 7 ? [] : [...ALL]; draw(); },
  froom: (el, v) => { const id = +v, here = form.rooms.filter(x => live.home?.room[x]); form.rooms = !v ? [] : here.includes(id) ? here.filter(x => x !== id) : [...here, id]; if (form.rooms.length === rooms().length) form.rooms = []; draw(); },
  fplan: (el, v) => { if (v === 'same') delete form.plan; else form.plan = v; draw(); },
  ...Object.fromEntries(['type', 'suction', 'water', 'route', 'times'].map(k => ['f' + k, (el, v) => { form.how = fit({ ...form.how, ...picked(k, v) }); draw(); }])),
  async fsave() {
    const { fresh: isNew, kind, ...it } = form, mine = form; if (isNew) it.id = newId();
    if (kind === 'saved') { delete it.at; delete it.days; delete it.zone; it.name = it.name.trim() || where(it).slice(0, 30); }
    else { const was = find(it.id), same = was && was.at === it.at && was.days.join() === it.days.join(); it.on = true; it.skip = same ? was.skip : []; it.ran = same ? was.ran : null; }
    form = null;
    const ok = kind === 'saved' ? await put(own => { own.saved = own.saved.some(s => s.id === it.id) ? own.saved.map(s => s.id === it.id ? it : s) : [...own.saved, it]; }, 'savedSave', { saved: it }, `Saved: ${it.name}`)
      : await change(it, `Saved. Next is ${dayName(runs(it), it.zone)} at ${time(it.at)}`);
    if (!ok && !form && tab === 'schedule') { form = mine; draw(); }       // not saved: what was filled in stays
  },
  day: (el, v) => { const [id, d] = parts(v), p = find(id); if (!p) return; if (p.days.length === 1 && p.days[0] === d) return toast('It needs one day. To stop it, switch it off.'); change({ ...p, days: p.days.includes(d) ? p.days.filter(x => x !== d) : [...p.days, d].sort() }); },
  turn: (el, id) => { const p = find(id); if (p) change({ ...p, on: !p.on }); },
  skip: (el, v) => {
    const [id, n] = parts(v), p = find(id); if (!p) return; const date = key(n, p.zone), off = p.skip.includes(date), day = dayName(n, p.zone);
    put(swap({ ...p, skip: off ? p.skip.filter(x => x !== date) : [...p.skip, date] }), 'planSkip', { id, date, skip: !off }, off ? `It will clean ${day} at ${time(p.at)}` : `Skipping ${day} at ${time(p.at)}, only this once`);
  },
  del: (el, id) => remove('plans', id, 'planDelete', p => `Deleted ${time(p.at)}, ${where(p)}`, p => ['planSave', { plan: p }]),
  sdel: (el, id) => remove('saved', id, 'savedDelete', s => `Deleted ${s.name}`, s => ['savedSave', { saved: s }]),
  undo: () => { const g = gone; gone = null; if (g) g.back(); },
  begin: (el, id) => begin(id),
  oturn: (el, id) => put(own => { own.other = own.other.map(o => o.id === id ? { ...o, on: !o.on } : o); }, 'otherToggle', { id }),
  odel: async (el, id) => { const o = others().find(x => x.id === id); if (o && await ask('Delete this clean?', `${time(o.at)}, ${o.once ? 'once' : days(o)}. It was made in another app, so it can't be brought back here.`, 'Delete', true)) put(own => { own.other = own.other.filter(x => x.id !== id); }, 'otherDelete', { id }, 'Deleted'); }
};
TAB.schedule = { draw: el => { asked = null; minute = wall().min; draw(el); hear(); }, acts, live: hear, leave: () => { form = null; gone = null; watch.disconnect(); }, nextText };
