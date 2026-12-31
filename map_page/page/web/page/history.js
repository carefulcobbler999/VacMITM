/* History: past cleans beside the map of the chosen one. The steps along the bottom show the way it had driven by then.
   Everything here is what the vacuum itself kept: the list, one map per clean, and (newer models) the steps with their times. */
import { $, $$, TAB, part, ACT, tab, and, big, clock, esc, ic, long, m2, when, bare } from './kit.js';
import { live, call, name, openMap } from './live.js';
import { homeOf, wayOf, linesOf, covered } from './home.js';
import { Floor } from './floor.js';
import { TYPE, can, fit, sayHow } from './how.js';
import { waterOf } from '../../shared/levels.ts';
import { ROOM_TYPES, describeError } from '../../shared/codes.ts';
import { CLEAN_TYPE_PET_PATROL, finishReasonLabel, isCruise, shownAreaMm2 } from '../../shared/history.ts';

/* ---- Words ---- */
const BY = { 1: 'Button', 2: 'App', 3: 'Schedule', 4: 'Mi Home', 5: 'Quick start', 13: 'Voice', 19: 'Hatch', 101: 'Routine', 121: 'Matter', 801: 'Alexa', 802: 'Google', 803: 'IFTTT' };
const STUCK = new Set([7, 8, 59, 141, 143]);
const WENT = { 2: 'The front bumper got stuck', 3: 'A wheel was off the ground', 4: 'It thought it was at a drop', 5: 'The main brush jammed', 6: 'The side brush jammed', 1: 'It couldn’t see the room', 9: 'The dustbin was missing', 10: 'The filter was damp or clogged', 12: 'The battery ran low',
  13: 'It didn’t charge', 22: 'It couldn’t find its dock', 24: 'It stood in a no-go zone', 27: 'The mop jammed or came off', 28: 'Got stuck on a carpet', 34: 'The dock couldn’t suck the dust out', 38: 'The clean water tank was empty or out of place', 39: 'The dirty water tank was full or open', 46: 'The dust bag was missing or loose', 52: 'The dock’s washing tray was dirty or blocked' };
const LIKE = { 17: 6, 154: 6, 21: 2, 61: 1, 98: 1, 32: 9, 19: 13, 23: 22, 54: 27, 56: 27, 29: 28, 44: 39, 53: 52, 55: 52, 99: 52 };   // other numbers for the same problem
/* What went wrong back then, in words */
function went(code) {
  if (STUCK.has(code)) return 'Got stuck'; const t = WENT[LIKE[code] ?? code]; if (t) return t; const o = describeError(code);
  return /^Internal error/.test(o) ? `A fault inside (code ${code})` : /^Dock error/.test(o) ? `The dock had a fault (code ${code})` : /^Error code/.test(o) ? `A problem (code ${code})` : o;
}
const REASON = { 'Finished': ['Finished', 'good'], 'Stopped by you': ['Stopped by you', 'warn'], 'Stopped early': ['Stopped early', 'warn'], "Couldn't go on": ['Couldn’t go on', 'bad'],
  'Lost its way': ['Lost its way', 'bad'], "Couldn't get there": ['Couldn’t get there', 'bad'], "Couldn't wash its mop": ['Couldn’t wash its mop', 'bad'], "Didn't get back to its dock": ['Didn’t get back to its dock', 'bad'] };
const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times';

/* ---- What is known about each clean: kept while the page is open ---- */
const kept = new Map();                                                        // map: undefined (not asked), 'none', 'lost' or { home, way, points }; steps: undefined, null (this vacuum keeps none) or a list
const about = r => { const k = live.duid + ' ' + r.beginEpoch; let d = kept.get(k); if (!d) kept.set(k, d = {}); return d; };
const records = () => [...live.snap?.cleanHistory || []].sort((a, b) => b.beginEpoch - a.beginEpoch);
const startOf = d => d.steps?.find(s => s.kind === 'start');
const scope = r => startOf(about(r))?.scope || r.cleanType;                    // 1 everything, 2 an area, 3 rooms
const roomIds = d => [...new Set((d.steps || []).filter(s => s.kind === 'room').map(s => s.segmentId))];
const floors = () => (live.snap?.floorMaps.length || 0) > 1;

/* Is this room of a past clean still the same place on today's map? Its number alone doesn't say so: numbers repeat on every floor. */
function same(d, id) {
  const a = d.map?.home?.room[id], b = live.home?.room[id]; if (!a || !b) return false;
  const mid = (h, r) => h.toMm((r.box[0] + r.box[2]) / 2, (r.box[1] + r.box[3]) / 2), [ax, ay] = mid(d.map.home, a), [bx, by] = mid(live.home, b), n = a.m2 / b.m2;
  return Math.hypot(ax - bx, ay - by) < 1200 && n > .55 && n < 1.8;
}
/* Does the map of a past clean belong to today's map? true, false, or null while that can't be told. */
function fits(d) { const h = d.map?.home; if (!h || !live.home || !h.rooms.length) return null; const n = h.rooms.filter(r => same(d, r.id)).length; return n > 0 && n >= h.rooms.length / 3; }
/* A room's name, or '' when it isn't sure which room it was */
function roomName(d, id) {
  const own = d.map?.home?.given[id], tag = d.steps?.find(s => s.kind === 'room' && s.segmentId === id)?.roomTypeTag; if (own) return own;
  if (d.map?.home ? same(d, id) : !floors()) { const now = live.home?.room[id]?.name; if (now) return now; }
  return ROOM_TYPES.find(t => t.tag === tag)?.label || '';
}
function title(r) {
  const d = about(r); if (isCruise(r)) return r.cleanType === CLEAN_TYPE_PET_PATROL ? 'Pet search' : 'Drive without cleaning';
  const what = scope(r); if (what === 1) return 'Whole home'; if (what === 2) return 'An area';
  const ids = roomIds(d), names = ids.map(id => roomName(d, id)).filter(Boolean); if (!ids.length) return what === 3 ? 'Some rooms' : what === 4 ? 'Making the map' : 'Clean';
  if (!names.length) return ids.length === 1 ? 'One room' : ids.length + ' rooms';
  const shown = names.slice(0, ids.length > 4 ? 3 : 4), more = ids.length - shown.length; return and(more ? [...shown, more === 1 ? 'one more room' : more + ' more rooms'] : shown);
}
/* How it ended: [words, color] */
function ended(r) {
  const [text, tone] = REASON[finishReasonLabel(r)] || ['Stopped early', 'warn']; if (tone === 'good' || !r.errorCode) return [text, tone];
  const d = about(r), at = d.steps?.findLastIndex(s => s.kind === 'error') ?? -1, room = at < 0 ? null : d.steps.slice(0, at).findLast(s => s.kind === 'room'), where = room && STUCK.has(r.errorCode) ? roomName(d, room.segmentId) : '';
  return [went(r.errorCode) + (where ? ` in ${where}` : ''), 'bad'];
}
/* A clean our own schedule started reaches the vacuum like one from an app, so ask our own list first. */
const by = r => live.own?.last?.by === 'plan' && live.own.last.at === r.beginEpoch * 1000 || live.own?.plans?.some(p => p.ran?.ok && Math.abs(p.ran.at / 1000 - r.beginEpoch) < 180) || live.own?.planned?.some(t => Math.abs(t / 1000 - r.beginEpoch) < 180) ? 'Schedule' : BY[r.startType] || '';
const area = r => { const n = shownAreaMm2(r) / 1e6; return n > 0 ? m2(n) : ''; };
const span = r => r.durationSeconds > 0 ? long(r.durationSeconds / 60) : '';
const at = s => { const d = new Date(s * 1000); return clock(d.getHours(), d.getMinutes()); };

/* The settings it began with, as a "how" (see how.js) */
const FAN = { 1: 'quiet', 2: 'standard', 3: 'strong', 4: 'max', 8: 'max+' }, WET = n => waterOf(200 + n) || 'medium', WAY = { 0: 'standard', 1: 'deep', 3: 'deep+', 4: 'fast' };   // the records count from 0, the vacuum's own numbers for water from 200
const howOf = s => ({ type: s.water === 0 ? 'vac' : s.suction === 5 ? 'mop' : 'both', first: false, suction: FAN[s.suction] || 'standard', water: WET(s.water), route: WAY[s.route] || 'standard', times: Math.min(3, Math.max(1, s.repeat)) });
function howWords(s) {
  if (s.suction === 6 || s.water === 4) return 'Room by room'; const h = howOf(s);
  return h.type === 'mop' || FAN[s.suction] ? sayHow(h).replace(', standard settings', '') : TYPE[h.type];
}
/* The job that cleans the same once more, or null when that can't be said for sure */
function sameJob(r) {
  const d = about(r), what = scope(r), set = startOf(d)?.settings, how = fit(set ? howOf(set) : { type: can().mop ? 'both' : 'vac' }), match = fits(d);
  if (isCruise(r) || !live.home || match === false || match === null && floors()) return null;
  if (what === 1) return { target: 'all', rooms: [], plan: 'same', how }; if (what === 2 || what === 4) return null;
  const rooms = roomIds(d).filter(id => live.home.room[id] && (match === null || same(d, id))); return rooms.length ? { target: 'rooms', rooms, plan: 'same', how } : null;
}

/* ---- The steps, and where on the way each one was ---- */
const MORE = { 1: 'Extra area', 2: 'Extra area', 3: 'Mopped again', 4: 'Went over a dirty spot again', 6: 'Did what was blocked before' }, WASH = { 12: 'Emptied its dirty water', 14: 'Took fresh water' };
function stepsOf(r) {
  const d = about(r), end = ended(r), list = d.steps || [];
  return list.map((s, i) => {
    const o = { t: s.time, stop: d.stops?.[i] ?? null };
    if (s.kind === 'start') return { ...o, text: 'Started' };
    if (s.kind === 'room') { // minutes only when nothing came in between that would make them wrong
      const next = list.slice(i + 1).find(x => x.kind !== 'mopLifted' && x.kind !== 'extraClean'), min = next && (next.kind === 'room' || next.kind === 'finished') ? Math.round((next.time - s.time) / 60) : 0;
      return { ...o, text: roomName(d, s.segmentId) || 'A room', room: s.segmentId, min: min > 0 ? min : 0 };
    }
    if (s.kind === 'washMop') return { ...o, text: WASH[s.mode] || 'Washed the mop', small: true };
    if (s.kind === 'autoEmptying') return { ...o, text: 'Emptied the dust', small: true };
    if (s.kind === 'mopLifted') return { ...o, text: 'Lifted the mop for a carpet', small: true };
    if (s.kind === 'pause') return { ...o, text: 'Paused', small: true };
    if (s.kind === 'resume') return { ...o, text: 'Went on', small: true };
    if (s.kind === 'extraClean') return { ...o, text: MORE[s.reason] || 'Cleaned a bit more', small: true };
    if (s.kind === 'error') return { ...o, text: s.code ? went(s.code) : 'Had a problem', kind: 'bad' };
    return { ...o, text: end[1] === 'good' ? 'Finished' : end[1] === 'warn' ? end[0] : 'Ended', kind: end[1] === 'warn' ? 'warn' : '' };
  });
}
/* The points of the way carry no times. So the rooms of the steps are laid over the way in their order, in the split that puts the most driving into the right rooms.
   Only a clear match counts. Gives for each step how much of the way had been driven when the next one began, or null when that isn't known. */
function place(steps, way, home) {
  const n = way.length, stops = steps.map((s, i) => s.kind === 'start' ? 1 : s.kind === 'finished' || s.kind === 'error' && steps.slice(i + 1).every(x => x.kind === 'finished') ? n : null);
  const under = way.map(({ p: [x, y] }) => x < 0 || y < 0 || x >= home.w || y >= home.h ? 0 : home.roomCell((y | 0) * home.w + (x | 0))), far = way.map((w, i) => !i || w.wash ? 0 : Math.hypot(w.p[0] - way[i - 1].p[0], w.p[1] - way[i - 1].p[1]));
  const runs = []; steps.forEach((s, i) => { if (s.kind !== 'room') return; const last = runs.at(-1); if (last?.room === s.segmentId) last.step = i; else runs.push({ room: s.segmentId, step: i, from: i }); });
  const K = runs.length; if (!K || n < 2) return stops;
  const best = Array(K).fill(-Infinity), cut = Array(K).fill(null); best[0] = 0;   // best[k]: the most driving in the right rooms when run k is going on at point i
  for (let i = 0; i < n; i++) for (let k = K - 1; k >= 0; k--) { if (k && best[k - 1] > best[k]) { best[k] = best[k - 1]; cut[k] = { i, before: cut[k - 1] }; } if (under[i] === runs[k].room) best[k] += far[i]; }
  for (let k = K - 1, c = cut[k]; k >= 0; k--, c = c?.before) { runs[k].a = c?.i ?? 0; runs[k].b = runs[k + 1]?.a ?? n; }
  for (const r of runs) {
    let first = -1, last = -1, inside = 0, all = 0, total = 0; for (let i = r.a; i < r.b; i++) if (under[i] === r.room && far[i]) { if (first < 0) first = i; last = i; }
    if (first < 0) return stops; for (let i = first; i <= last; i++) { all += far[i]; if (under[i] === r.room) inside += far[i]; } for (let i = 0; i < n; i++) if (under[i] === r.room) total += far[i];
    if (inside < 10 || inside < all * .6 || runs.filter(x => x.room === r.room).length === 1 && inside < total * .5) return stops; r.first = first; r.last = last;
  }
  runs.forEach(r => { stops[r.step] = r.last + 1; });
  const trips = []; way.forEach((w, i) => { if (!w.wash) return; const t = trips.at(-1); if (t && i - t[1] < 12) t[1] = i; else trips.push([i, i]); });      // its trips to wash the mop
  runs.forEach((r, k) => { // a wash belongs to the room it came after: only when both sides count the same
    const upTo = runs[k + 1], mine = trips.filter(t => t[0] >= r.first && t[0] < (upTo?.first ?? n)), washes = steps.map((s, i) => s.kind === 'washMop' && i > r.from && i < (upTo?.from ?? steps.length) ? i : -1).filter(i => i >= 0);
    if (mine.length === washes.length) washes.forEach((i, j) => { const [a, b] = mine[j]; let near = b; if (home.dock) for (let q = a, min = 1e9; q <= b; q++) { const x = Math.hypot(way[q].p[0] - home.dock[0], way[q].p[1] - home.dock[1]); if (x < min) { min = x; near = q; } } stops[i] = near + 1; if (!j && a < stops[r.step]) stops[r.step] = Math.max(r.first, a) + 1; });
  });
  let was = 0; for (let i = 0; i < stops.length; i++) if (stops[i] !== null) { if (stops[i] < was) stops[i] = null; else was = stops[i]; }   // never backwards
  return stops;
}

/* ---- Asking the vacuum. One request for a map at a time, one for steps at a time, the chosen clean first. ---- */
const asked = {};                                                              // per vacuum: { at, busy, error }
const mine = () => asked[live.duid] ||= { at: 0, busy: false, error: '' };
async function load() {
  const duid = live.duid, a = duid && mine(); if (!a || a.busy) return; a.busy = true; a.error = ''; const had = records().length; if (!had) show();
  try { await call('history'); a.at = Date.now(); if (!live.snap?.cleanHistory.length) await new Promise(r => setTimeout(r, 900)); }   // the list itself comes over the live connection a moment later
  catch (e) { a.error = /didn't answer/i.test(e.raw || '') ? `${name()} didn’t answer. Check that it’s switched on and connected.` : e.message; a.tried = Date.now(); }
  a.busy = false; if (duid === live.duid) show();
}
let mapBusy = false, stepBusy = false;
async function askMap() {
  const r = now(), d = r && about(r); if (!d || mapBusy || d.map !== undefined || tab !== 'history') return; mapBusy = true;
  try {
    const map = openMap(await call('fetchCleanRecordMap', { begin: r.beginEpoch })), home = homeOf(map);
    if (home) { home.given = Object.fromEntries(map.rooms.filter(x => x.name && !/^Room \d+$/.test(x.name)).map(x => [x.id, x.name])); const way = wayOf(map, home); d.map = { home, way, points: map.patrolPoints.map(p => ({ p: home.toUnits(p.x, p.y), on: true })) }; settle(d); } else d.map = 'none';
  } catch (e) { d.map = /refused|can't read/i.test(e.raw || '') ? 'none' : 'lost'; }
  mapBusy = false; show(); askMap();
}
async function askSteps() {
  if (stepBusy || tab !== 'history') return; const list = records(), duid = live.duid, got = list.map(r => about(r).steps), none = !got.some(Boolean) && got.filter(x => x === null).length > 1;   // two cleans without steps: this vacuum keeps none
  const open = r => about(r).steps === undefined && !isCruise(r), r = [now()].find(r => r && open(r)) || !none && list.find(r => open(r) && (r.cleanType !== 1 || r.errorCode)); if (!r) return; stepBusy = true; const d = about(r);
  try { d.steps = await call('fetchCleanTimeline', { begin: r.beginEpoch, end: r.endEpoch }) || null; if (d.steps && !d.steps.length) d.steps = null; settle(d); } catch { d.steps = null; d.missed = true; }
  stepBusy = false; if (duid === live.duid) show(); askSteps();
}
/* Both are there: work out where the steps are on the way */
function settle(d) { if (d.map?.home && d.steps) d.stops = place(d.steps, d.map.way, d.map.home); }

/* ---- The screen ---- */
let main = null, floor = null, chosen = null, byHand = false, step = null, playing = 0, drawn = '';   // step = null: the whole clean. playing is odd while it replays.
const now = () => { const list = records(); return byHand && list.find(r => r.beginEpoch === chosen) || list[0] || null; };
const bad = r => ended(r)[1] === 'bad';

/* Changes a part of the page only when it says something new, and keeps the focus and the scroll position. */
function put(el, html) {
  if (!el || el.now === html) return; const f = el.contains(document.activeElement) ? document.activeElement.dataset : null, y = el.scrollTop, x = el.scrollLeft; el.innerHTML = el.now = html; el.scrollTop = y; el.scrollLeft = x;
  if (f?.do) $(`[data-do="${f.do}"][data-v="${CSS.escape(f.v || '')}"]`, el)?.focus({ preventScroll: true });
}
function row(r, on) {
  const [end, tone] = ended(r), size = [area(r), span(r)].filter(Boolean).join(', ');
  return `<li><button data-do="pick" data-v="${r.beginEpoch}"${on ? ' aria-current="true"' : ''}><b>${esc(title(r))}</b><span class="num">${at(r.beginEpoch)}</span><span>${size}</span><span>${esc(by(r))}</span>${tone === 'good' ? '' : `<span class="wide ${tone}">${esc(end)}</span>`}</button></li>`;
}
function facts(r) {
  const set = startOf(about(r))?.settings;
  return [['Cleaned', area(r)], ['Took', span(r)], ['Started by', by(r)], ['How', set ? howWords(set) : ''], ['Dust', r.dustCollected ? 'Emptied' : ''], ['Mop', r.washCount > 0 ? `Washed ${times(r.washCount)}` : '']].filter(x => x[1]);
}
function list() {
  const all = records(), c = now(), sum = live.snap.cleanSummary, days = []; for (const r of all) { const day = big(when(r.beginEpoch * 1000).day); if (days.at(-1)?.day === day) days.at(-1).runs.push(r); else days.push({ day, runs: [r] }); }
  const total = sum?.totalCount ? `${sum.totalCount.toLocaleString('en')} ${sum.totalCount === 1 ? 'clean' : 'cleans'} so far${sum.totalAreaMm2 > 0 && sum.totalTimeSec > 0 ? `: ${Math.round(sum.totalAreaMm2 / 1e6).toLocaleString('en')} m² in ${sum.totalTimeSec < 7200 ? long(sum.totalTimeSec / 60) : Math.round(sum.totalTimeSec / 3600).toLocaleString('en') + ' hours'}` : ''}` : '';
  put($('.runs', main), `${total ? `<header><p>${total}</p></header>` : ''}${days.map(d => `<h3>${d.day}</h3><ul>${d.runs.map(r => row(r, r === c)).join('')}</ul>`).join('')}`);
}
function one() {
  const r = now(), d = about(r), [end, tone] = ended(r), t = title(r), w = when(r.beginEpoch * 1000), job = sameJob(r), until = r.endEpoch > r.beginEpoch ? ' to ' + at(r.endEpoch) : '';
  put($('#run-head', main), `<div><h3>${esc(t)}</h3><p><span>${big(w.day)}</span><span class="at">${w.time}${until}</span><span class="end ${tone}">${esc(end)}</span></p></div>${job ? '<button class="btn" data-do="same">Clean this again</button>' : ''}<dl class="told">${facts(r).map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`);
  const steps = stepsOf(r), row = $('#run-steps', main); row.hidden = !steps.length;
  put(row, steps.map((s, i) => { // a step that has nothing to show on the map is plain text
    const see = s.stop !== null ? 'Show the way until here' : s.room && d.map?.home?.room[s.room] ? 'Show this room on the map' : '', cls = `step ${s.small ? 'small' : s.kind || ''}`, text = `<b>${esc(s.text)}</b><span>${at(s.t)}${s.min ? `, ${long(s.min)}` : ''}</span>`;
    return `<li>${see && d.map?.home ? `<button class="${cls}" data-do="until" data-v="${i}" aria-label="${esc(s.text)}, ${at(s.t).replace(/\.$/, '')}. ${see}">${text}</button>` : `<div class="${cls}">${text}</div>`}</li>`;
  }).join(''));
  $$('button', row).forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === step));
  put($('#run-tools', main), `${d.map?.way?.length > 2 ? `<button data-do="play">${playing % 2 ? ic('pause') + 'Stop' : ic('play') + 'Watch it drive'}</button>` : ''}${job ? `<button class="again" data-do="same">${ic('turn')}Clean this again</button>` : ''}`);
  put($('#run-note', main), d.map === undefined ? '<p>Getting the map of this clean…</p>' : d.map === 'none' ? `<p>${esc(name())} kept no map of this clean</p>` : d.map === 'lost' ? '<p>The map of this clean didn’t come through</p><button class="btn" data-do="map">Try again</button>' : '');
  const c = $('canvas', main); c.hidden = !d.map?.home; $('#run-note', main).hidden = !!d.map?.home; if (!d.map?.home) return;
  c.setAttribute('aria-label', `Map of this clean: ${[t, area(r)].filter(Boolean).join(', ')}`);
  d.map.home.rooms.forEach(x => { x.name = roomName(d, x.id); });
  if (!floor) { floor = new Floor(c, d.map.home); floor.tool = 'look'; floor.act?.(); floor.size(); shape(); floor.best(); } else if (floor.home !== d.map.home) { floor.gliding = null; floor.zoom = 1; floor.pan = [0, 0]; floor.home = d.map.home; floor.size(); shape(); floor.best(); }
  if (playing % 2) return; marks(step); paint();
}
/* Room for the words that lie over the map on a phone */
const shape = () => { if (floor) floor.pad = getComputedStyle($('#run-head', main)).position === 'absolute' ? [14, 14, 14, 142] : [22, 26, 26, 26]; };

/* Draws the way up to point n. Without n: up to the chosen step, or all of it. */
function paint(n) {
  const r = now(), d = about(r), { way, home, points } = d.map, sel = step === null ? null : d.steps[step], stop = step === null ? null : d.stops?.[step] ?? null, end = Math.min(n ?? stop ?? way.length, way.length), s = floor.show, only = sel?.kind === 'room' && stop === null && n === undefined ? sel.segmentId : null;
  const trail = linesOf(only === null ? way : way.map(w => ({ ...w, wash: w.wash || home.roomCell((w.p[1] | 0) * home.w + (w.p[0] | 0)) !== only })), end); if (only !== null) trail.drive = new Path2D();   // a room whose place on the way isn't sure: just what was driven in it
  if (isCruise(r)) trail.drive.addPath(trail.clean); s.trail = isCruise(r) ? { clean: new Path2D(), drive: trail.drive } : trail; s.dots = points;
  const b = way[end - 1]?.p, a = way[Math.max(0, end - 4)]?.p, home0 = !b || home.dock && Math.hypot(b[0] - home.dock[0], b[1] - home.dock[1]) < 10, broke = end >= way.length && bad(r);
  s.robot = home0 && !broke || !b ? null : { p: b, a: Math.atan2(b[1] - a[1], b[0] - a[0]) }; s.robotMode = broke ? 'stuck' : 'paused';
  s.now = only; if (only !== null) s.robot = null;
  if (!d.steps && !d.did) { const c = covered(way, home); d.did = home.rooms.filter(x => c[x.id] > .3).map(x => x.id); }                  // no steps to go by: the rooms it really covered
  s.ended = new Set(isCruise(r) || only !== null ? [] : !d.steps ? d.did : d.steps.filter((x, i) => x.kind === 'room' && (end >= way.length || (d.stops?.[i] ?? 1e9) <= end)).map(x => x.segmentId));
  s.dim = new Set([...s.ended, only]);                                          // the other rooms step back
  floor.draw();
}
/* Greys out the steps that come after step k. null: none. */
const marks = k => { const stops = about(now()).stops, live = k === null || stops?.[k] == null; $$('.step', $('#run-steps', main)).forEach((b, i) => b.classList.toggle('later', !live && i > k)); };
const halt = () => { if (playing % 2) playing++; };
/* Drives the whole way again at an even speed. No clock runs along: the vacuum doesn't say when it was where. */
function replay() {
  const r = now(), d = about(r), way = d.map.way, id = ++playing, from = performance.now(), far = [0]; for (let i = 1; i < way.length; i++) far.push(far[i - 1] + Math.min(20, Math.hypot(way[i].p[0] - way[i - 1].p[0], way[i].p[1] - way[i - 1].p[1])));
  const all = far.at(-1), time = Math.min(14000, 2600 + all * 1.6), placed = d.stops?.some((s, i) => s !== null && d.steps[i].kind === 'room'); let i = 1; step = null; one();
  const tick = t => {
    if (id !== playing) return; if (tab !== 'history' || !floor || now() !== r && now()?.beginEpoch !== r.beginEpoch) return halt(); const p = Math.min(1, Math.max(0, t - from) / time); while (i < way.length - 1 && far[i] < all * p) i++;
    if (p >= 1) { playing++; one(); return; } paint(i + 1);
    if (placed) { let k = d.stops.findIndex(s => s !== null && s > i + 1); if (k < 0) k = d.stops.length - 1; marks(k); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* No cleans to show: say why, in the middle of the page */
function empty(a) {
  const wait = `<p class="soft">Asking ${esc(name())} for its past cleans…</p>`;
  if (bare.on) return `<h2>No cleans yet</h2><p>After the first clean you see it here: the way your vacuum drove, how long it took and what happened on the way.</p>`;
  if (!live.snap || a.busy || !a.at && !a.error) return wait;
  if (a.error) return `<h2>History didn’t come through</h2><p>${esc(a.error)}</p><button class="btn" data-do="load">Try again</button>`;
  return `<h2>No cleans yet</h2><p>After ${esc(name())}’s first clean you see it here: the way it drove, how long it took and what happened on the way.</p><a class="btn" href="#map">Open the map</a>`;
}
function show() {
  if (!main || tab !== 'history') return; const full = records().length > 0, want = live.duid + full;
  if (drawn !== want) { // another vacuum, or the first clean came in
    drawn = want; halt(); step = null; floor?.gone(); floor = null; main.innerHTML = full ? `<div class="hist"><section class="runs" aria-label="Past cleans"></section>
      <section class="one" aria-label="The chosen clean"><header id="run-head"></header><div class="map"><canvas role="img"></canvas><div class="nomap" id="run-note" role="status"></div><div class="tools" id="run-tools"></div></div></section><ol class="steps" id="run-steps" aria-label="What happened"></ol></div>` : '<div class="nohist" role="status"></div>';
  }
  if (!full) return put($('.nohist', main), empty(live.duid ? mine() : { busy: true }));
  const r = now(); if (r.beginEpoch !== chosen) { chosen = r.beginEpoch; step = null; halt(); }
  list(); one(); askMap(); askSteps();
}
/* Asks for the list again when it can have changed: never asked, a while ago, or a clean has ended since. */
let wasBusy = false;
function fresh() {
  if (!live.duid || !live.snap) return; const a = mine(), busy = !!live.snap.status.inCleaning, over = wasBusy && !busy; wasBusy = busy;
  if (over || !a.busy && (a.error ? Date.now() - a.tried > 6e4 : !a.at || Date.now() - a.at > 6e5)) load();
}
const pick = v => { halt(); byHand = true; chosen = +v; step = null; const d = about(now()); if (d.map === 'lost') d.map = undefined; if (d.missed) { d.missed = false; d.steps = undefined; } $('#run-steps', main).scrollLeft = 0; main.scrollTop = 0; show(); };
const redraw = () => { if (tab === 'history' && floor) { shape(); floor.draw(); } };
new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw); addEventListener('resize', redraw); document.fonts?.ready.then(redraw);

/** The past cleans as a list of links, for the Schedule on a PC. askPast asks the vacuum for them. */
export const past = () => bare.on || !live.snap ? '' : ((all = records()) => !all.length ? '' : `<ul class="plain">${all.slice(0, 12).map(r => { const [end, tone] = ended(r), w = when(r.beginEpoch * 1000); return `<li><a href="#history/${r.beginEpoch}">${ic(tone === 'good' ? 'check' : 'warn', tone === 'good' ? '' : 'warn')}<span><b>${big(w.day)}, ${w.time}</b><small>${esc([title(r), [area(r), span(r)].filter(Boolean).join(' in ')].filter(Boolean).join(', '))}${tone === 'good' ? '' : `<br><span class="warn">${esc(end)}</span>`}</small></span>${ic('right')}</a></li>`; }).join('')}</ul>${all.length > 12 ? '<a class="txt" href="#history">Show all</a>' : ''}`)();
export const askPast = () => fresh();

TAB.history = {
  draw(el) { main = el; drawn = ''; if (+part) { byHand = true; chosen = +part; } else if (!byHand) chosen = null; show(); const a = live.duid && mine(); if (a) a.error = ''; fresh(); },
  live(what) { if (what === 'own') return void (records().length && show()); show(); fresh(); },
  leave() { halt(); step = null; floor?.gone(); floor = null; main = null; },
  acts: {
    pick: (el, v) => pick(v), load: () => load(), map: () => pick(chosen),
    until(el, v) { halt(); byHand = true; step = step === +v ? null : +v; one(); },
    play() { byHand = true; if (playing % 2) { halt(); step = null; one(); } else replay(); },
    same() { const r = now(), job = r && sameJob(r); if (job) ACT.startJob?.(job, title(r)); }
  }
};
