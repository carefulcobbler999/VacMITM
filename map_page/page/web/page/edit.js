/* The tools of the Map screen: changing the map, keeping several saved maps, driving by hand, and what the vacuum steered around.
   Pin n Go sends the vacuum to a spot, and six steps go through a new map.
   map.js asks for them by name: tool, openTool, closeTool, toolView (what to show around the map), toolShow (what to show on it), toolTap, toolGrab, openFloors, dots, openDot. */
import { load as loadPin } from './pin.js';
import './edit.css';
import { ACTIVE_STATES, MAX_ROOM_NAME_LENGTH, ROOM_TYPES, State as S, SWITCH_MAP_MODE_SMART, mapNameBlocker, mapSavingEnabled, multiLevelEnabled, newFeatureBit, roomNameProblem } from '../../shared/codes.ts';
import { AREA, AREA_ZONE, DRAWN, IGNORED, MOST_AREAS, NEAR_DOCK, NEAR_VACUUM, areaStop, areasOf, areasSaved, markOf, sameAreas, touches } from '../../shared/areas.ts';
import { FloorMaterial, MAX_RESTRICTION_VERTICES, NEW_RECT_CARPET_FLAGS, NEW_ROUND_CARPET_FLAGS, distanceToSegmentMm, isRoundCarpet, rectZone, resizeZoneFromCorner, restrictionVertexCount, rotateZone, thresholdCenterLine, thresholdStrip, translateWall, translateZone, wallFitsMap, wallWithEnd, zoneContains, zoneFitsMap } from '../../shared/map.ts';
import { advertisedUnsupportedMapEdits, editBlockedReason, restrictionSaveBlocker, saveMapIndex } from '../../shared/mapEdit.ts';
import { FURNITURE_CATALOG, editablePlacements, furnitureBlockedReason, furnitureKind, furnitureMapBlocker, furnitureSymbol, furnitureSymbolOps, newFurniture, validFurniturePlacement } from '../../shared/furniture.ts';
import { confidencePercent, obstacleType } from '../../shared/obstacles.ts';
import { restrictionsMatch, sameZones } from '../../shared/verification.ts';
import { $, ACT, and, ask, askFor, bare, big, clock, esc, ic, keep, m2, opts, sw, tab, toast, windowed } from './kit.js';
import { roomIcon } from './icons.js';
import { call, live, name, on } from './live.js';
import { marks } from './marks.js';
import { marksOf } from '../../shared/marks.ts';
import { thingsOf } from './home.js';
import { askPhotos, onPhotos, photoOf, photosAre, photosSoon, setPhotos } from './photos.js';
import { now } from './state.js';
import { FEET, SPACES, STEP, STEP_SAYS, boxOf, boxed, feet, gapsOf, holds, isBox, long, mmOf, recall, remember, rugs, tight } from './zones.js';

export const tool = { name: '', driving: false };   // '' | 'edit' | 'drive' | 'pin'; driving = this page steers the vacuum right now
export const onTool = [];                           // called after anything changed, so the map and the panel are drawn again
let told = false;
/* A moment later, not at once: a tool can be left while the screen itself is being changed. */
const tell = () => { if (told) return; told = true; queueMicrotask(() => { told = false; onTool.forEach(f => f()); }); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms)), one = kind => kind === 'wall' ? 'wall' : AREA[kind] ? 'area' : 'no-go zone';

/* This page can change and drive the vacuums whose map it can write back. */
export const canEdit = () => live.map?.format === 'LEGACY';
export const canDrive = () => live.map?.format !== 'B01';

/* Puts html into a panel, only when it's different, and keeps the keyboard where it was. Returns true when it was drawn. */
const drawn = new WeakMap();
function put(el, html) {
  const was = drawn.get(el); if (was && was.html === html && was.node === el.firstElementChild) return false;
  const f = el.contains(document.activeElement) ? document.activeElement : null, spot = f && [f.selectionStart, f.selectionEnd];
  el.innerHTML = html; drawn.set(el, { html, node: el.firstElementChild });
  if (f) {
    const g = f.id ? $('#' + f.id, el) : f.dataset.do ? $(`[data-do="${f.dataset.do}"][data-v="${CSS.escape(f.dataset.v || '')}"]:not(:disabled)`, el) || $(`[data-do="${f.dataset.do}"]:not(:disabled)`, el) : null;
    (g || $('h2', el))?.focus({ preventScroll: true }); if (g && f.id && spot[0] != null) try { g.setSelectionRange(...spot); } catch { /* not a text field */ }
  }
  return true;
}
const b = (act, text, look = '', v = '', off = false) => `<button class="btn ${look}" data-do="${act}" data-v="${esc(v)}"${off ? ' disabled' : ''}>${text}</button>`;
const line = (text, look = '') => text ? `<p class="say ${look}"${look ? ' role="status"' : ''}>${esc(text)}</p>` : '';
const title = (text, side = '') => `<h2 tabindex="-1">${esc(text)}${side ? `<span class="soft num">${esc(side)}</span>` : ''}</h2>`;

/* ================ Opening and leaving ================ */
/* The map has one screen for changing it, with a tool for each thing: E.mode says which one is open. '' = the list of tools.
   Every tool has a cross that drops what was changed and a check mark that saves it. direct: it was opened from the map itself, so both lead back there. */
const MODES = {
  split: ['Divide', 'cut', 'Tap the room you want to divide'], join: ['Combine', 'join', 'Tap two rooms that touch'], name: ['Name the Room', 'name', 'Tap the room you want to name'], order: ['Sequence', 'order', 'Tap the rooms in the order you want'],
  nogo: ['No-Go Zones', 'nogo', ''], sill: ['Threshold', 'sill', 'Put a strip in each doorway with a step. Not near stairs.'], floor: ['Floor Type', 'floor', 'Tap a room to set its floor'], rug: ['Carpet', 'rug', 'Mark where a carpet lies'], furn: ['Furniture', 'sofa', 'Put your furniture on the map'],
  gone: ['Remove', 'erase', 'Hide spots that are not part of your home'], low: ['Under Furniture', 'low', '']
};
/* What each tool changes on the map */
const KINDS = { nogo: ['nogo', 'wall'], sill: ['sill'], rug: ['carpet', 'rug'], furn: ['furn'], gone: ['gone'], low: ['low'] };
/* Remove and Under Furniture are only there for a vacuum that knows them. */
const knows = mode => !AREA[mode] || newFeatureBit(live.snap?.newFeatureSet, AREA[mode].bit);
export const inZones = () => tool.name === 'edit' && E.mode === 'nogo';
export const openZones = () => openTool('edit', 'nogo');
export function openTool(which, mode = '') {
  if (tool.name && tool.name !== which) return void closeTool().then(ok => { if (ok) openTool(which, mode); });
  if (tool.name !== which) {
    tool.name = which;
    if (which === 'edit') { E = blank(); E.direct = !!mode; take(); call('refreshMap').catch(() => {}); if (!live.snap?.floorMapsLoaded) askMaps(); }   // start from the newest map
    else if (which === 'pin') Object.assign(P, { at: null, say: null, busy: false }); else { D.say = null; D.left = false; }
  }
  if (which === 'edit' && mode) setMode(mode); tell();
}
function setMode(mode) {
  const holds_ = (mode === 'nogo' || mode === 'low') && !!E.held; take(); Object.assign(E, { mode, list: false, held: holds_ ? E.held : null, fresh: null, side: null, cut: null, parts: null, notes: {}, other: null, typed: null, kind: null, floor: null, order: null, say: null });
  if (mode === 'nogo') askPhotos(); if (mode === 'order') E.order = [...orderNow()]; if (mode === 'split' && E.room !== null) split(); if (mode === 'furn') furniture(); if (['nogo', 'sill', 'rug', 'gone', 'low'].includes(mode)) E.room = null; view?.whole();
}
/* Drops what isn't saved, or gives control back. */
export function leaveTool() {
  if (!tool.name) return;
  if (tool.driving || D.busy) giveBack(`${name()} stays where it is`);
  tool.name = ''; E = blank(); D.say = P.say = P.at = null; tell();
}
const drops = () => !E.dirty ? true : ask('Leave without saving?', 'What you changed goes back to how it was.', "Don't save", true);
/** One step back: from a tool to the list of tools, from there to the map. Asks first when changes would be lost. */
export async function closeTool() {
  if (tool.name === 'edit') { if (E.busy) return false; if (E.list) { E.list = false; tell(); return false; } if (!await drops()) return false; if (E.steps > 1) { E.dirty = false; toStep(E.steps - 1); return false; } if (E.mode && !E.direct && !E.steps) { E.dirty = false; setMode(''); tell(); return false; } }
  leaveTool(); return true;
}
/* Another screen, or the other tool, while changes aren't saved yet: ask before going there. */
document.addEventListener('click', e => {
  const el = E.dirty && e.target.closest?.('#side a[href^="#"]'); if (!el || el.getAttribute('aria-current')) return;
  e.preventDefault(); e.stopPropagation(); const to = el.getAttribute('href'); Promise.resolve(drops()).then(ok => { if (ok) { leaveTool(); location.hash = to; } });
}, true);
addEventListener('beforeunload', e => { if (E.dirty) e.preventDefault(); });
/** For the menu of the page around this one: is something not saved, and may it go? */
export const unsaved = () => E.dirty, mayGo = async () => { const ok = await drops(); if (ok) leaveTool(); return ok; };
/* Escape goes back one step: what's chosen, then the tool. */
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !tool.name || $('dialog[open]')) return; e.stopPropagation(); if (E.busy) return;
  if (E.held) { E.held = null; E.fresh = null; tell(); } else closeTool();
}, true);

/* ================ Changing the map ================ */
/* things: what's on the map as it's being changed, { kind, p: corners on the map, mm: the same in millimeters, from: the original }. What nobody touched keeps mm === from, so it's written back exactly as it came.
   fresh: the thing that was just added and not touched yet. A finger on empty floor then draws it there. side: the edge picked to move. space: how much to leave around things, in millimeters.
   map, home: the map this started from. ignored: areas under furniture the vacuum found and shall leave alone. held: the thing chosen. room: the room chosen. cut: the line to split along. furn: what the vacuum knows about furniture.
   steps: which of the steps after a new map is open, 0 = none. on: go to the next step once this is saved. */
const blank = () => ({ mode: '', steps: 0, on: false, direct: false, list: false, fresh: null, side: null, space: SPACES[1][0], things: [], ignored: [], map: null, home: null, flag: null, dirty: false, sent: false, stale: false, held: null, room: null, cut: null, parts: null, notes: {}, other: null, typed: null, kind: null, floor: null, order: null, furn: null, busy: '', say: null });
let E = blank(), view = null;                       // view = the drawn map (class Floor)
const corners = [0, 1, 2, 3], place = t => { t.p = t.kind === 'wall' ? [[t.mm.x0, t.mm.y0], [t.mm.x1, t.mm.y1]].map(q => live.home.toUnits(...q)) : corners.map(i => live.home.toUnits(t.mm['x' + i], t.mm['y' + i])); return t; };
const room = () => live.home?.room[E.room] || null, says = (text, bad = false) => { E.say = text ? { text, bad } : null; };

/* Starts again from the map the vacuum has now. */
function take() {
  const { map, home } = live; if (!map || !home) { Object.assign(E, { things: [], map: null, home: null, held: null, fresh: null, dirty: false }); return; }
  const old = E.held; E.ignored = areasOf(map, 'low').filter(z => markOf(z) === IGNORED); E.things = [...thingsOf(map, home, true).map(t => ({ ...t, round: t.kind === 'carpet' && isRoundCarpet(t.from), mm: t.from })), ...(E.furn?.map ? pieces(E.furn.map) : [])];
  E.held = old && E.things.find(t => t.kind === old.kind && t.p.every((q, i) => Math.hypot(q[0] - old.p[i][0], q[1] - old.p[i][1]) < 1.5)) || null;
  Object.assign(E, { map, home, flag: live.snap?.currentFloorFlag, fresh: null, dirty: false, sent: false, stale: false }); if (E.room !== null && !home.room[E.room]) E.room = null;
}
const sameMap = (a, m) => restrictionsMatch(m, a.noGoZones, a.noMopZones, a.virtualWalls) && sameZones(a.carpetAreas, m.carpetAreas) && sameZones(a.thresholds, m.thresholds) && ['gone', 'low'].every(k => sameAreas(areasOf(a, k), areasOf(m, k))) && sameZones(marksOf(a).notRugs, marksOf(m).notRugs);
const all = kind => E.things.filter(t => t.kind === kind).map(t => t.mm), draft = () => ({ noGoZones: all('nogo'), walls: all('wall'), carpets: all('carpet'), thresholds: all('sill') }), areas = kind => [...all(kind), ...(kind === 'low' ? E.ignored : [])], notRugs = () => E.things.filter(t => t.kind === 'rug' && t.off).map(t => t.mm);
/* A new map came in while someone is editing. */
function arrived() {
  if (tool.name !== 'edit') return; const { map, home } = live, old = E.home;
  if (map && home) { if (E.cut && old && old !== home) for (const k of ['a', 'b']) E.cut[k] = home.toUnits(...old.toMm(...E.cut[k])); E.home = home; E.things.forEach(place); }
  if (E.busy) return;                               // our own change on its way: looked at when it's done
  if (!E.dirty) return take();
  const d = draft(); if (E.sent && map && restrictionsMatch(map, d.noGoZones, map.noMopZones, d.walls) && sameZones(map.carpetAreas, d.carpets) && sameZones(map.thresholds, d.thresholds) && ['gone', 'low'].every(k => areasSaved(k, areas(k), areasOf(map, k))) && sameZones(notRugs(), marksOf(map).notRugs)) { take(); says(''); toast('Map saved'); return; }
  if (!map || E.flag !== live.snap?.currentFloorFlag || !sameMap(E.map, map)) E.stale = true;
}
on('map', arrived);
let was = null;                                     // another vacuum was picked: its map isn't the one being changed
on('devices', () => { if (tool.name && was !== live.duid) { if (E.dirty) toast("Your map changes weren't saved", true); leaveTool(); } was = live.duid; });

/* Why nothing on the map can be changed right now, or ''. */
function closed() {
  const n = name(), v = now(), s = live.snap;
  if (!s || v.key === 'asking') return `Asking ${n}…`;
  if (['link', 'offline'].includes(v.key) || s.offlineMap) return `${n} isn't answering right now, so the map can't be changed.`;
  if (s.unsavedMap) return "This new map isn't saved yet. Save it first, then you can change it.";
  if (!v.rest || ACTIVE_STATES.has(s.status.state) || s.status.inCleaning > 0) return `You can change the map when ${n} is done and back on its dock.`;
  if (!live.map) return "There's no map to change yet.";
  return editBlockedReason(live.map, false) ? "This page can't change this vacuum's kind of map yet." : '';
}
/* Every change names the map it's for, and only with one saved map it's sure which that is. */
function whichMap() {
  const n = name(), s = live.snap, maps = s.floorMaps; if (!s.floorMapsLoaded) return E.asked === 'failed' ? `${n} didn't say which maps it keeps, so this stays as it is for now.` : `Asking ${n} which maps it keeps…`;
  if (!maps.length) return `${n} hasn't saved this map yet, so this can't be changed.`;
  if (maps.length > 1) return `${n} keeps ${maps.length} maps. This can only be changed here when it keeps one.`;
  return '';
}
/* Why zones, walls, thresholds and carpets have to stay as they are, or ''. Saving them replaces everything the vacuum keeps, so a map with anything we can't write back is left alone. */
function fixed() {
  const n = name(), no = whichMap(), maps = live.snap.floorMaps; if (no) return no;
  if (!restrictionSaveBlocker(live.map, saveMapIndex(maps))) return '';
  return `This map has ${live.map.noMopZones.length ? 'no-mop areas' : 'mop-only areas'}. Saving here could delete them, so this stays as it is. The Roborock app can change it.`;
}
const lacks = kind => advertisedUnsupportedMapEdits(live.snap.featureSet, live.snap.newFeatureSet, live.map.carpetAreas.length > 0, live.map.thresholds.length > 0).includes(kind);
/* Why the open tool can't be used, or '' */
function shut() {
  const n = name(); if (!E.mode || !KINDS[E.mode]) return '';
  if (E.mode === 'furn') return !E.furn ? `Asking ${n} about your furniture…` : E.furn.bad || (furnitureBlockedReason(E.furn.support) ? E.furn.support === 'UNKNOWN' ? `${n} didn't say if it can show furniture. Try again in a moment.` : `${n} can't show furniture on its map.` : furnitureMapBlocker(E.furn.map, saveMapIndex(live.snap.floorMaps)) ? "This page can't change the furniture on this map yet." : '');
  if (AREA[E.mode]) return whichMap() || (areaStop(E.mode, areasOf(live.map, E.mode), live.map) ? "This map has an area this page doesn't know, so nothing can be changed here." : '');
  return fixed() || (E.mode === 'sill' && lacks('THRESHOLD') ? `${n} doesn't know thresholds.` : E.mode === 'rug' && lacks('CARPET') ? `${n} doesn't take carpets you draw. It finds them by itself.` : '');
}
function askMaps() { const at = E; call('fetchFloorMaps').catch(() => {}).then(() => { if (at === E && !live.snap?.floorMapsLoaded) E.asked = 'failed'; tell(); }); }

/* What went wrong, in words */
function why(e, what) {
  const n = name(), raw = e.raw || '';
  if (/does not show it yet/.test(raw)) return `${n} said yes, but the map doesn't show it yet. Look again in a minute.`;
  if (/refused|failed/i.test(raw) && what === 'split') return `${n} couldn't split it there. Try a line in another place, from wall to wall.`;
  if (/refused|failed/i.test(raw) && what === 'join') return `${n} couldn't join them. They have to touch, with a way through between them.`;
  if (/busy/i.test(raw)) return `${n} is busy. Try again when it's back on its dock.`;
  if (/room table/.test(raw)) return `${n} didn't say which rooms it has, so nothing was changed. Try again.`;
  return e.message;
}
/* Sends one change. Nothing else can be pressed until the vacuum has answered. Then it's back to where the tool was opened. */
async function send(what, f, next = null) {
  if (E.busy) return; const at = E; E.busy = 'Saving…'; says(''); tell(); let end;
  try { end = { text: await f(), bad: false }; } catch (e) { end = { text: why(e, what), bad: true }; }
  if (at !== E) { if (end.text) toast(end.text, end.bad); return; }   // left in the meantime: say it anyway
  E.busy = ''; if (!E.dirty) take(); else arrived();
  if (end.bad) { E.on = false; if (what !== 'save' || E.dirty) says(end.text, true); } else if (end.text) { toast(end.text); if (E.steps) { const f = E.on; E.on = false; if (f) return toStep(E.steps + 1); const m = E.mode; E.room = null; setMode(m); } else if (next) next(); else if (E.direct) return leaveTool(); else setMode(''); }
  tell();
}
/* Asks for the map once more and waits until it's here. */
async function newest() { const old = live.map; await call('refreshMap'); for (let i = 0; i < 30 && live.map === old; i++) await sleep(50); }

/* ---- Things on the map ---- */
/* Can the vacuum keep one more? If not, it says so. */
function roomFor(kind) {
  if (AREA[kind]) { if (E.things.filter(t => t.kind === kind && !t.found).length < MOST_AREAS) return true; says(`${name()} can keep ${MOST_AREAS} of these. Remove one first.`, true); tell(); return false; }
  const n = E.things.filter(t => t.kind === 'nogo' || t.kind === 'nomop').length, w = E.things.filter(t => t.kind === 'wall').length; if (restrictionVertexCount(w + (kind === 'wall'), n + (kind === 'nogo')) <= MAX_RESTRICTION_VERTICES) return true;
  says(`${name()} can't keep more than this: up to 17 zones, or 34 walls, or a mix. Remove one first.`, true); tell(); return false;
}
const flags = t => t.kind === 'carpet' ? { flags: t.mm?.flags ?? (t.round ? NEW_ROUND_CARPET_FLAGS : NEW_RECT_CARPET_FLAGS) } : AREA[t.kind] ? { flags: DRAWN } : {};
/* A new thing from one place on the map to another. False when that's still too small. */
function draw(t, from, to) {
  const h = live.home, [x0, y0] = h.toMm(...from), [x1, y1] = h.toMm(...to), far = Math.hypot(x1 - x0, y1 - y0); let mm;
  if (t.kind === 'wall') { mm = { x0, y0, x1, y1 }; if (far < 200 || !wallFitsMap(mm)) return false; }
  else if (t.kind === 'sill') { if (far < 200) return false; mm = thresholdStrip([x0, y0], [x1, y1]); if (!zoneFitsMap(mm)) return false; }
  else { const w = t.round ? Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) : 0; return setBox(t, t.round ? { x0: Math.min(x0, x0 + Math.sign(x1 - x0) * w), x1: Math.max(x0, x0 + Math.sign(x1 - x0) * w), y0: Math.min(y0, y0 + Math.sign(y1 - y0) * w), y1: Math.max(y0, y0 + Math.sign(y1 - y0) * w) } : { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) }); }
  t.mm = mm; place(t); return true;
}
const middle = t => [0, 1].map(i => t.p.reduce((s, q) => s + q[i], 0) / t.p.length);
function changed() { E.dirty = true; says(''); tell(); }
/* A carpet it found by itself can't be removed, only be none, or be one after all. */
function removeHeld() { if (!E.held) return; if (E.held.kind === 'rug') { E.held.off = !E.held.off; return changed(); } if (E.held.kind === 'low' && E.held.found) E.ignored = [...E.ignored, { ...E.held.from, flags: IGNORED }]; E.things = E.things.filter(t => t !== E.held); E.held = E.fresh = null; changed(); }
/* Puts a new thing in the middle of what the map shows now. what: nogo, wall, sill, carpet, round, gone, low, or a kind of furniture. */
function add(what) {
  if (what === 'nogo' || what === 'wall' || AREA[what]) if (!roomFor(what)) return; E.list = false; const kind = what === 'round' ? 'carpet' : what, [t0, r, b, l] = view.pad, c = [l + (view.w - l - r) / 2, t0 + (view.h - t0 - b) / 2], near = view.home.onFloor(...view.in(c)) ? view.in(c) : view.home.rooms[0]?.at || view.in(c);
  if (typeof what === 'object') { const [x, y] = live.home.toMm(...near), key = Math.min(0, ...E.things.filter(t => t.kind === 'furn').map(t => t.key)) - 1; const p = newFurniture(key, what, Math.round(x), Math.round(y)); E.things.push(E.held = piece(p, null)); E.fresh = null; return changed(); }
  const wide = Math.min(20, Math.max(8, (view.w - l - r) * .17 / view.k)), h = kind === 'wall' || kind === 'sill' ? 0 : wide * (what === 'round' || what === 'carpet' ? 1 : .6), t = { kind, round: what === 'round', from: null }, turn = Math.abs(Math.sin(view.angle)) > .5;   // straight on the screen, also when the map is turned
  if (!draw(t, [near[0] - (turn ? h : wide), near[1] - (turn ? wide : h)], [near[0] + (turn ? h : wide), near[1] + (turn ? wide : h)])) return; E.things.push(t); Object.assign(E, { held: t, fresh: t, side: null }); changed();
}
/* Moves or reshapes a thing, always from how it was when the drag began, so nothing adds up. dx, dy in millimeters; corner = which one is pulled, or null. */
function reshape(t, old, corner, dx, dy) {
  let mm; dx = Math.round(dx); dy = Math.round(dy); const least = t.kind === 'furn' ? 100 : 200;
  if (t.kind === 'wall') { mm = corner === null ? translateWall(old, dx, dy) : wallWithEnd(old, corner, old['x' + corner] + dx, old['y' + corner] + dy); if (!wallFitsMap(mm) || Math.hypot(mm.x1 - mm.x0, mm.y1 - mm.y0) < 200) return; }
  else if (corner === null) mm = translateZone(old, dx, dy);
  else if (t.kind === 'sill') { // a strip only gets longer or shorter
    const [a, b] = thresholdCenterLine(old), end = Math.hypot(old['x' + corner] - a[0], old['y' + corner] - a[1]) < Math.hypot(old['x' + corner] - b[0], old['y' + corner] - b[1]) ? 0 : 1, [stay, go] = end ? [a, b] : [b, a], l = Math.hypot(go[0] - stay[0], go[1] - stay[1]) || 1, u = [(go[0] - stay[0]) / l, (go[1] - stay[1]) / l], n = Math.max(200, l + dx * u[0] + dy * u[1]), to = [stay[0] + u[0] * n, stay[1] + u[1] * n];
    mm = end ? thresholdStrip(stay, to) : thresholdStrip(to, stay);
  } else if (t.round) { const b = boxOf(old), o = (corner + 2) % 4, sx = Math.sign(old['x' + corner] - old['x' + o]) || 1, sy = Math.sign(old['y' + corner] - old['y' + o]) || 1, n = Math.max(200, b.x1 - b.x0 + (dx * sx + dy * sy) / 2); mm = { ...rectZone(old['x' + o], old['y' + o], old['x' + o] + sx * n, old['y' + o] + sy * n, 'CARPET'), ...flags(t) }; }
  else mm = resizeZoneFromCorner(old, corner, old['x' + corner] + dx, old['y' + corner] + dy, least);
  if (t.kind !== 'wall' && !zoneFitsMap(mm)) return; t.mm = mm; place(t);
}
/* Turns a thing around its middle. Close to straight it snaps, so an edge lines up with the walls. */
function turnTo(t, old, by) {
  const a = Math.atan2(old.y1 - old.y0, old.x1 - old.x0), q = Math.PI / 2, near = Math.round((a + by) / q) * q; if (Math.abs(a + by - near) < .09) by = near - a;
  const mm = rotateZone(old, by); for (const i of corners) { mm['x' + i] = Math.round(mm['x' + i]); mm['y' + i] = Math.round(mm['y' + i]); } if (!zoneFitsMap(mm)) return; t.mm = mm; place(t);
}
/* What must be put right before saving, or '' */
function wrong() {
  if (AREA[E.mode]) { // new ones too close to the dock or to the vacuum are refused
    const at = (p, mm) => E.things.find(t => t.kind === E.mode && t.mm !== t.from && touches(t.mm, p, mm)), dock = at(live.map.chargerMm, NEAR_DOCK), here = !dock && at(live.map.robotMm, NEAR_VACUUM); E.held = dock || here || E.held;
    return dock ? `This area is too close to the dock. Leave ${long(NEAR_DOCK)} between them.` : here ? `${name()} stands in this area. Move it first.` : '';
  }
  const d = live.map.chargerMm; if (!d) return '';
  const t = E.things.find(t => t.mm !== t.from && (t.kind === 'nogo' ? zoneContains(t.mm, d.x, d.y) : t.kind === 'wall' && distanceToSegmentMm(d.x, d.y, t.mm.x0, t.mm.y0, t.mm.x1, t.mm.y1) < 150));
  if (t) E.held = t; return t ? `This ${one(t.kind)} is on the dock, so ${name()} couldn't get home. Move it first.` : '';
}
/* A new or changed no-go zone or wall that the vacuum stands in or touches right now: it stops with an error there and can't drive home. */
function standsIn() {
  const p = now().away && live.map.robotMm, near = (...line) => distanceToSegmentMm(p.x, p.y, ...line) < 200;   // its own radius and a little
  return p ? E.things.find(({ kind, mm: z, from }) => z !== from && (kind === 'wall' ? near(z.x0, z.y0, z.x1, z.y1) : kind === 'nogo' && (zoneContains(z, p.x, p.y) || [0, 1, 2, 3].some(i => near(z['x' + i], z['y' + i], z['x' + (i + 1) % 4], z['y' + (i + 1) % 4]))))) : null;
}
async function save() {
  const no = wrong(); if (no) { says(no, true); return tell(); }
  const it = standsIn(); if (it) { E.held = it; tell(); if (!await ask(`${name()} is standing in this ${one(it.kind) === 'wall' ? "wall's way" : 'no-go zone'}`, "It may not be able to drive out by itself. It's safer to cancel, send it home, and save after that.", 'Save anyway')) return; }
  const what = MODES[E.mode][0];
  return send('save', async () => {
    await newest();                                 // another app may have changed the map a moment ago
    if (!live.map || E.flag !== live.snap.currentFloorFlag || !sameMap(E.map, live.map)) { E.stale = true; return ''; }
    E.sent = true; if (AREA[E.mode]) await call('areas', { kind: E.mode, areas: areas(E.mode) }); else {
      const none = notRugs(), drawn_ = E.mode !== 'rug' || !sameZones(all('carpet'), live.map.carpetAreas); if (drawn_) await call('saveMapEdits', draft());
      if (E.mode === 'rug' && !sameZones(none, marksOf(live.map).notRugs)) await call('marks', { kind: 'rugs', zones: none });
    }
    E.dirty = false; E.held = E.fresh = null; view?.whole(); return { nogo: 'Zones saved', sill: 'Thresholds saved', rug: 'Carpets saved', gone: 'Map saved', low: 'Areas saved' }[E.mode] || what + ' saved';
  });
}

/* ---- Furniture. The vacuum keeps it with the map; some of it, it found by itself. ---- */
const asZone = c => ({ ...Object.fromEntries(corners.flatMap(i => [['x' + i, c[i].x], ['y' + i, c[i].y]])), kind: 'NO_GO' }), fromZone = z => corners.map(i => ({ x: Math.round(z['x' + i]), y: Math.round(z['y' + i]) }));
const piece = (p, from) => place({ kind: 'furn', key: p.key, type: p.type, subtype: p.subtype, symbol: furnitureSymbol(p.type, p.subtype), mm: asZone(p.corners), from }), pieces = map => editablePlacements(map).map(p => { const t = piece(p, p); t.same = t.mm; return t; });
const placed = () => E.things.filter(t => t.kind === 'furn').map(t => t.from && t.mm === t.same ? t.from : { key: t.key, type: t.type, subtype: t.subtype, corners: fromZone(t.mm) });
async function furniture() {
  const at = E; if (!at.furn || at.furn.bad) at.furn = null;
  try { const r = await call('loadFurnitureEditor'); if (at !== E) return; if (!E.dirty) { E.furn = r; take(); } } catch (e) { if (at === E) E.furn = { bad: why(e) }; } tell();
}
function saveFurniture() {
  const list = placed(); if (!list.every(validFurniturePlacement)) { says('One piece is too small or lies off the map.', true); return tell(); }
  send('furn', async () => { const r = await call('saveFurnitureEdits', { items: list }); E.furn = r; E.dirty = false; E.held = null; return 'Furniture saved'; });
}
/* A small drawing of a kind of furniture, from the same shapes the map uses */
const art = {}; const drawing = k => art[k.symbol] ??= (() => { const w = k.widthMm >= k.depthMm ? 26 : 26 * k.widthMm / k.depthMm, h = k.depthMm >= k.widthMm ? 26 : 26 * k.depthMm / k.widthMm, at = ([x, y]) => `${(17 - w / 2 + x * w).toFixed(1)} ${(17 - h / 2 + y * h).toFixed(1)}`;
  return `<svg class="furn" viewBox="0 0 34 34" aria-hidden="true">${furnitureSymbolOps(k.symbol).map(o => `<path d="M${o.pts.map(at).join('L')}${o.op === 'shape' ? 'Z' : ''}"${o.op === 'shape' && !o.erase ? ' class="f"' : ''}/>`).join('')}</svg>`; })();

/* ---- Rooms ---- */
const kindOf = id => ROOM_TYPES.find(t => t.tag === (live.snap.roomTags[id] ?? live.home.room[id]?.tag)) || null;
const floorOf = id => ({ mat: live.map.segmentMaterials[id], dir: live.map.segmentMaterialDirections[id] ?? null }), orderNow = () => (live.snap?.defaultCleanOrder || []).filter(id => live.home?.room[id]);
/* The name that was typed or picked, and why it can't be used */
const newName = () => (E.typed ?? room()?.name ?? '').trim(), nameBad = () => { const n = newName(), p = n ? roomNameProblem(n) : 'Give the room a name'; return p ? p.replace(/^Room names can be at most/, 'A name can have up to').replace(/^Room names can't/, "A name can't") : ''; };
const kindNew = () => E.kind !== null && E.kind !== kindOf(E.room)?.tag;
function saveName() {
  const id = E.room, to = newName(), tag = E.kind, label = kindNew() ? ROOM_TYPES.find(t => t.tag === tag).label : ''; if (nameBad() || !label && to === room().name) return;
  send('rename', async () => { if (label) await call('setRoomType', { segment: id, tag }); if (to !== (label || live.home.room[id]?.name)) await call('renameRoom', { segment: id, name: to }); E.typed = E.kind = null; return `Saved as ${to}`; }, () => { E.room = null; });   // the next one can be named right away
}
function saveFloor() { const id = E.room, f = E.floor; send('floor', async () => { const r = await call('setFloorMaterial', { segment: id, material: f.mat, direction: f.dir }); E.floor = null; return r?.confirmed ? 'Floor saved' : `Sent. ${name()}'s map doesn't show floors, so this page can't check it.`; }, () => {}); }
const saveOrder = () => { const l = E.order, rest = live.home.rooms.map(r => r.id).filter(id => !l.includes(id)); send('order', async () => { await call(l.length ? 'saveCleanOrder' : 'removeCleanOrder', l.length ? { order: [...l, ...rest] } : {}); return l.length ? 'Sequence saved' : `${name()} decides the order again`; }); };

/* How big the parts get when the room is cut along the line, in cells, largest first: walks from cell to cell without crossing the line. */
function partsOf(r, cut) {
  const h = live.home, [x0, y0, x1, y1] = r.box, w = x1 - x0 + 1, n = w * (y1 - y0 + 1), seen = new Uint8Array(n), out = [], stack = [], [ax, ay] = cut?.a || [0, 0], ux = (cut?.b[0] || 0) - ax, uy = (cut?.b[1] || 0) - ay, len = ux * ux + uy * uy;
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && h.roomCell(y * h.w + x) === r.id, side = (x, y) => ux * (y + .5 - ay) - uy * (x + .5 - ax);
  const crosses = (x, y, X, Y) => { if (!len) return false; const s = side(x, y), t = side(X, Y); if (s > 0 === t > 0) return false; const f = s / (s - t), on = ((x + (X - x) * f + .5 - ax) * ux + (y + (Y - y) * f + .5 - ay) * uy) / len; return on >= 0 && on <= 1; };
  for (let i = 0; i < n; i++) {
    if (seen[i] || !inside(x0 + i % w, y0 + (i / w | 0))) continue; let size = 0; seen[i] = 1; stack.push(i);
    while (stack.length) { const c = stack.pop(), x = x0 + c % w, y = y0 + (c / w | 0); size++; for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) { const j = (Y - y0) * w + X - x0; if (inside(X, Y) && !seen[j] && !crosses(x, y, X, Y)) { seen[j] = 1; stack.push(j); } } }
    if (size >= 200) out.push(size);                // half a square meter; smaller ones are specks
  }
  return out.sort((a, c) => c - a);
}
/* Is the line good? Both parts then get their size, and the map says it. */
function measure() {
  const r = room(); if (!r || !E.cut) return; const p = partsOf(r, E.cut); E.parts = p.length > partsOf(r).length ? p.slice(0, 2).map(n => n * .0025) : null;
  E.notes[r.id] = E.parts ? `${m2(E.parts[0])} and ${m2(E.parts[1])}` : '';
}
/* Lays a first line through the middle of the room, across its long side, from wall to wall. */
function split() {
  const r = room(), h = live.home; if (!r) return; const [cx, cy] = h.roomAt(...r.at) === r ? r.at : [(r.box[0] + r.box[2]) / 2, (r.box[1] + r.box[3]) / 2], across = r.box[2] - r.box[0] >= r.box[3] - r.box[1]; E.notes = {};
  for (const [dx, dy] of across ? [[0, 1], [1, 0]] : [[1, 0], [0, 1]]) {
    const end = s => { let i = 0; while (i < 900 && h.roomAt(cx + dx * s * i, cy + dy * s * i) === r) i++; return [cx + dx * s * (i + 3), cy + dy * s * (i + 3)]; };
    E.cut = { a: end(-1), b: end(1) }; measure(); if (E.parts) break;
  }
  E.home = h; says('');
}
/* The new room gets its name right after: the tool for names opens with it. */
function splitNow() {
  const id = E.room, h = live.home, mm = { a: h.toMm(...E.cut.a), b: h.toMm(...E.cut.b) }, before = new Set(h.rooms.map(r => r.id)); let made = null;
  send('split', async () => { await call('splitRoom', { segment: id, ...mm }); made = live.home.rooms.find(r => !before.has(r.id)); return 'Divided. Give the new room a name.'; }, () => { E.room = made?.id ?? null; setMode('name'); });
}
/* The rooms that touch this one: closer than 15 cm. */
function beside(id) {
  const h = live.home, r = h.room[id], n = {}; if (!r) return [];
  for (let y = r.box[1]; y <= r.box[3]; y++) for (let x = r.box[0]; x <= r.box[2]; x++) if (h.roomCell(y * h.w + x) === id) for (const [X, Y] of [[x + 3, y], [x - 3, y], [x, y + 3], [x, y - 3]]) { const o = X >= 0 && Y >= 0 && X < h.w && Y < h.h && h.roomCell(Y * h.w + X); if (o && o !== id) n[o] = (n[o] || 0) + 1; }
  return h.rooms.filter(o => n[o.id] > 6);
}
/* A room was chosen, on the map or in the row of rooms */
function choose(id) {
  const r = live.home?.room[id]; if (!r || E.busy) return; says('');
  if (E.mode === 'order') E.order = E.order.includes(id) ? E.order.filter(x => x !== id) : [...E.order, id];
  else if (E.mode === 'join' && E.room !== null && E.room !== id) { if (E.other === id) E.other = null; else if (!beside(E.room).includes(r)) says(`${r.name} doesn't touch ${room().name}. Pick a room right next to it.`, true); else E.other = id; }
  else { E.room = E.room === id && (E.mode === '' || E.mode === 'join') ? E.other : id; Object.assign(E, { other: null, typed: null, kind: null, floor: null }); if (E.mode === 'split') split(); }
  tell();
}
function joinNow() {
  const named = id => live.map.rooms.find(r => r.id === id)?.inRoomTable, [a, c] = named(E.other) && !named(E.room) ? [E.other, E.room] : [E.room, E.other], before = new Set(live.home.rooms.map(r => r.id)); let made = null;
  send('join', async () => { await call('mergeRooms', { a, b: c }); const now_ = live.home.rooms; made = now_.find(r => !before.has(r.id)) || now_.find(r => r.id === a) || now_.find(r => r.id === c); return 'Combined. Check its name.'; }, () => { E.room = made?.id ?? null; setMode('name'); });
}
/* Cleans that were planned or saved for a room and need a look after it's split or joined */
function planned(ids) {
  const n = (live.own?.plans || []).filter(p => p.rooms.some(r => ids.includes(r))).length, k = (live.own?.saved || []).filter(p => p.rooms.some(r => ids.includes(r))).length, l = [n && `${n} planned ${n === 1 ? 'clean' : 'cleans'}`, k && `${k} saved ${k === 1 ? 'clean' : 'cleans'}`].filter(Boolean);
  return l.length ? ` Look at your ${l.join(' and ')} with ${ids.length > 1 ? 'these rooms' : 'this room'} afterwards.` : '';
}


/* ---- No-go zones: set by what stands there, in real sizes ---- */
/* Kept until the next map: every screen asks for it, many times a second while the vacuum drives. */
const had = {}; export const seen = () => { if (had.map !== live.map || had.id !== live.duid) Object.assign(had, { map: live.map, id: live.duid, list: live.map && live.home ? boxed(recall(dots())) : [] }); return had.list; };
/* The rugs it found. base: so small, and right at a thing, that it's more likely the foot of a stand. */
export const rugsShown = () => live.home ? rugs().map(r => { const q = boxOf(r), a = live.home.toUnits(q.x0, q.y1), c = live.home.toUnits(q.x1, q.y0); return { at: [...a, ...c], base: q.x1 - q.x0 < 450 && q.y1 - q.y0 < 450 }; }) : [];
const things_ = seen, box = t => boxOf(t.mm), gaps = t => gapsOf(box(t), [...things_(), ...feet(things_())]).filter(g => g.mm < 460);
const setBox = (t, z) => { const mm = { ...rectZone(...['x0', 'y0', 'x1', 'y1'].map(k => Math.round(z[k])), t.kind === 'carpet' ? 'CARPET' : AREA[t.kind] ? AREA_ZONE : 'NO_GO'), ...flags(t) }; if (z.x1 - z.x0 < 200 || z.y1 - z.y0 < 200 || !zoneFitsMap(mm)) return false; t.mm = mm; place(t); return true; };
/* Which way an edge lies on the screen, also when the map is turned: Left, Right, Top or Bottom. */
const SIDES = { x0: [-1, 0], x1: [1, 0], y1: [0, -1], y0: [0, 1] };
function edgeName(side) { const a = (view?.turn || 0) * Math.PI / 2, [x, y] = SIDES[side], sx = Math.round(x * Math.cos(a) - y * Math.sin(a)), sy = Math.round(x * Math.sin(a) + y * Math.cos(a)); return sx < 0 ? 'Left' : sx > 0 ? 'Right' : sy < 0 ? 'Top' : 'Bottom'; }
const turned = () => (view?.turn || 0) % 2 !== 0, lengths = z => { const l = [z.x1 - z.x0, z.y1 - z.y0]; return turned() ? l.reverse() : l; };   // [across the screen, down the screen]
/* The edge that − and + move: the one picked last, or the one closest to something. */
const edgeOf = (t, list = gaps(t)) => E.side || [...list].sort((a, c) => a.mm - c.mm)[0]?.side || 'x0';
const outward = side => side[1] === '0' ? -1 : 1;
function nudge(by) { const t = E.held, side = edgeOf(t), z = box(t); E.side = side; z[side] += outward(side) * by * STEP; if (setBox(t, z)) changed(); }
/* Every edge that has something near it gets this much space, or at least this much. The others stay where they are. */
function giveRoom(t, by, least = false) { const z = box(t); for (const g of gaps(t)) if (!least || g.mm < by) z[g.side] += outward(g.side) * (by - g.mm); if (!setBox(t, z)) return; E.space = by; changed(); goTo(t); }
/* A length that was typed: moves the picked edge when it lies that way, otherwise an edge with open floor beside it. */
function typedLength(which, text) {
  const t = E.held, mm = mmOf(text), axis = (which === 'across') !== turned() ? 'x' : 'y'; if (!t) return;
  if (!mm || mm < 200 || mm > 15000) { says(`Type a length like ${long(2600)}.`, true); return tell(); }
  const z = box(t), side = E.side?.[0] === axis ? E.side : gaps(t).find(g => g.side[0] === axis)?.side || axis + '1', other = axis + (side[1] === '0' ? '1' : '0'); z[side] = z[other] + outward(side) * mm; if (!setBox(t, z)) { says("That doesn't fit on the map.", true); return tell(); } E.side = side; changed(); goTo(t);
}
/* Moves the map close to a zone. The panel may have changed its height just now, so the map is measured first. */
const around = t => [0, 1].map(i => Math.min(...t.p.map(q => q[i]))).concat([0, 1].map(i => Math.max(...t.p.map(q => q[i]))));
const goTo = t => requestAnimationFrame(() => requestAnimationFrame(() => { if (!view || !E.things.includes(t)) return; view.size(); view.near(around(t), view.w < 520 ? .74 : .6); }));
/* A zone around one thing it saw, or the zone it's in already. */
function keepAway(n) {
  const s = things_()[n - 1]; if (!s) return; const over = E.things.find(t => t.kind === 'nogo' && holds(box(t), s)); E.side = null; E.list = false;
  if (over) { E.held = over; E.fresh = null; says(''); tell(); return goTo(over); }
  const by = E.space; newZone({ x0: s.box.x0 - by, y0: s.box.y0 - by, x1: s.box.x1 + by, y1: s.box.y1 + by });
}
/* A new no-go zone with these edges, in millimeters. It's chosen and shown up close, and saved like every other. */
function newZone(z) {
  if (!roomFor('nogo')) return; const t = place({ kind: 'nogo', from: null, mm: rectZone(0, 0, 200, 200, 'NO_GO') });
  if (setBox(t, z)) { E.things.push(t); E.held = t; E.fresh = null; changed(); goTo(t); }
}
/** The no-go zone for a place where it keeps getting stuck, in millimeters: 60 cm wide, because the vacuum itself has 35. An edge that would touch what stands there moves out a little, up to 40 cm. */
export function zoneFor({ from: { x, y } }) {
  const z = { x0: x - 300, x1: x + 300, y0: y - 300, y1: y + 300 }, most = { x0: x - 700, x1: x + 700, y0: y - 700, y1: y + 700 }, stands = [...things_(), ...feet(things_())];
  for (let i = 0; i < 6; i++) { const near = gapsOf(z, stands).filter(g => tight(g) && z[g.side] !== most[g.side]); if (!near.length) break; for (const { side, mm } of near) z[side] = outward(side) < 0 ? Math.max(most[side], z[side] - SPACES[0][0] + mm) : Math.min(most[side], z[side] + SPACES[0][0] - mm); }
  return z;
}
/** For a place on the map that was tapped, see marks.js: opens No-Go Zones with a new one there. */
export function zoneAt(z) { openZones(); newZone(z); if (E.held) { says('Press the check mark to save it'); tell(); } }
/** Why there can be no new zone, and why nothing it marked can be changed right now, or '' */
export const zonesStop = () => closed() || fixed(), marksStop = () => closed() || whichMap();
/* Before a clean: a no-go zone the vacuum will drive along, but that ends too close to what stands in it. Resolves to true when it can start.
   "Clean anyway" is remembered for that zone, so it's asked only once until the zone changes. */
export async function zonesFine(job) {
  const h = live.home; if (!h || !live.map) return true;
  const beside = g => { const [x, y] = g.a, d = outward(g.side) * 200, p = g.side[0] === 'x' ? [x + d, y] : [x, y + d], r = h.roomAt(...h.toUnits(...p)); return job.target === 'all' || (job.target === 'rooms' ? !r || job.rooms.includes(r.id) : job.zones.some(z => p[0] > z.x1 - 300 && p[0] < z.x2 + 300 && p[1] > z.y1 - 300 && p[1] < z.y2 + 300)); };
  const keyOf = t => [0, 1, 2, 3].flatMap(i => [t.from['x' + i], t.from['y' + i]]).join(), fine = keep.get('tight.' + live.duid, []), list = thingsOf(live.map, h).filter(t => t.kind === 'nogo' && isBox(t.from) && !fine.includes(keyOf(t)));
  const [first] = list.flatMap(t => gaps({ ...t, mm: t.from }).filter(g => tight(g) && beside(g)).map(g => ({ t, g }))).sort((a, c) => a.g.mm - c.g.mm); if (!first) return true;
  const { t, g } = first, pick_ = await askFor('A no-go zone is too tight', `The ${edgeName(g.side).toLowerCase()} edge of the zone${whereIs(t) ? ' in ' + whereIs(t) : ''} ${nearSays(g).replace('stands here', 'stands there')}. ${name()} could still touch it.`, [['go', 'Clean anyway'], ['fix', 'Make it bigger', 'go']]);
  if (pick_ === 'go') { keep.set('tight.' + live.duid, [...fine, keyOf(t)].slice(-20)); return true; }
  if (pick_ === 'fix') { const key = keyOf(t); if (tab !== 'map') { location.hash = 'map'; await new Promise(ok => setTimeout(ok, 400)); } openZones(); const z = E.things.find(x => x.kind === 'nogo' && keyOf(x) === key); if (z) { E.held = z; giveRoom(z, E.space, true); says('Press the check mark, then start the clean again.'); tell(); } }
  return false;
}
const nearSays = g => `${g.mm < 13 ? 'touches' : `is ${long(g.mm)} from`} ${g.thing ? g.thing.foot ? 'what looks like the foot of a stand' : g.thing.base ? 'what looks like its base' : g.thing.label.toLowerCase() : 'what stands here'}`;
const whereIs = t => { const c = middle(t), r = live.home.roomAt(...c); return r?.name || ''; };
const sizeOf = t => t.kind === 'wall' ? long(Math.hypot(t.mm.x1 - t.mm.x0, t.mm.y1 - t.mm.y0)) : isBox(t.mm) ? lengths(box(t)).map(long).join(' × ') : '';
const ORDER = ['Left', 'Top', 'Right', 'Bottom'], tooTight = t => t?.kind === 'nogo' && isBox(t.mm) ? gaps(t).filter(tight).sort((a, c) => a.mm - c.mm) : [];
/* One zone, in real sizes */
function zoneCard(t) {
  if (t.kind !== 'nogo') return ''; if (!isBox(t.mm)) return `<div class="card-more"><p class="about">It's turned, so it has no width and depth here.</p>${b('zn-straight', 'Make it straight')}</div>`;
  const list = gaps(t), [across, down] = lengths(box(t)), side = edgeOf(t, list), field = (id, label, mm) => `<label class="field"><span>${label}</span><input id="${id}" value="${long(mm)}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label>`;
  return `<div class="card-more"><div class="two">${field('zn-across', 'Width', across)}${field('zn-down', 'Depth', down)}</div>${list.length ? `<div class="line-of"><span>Space</span>${opts('zn-space', SPACES, SPACES.find(([v]) => list.every(g => Math.abs(g.mm - v) < 13))?.[0] ?? '', 'Space around things')}</div>` : ''}
    <div class="line-of"><span>Edge</span>${opts('zn-side', ['x0', 'y1', 'x1', 'y0'].map(s => [s, edgeName(s)]).sort((a, c) => ORDER.indexOf(a[1]) - ORDER.indexOf(c[1])), side, 'Edge to move')}<button class="nudge" data-do="zn-less" aria-label="${edgeName(side)} edge ${STEP_SAYS} in">−</button><button class="nudge" data-do="zn-more" aria-label="${edgeName(side)} edge ${STEP_SAYS} out">+</button></div></div>`;
}
/* Everything it saw, and the zones there are */
function listCard() {
  const seen = things_(), n = name(), zones = E.things.filter(x => x.kind === 'nogo' || x.kind === 'wall');
  const row = s => { const zone = E.things.find(q => q.kind === 'nogo' && holds(box(q), s)), close = zone && tooTight(zone).length, pic = picOf(s), r = live.home.roomAt(...s.p);
    return `<li><button data-do="zn-go" data-v="${s.n}">${pic ? `<img src="${pic}" alt="">` : ''}<i class="${s.old ? 'old' : ''}">${s.n}</i><span><b>${esc(s.label)}</b><small>${esc([r?.name, s.old ? 'seen earlier' : s.sure ? `${s.sure}% sure` : ''].filter(Boolean).join(', '))}</small></span></button>${zone ? `<button class="ed-link ${close ? 'warn' : 'good'}" data-do="zn-keep" data-v="${s.n}">${close ? 'Too tight' : 'In a zone'}</button>` : `<button class="btn" data-do="zn-keep" data-v="${s.n}">Keep away</button>`}</li>`; };
  const mine = x => `<li><button data-do="zn-open" data-v="${E.things.indexOf(x)}"><em class="${x.kind}"></em><span><b>${x.kind === 'wall' ? 'Wall' : 'No-go zone'}</b><small>${esc([whereIs(x), sizeOf(x)].filter(Boolean).join(', '))}</small></span>${ic('right')}</button></li>`;
  return `<div class="card-more list" data-scroll="zn"><h3>What it saw on the floor</h3>${seen.length ? `<ul class="zn-list">${seen.map(row).join('')}</ul>` : `<p class="about">Nothing yet. Things show up here after ${esc(n)} has met them on a clean.</p>`}${photoLine(seen)}${zones.length ? `<h3>Your zones</h3><ul class="zn-list">${zones.map(mine).join('')}</ul>` : ''}</div>`;
}
on('map', () => { if (live.home && now().rest) remember(dots()); });

/* ---- Photos of what it saw ---- */
const picOf = s => s.old || !photosAre() ? '' : photoOf(s.photoId);
const photoLine = seen => photosAre() === null ? '' : !photosAre() ? `<div class="zn-photo"><span><b>See photos of these things</b><small>${esc(name())} can take one of what it steers around.</small></span>${b('zn-photos', photosSoon() ? 'Turning on…' : 'Turn on', '', '', photosSoon())}</div>` : seen.some(s => s.photoId) ? '' : `<p class="about">Photos are on. They show up here during the next clean.</p>`;
onPhotos(() => tell());

/* ---- What stands around the map while a tool is open ---- */
const ready = () => E.mode === 'split' ? !!E.parts : E.mode === 'join' ? E.other !== null : E.mode === 'name' ? !!room() && !nameBad() && (kindNew() || newName() !== room().name) : E.mode === 'floor' ? !!E.floor && (E.floor.mat !== floorOf(E.room).mat || E.floor.mat === FloorMaterial.WOOD && E.floor.dir !== floorOf(E.room).dir) : E.mode === 'order' ? E.order.join() !== orderNow().join() : E.dirty;
const commit = () => ({ split: splitNow, join: joinNow, name: saveName, floor: saveFloor, order: saveOrder, furn: saveFurniture })[E.mode]?.() ?? (KINDS[E.mode] && save());
const bar = (text, ok) => `<div class="toolbar"><button data-do="ed-x" aria-label="Cancel"${E.busy ? ' disabled' : ''}>${ic('x')}</button><b>${esc(text)}</b><button class="ok" data-do="ed-ok" aria-label="Save"${ok && !E.busy ? '' : ' disabled'}>${ic('check')}</button></div>`;
const plus = (what, text) => `<button class="pill" data-do="ed-add" data-v="${what}">${ic('plus')}${text}</button>`;
/* The rooms in a row, so nobody has to find them on the map */
const chips = () => `<div class="rooms row" data-scroll="rooms">${live.home.rooms.map(r => { const i = E.mode === 'order' ? E.order.indexOf(r.id) : -1, on_ = i >= 0 || E.mode !== 'order' && (r.id === E.room || r.id === E.other); return `<button class="chip" data-do="ed-room" data-v="${r.id}" aria-pressed="${on_}">${i >= 0 ? `<i>${i + 1}</i>` : ''}${esc(r.name)}</button>`; }).join('')}</div>`;
function nameCard(r) {
  const bad = E.typed !== null || E.kind !== null ? nameBad() : '', now_ = E.kind ?? kindOf(r.id)?.tag;
  return `<div class="card-more"><form class="namer" id="ed-form">${ic(roomIcon(now_))}<input id="ed-name" value="${esc(E.typed ?? r.name)}" maxlength="${MAX_ROOM_NAME_LENGTH}" autocomplete="off" enterkeyhint="done" aria-label="Name of the room"><button${ready() ? '' : ' disabled'}>OK</button></form>${bad ? `<p class="about bad">${esc(bad)}</p>` : ''}
    <ul class="kinds-of" data-scroll="kinds">${ROOM_TYPES.map(t => `<li><button data-do="ed-kind" data-v="${t.tag}" aria-pressed="${t.tag === now_}">${ic(roomIcon(t.tag), 'k' + t.tag)}<span>${t.label}</span></button></li>`).join('')}</ul></div>`;
}
function floorCard(r) {
  const is = floorOf(r.id), f = E.floor || is, turned = view && view.turn % 2 ? 1 : 0, dirs = [[0, 90][turned], [90, 0][turned]], other_ = is.mat !== undefined && ![0, 3, 4].includes(is.mat);
  return `<div class="card-more"><div class="line-of"><span>Floor</span>${opts('ed-floor', [[FloorMaterial.DEFAULT, 'Not set'], [FloorMaterial.WOOD, 'Wood'], [FloorMaterial.TILE, 'Tile']], f.mat, 'Floor')}</div>${f.mat === FloorMaterial.WOOD ? `<div class="line-of"><span>Boards</span>${opts('ed-boards', [[dirs[0], 'Side to side'], [dirs[1], 'Up and down']], f.dir ?? '', 'Which way the boards run on the map')}</div>` : ''}${other_ && !E.floor ? `<p class="about">${is.mat === FloorMaterial.CARPET ? 'It is set to carpet now.' : "It is set to a floor this page doesn't know."}</p>` : ''}</div>`;
}
const catalog = () => `<div class="card-more list" data-scroll="furn"><ul class="furn-list">${FURNITURE_CATALOG.map((k, i) => `<li><button data-do="ed-furn" data-v="${i}">${drawing(k)}<span>${k.label}</span></button></li>`).join('')}</ul></div>`;
/* The list of tools, the way people know it */
function grid(off) {
  const cell = (act, icon, text, v = '', no = off) => `<button data-do="${act}" data-v="${v}"${no ? ' disabled' : ''}>${ic(icon)}<span>${text}</span></button>`, m = k => knows(k) ? cell('ed-mode', MODES[k][1], MODES[k][0], k) : '', few = live.home?.rooms.length < 2, seen = things_().length;
  return `<div class="toolgrid"><div${knows('gone') ? ' class="five"' : ''}>${m('split')}${cell('ed-mode', 'join', 'Combine', 'join', off || few)}${m('name')}${cell('ed-mode', 'order', 'Sequence', 'order', off || few)}${m('gone')}</div><div>${m('nogo')}${m('sill')}${m('floor')}${m('rug')}</div><div>${m('furn')}${m('low')}${cell('ed-seen', 'cable', seen ? `Items (${seen})` : 'Items')}${cell('ed-maps', 'layers', 'Manage Maps', '', false)}</div></div>`;
}
/** What map.js shows around the map: { name, title, tip, bad, rounds, more: a card, pills, panel }. */
export function toolView() { const o = toolBase(); return tool.name === 'edit' && E.steps ? stepView(o) : o; }
function toolBase() {
  if (tool.name === 'pin') return pinView();
  if (tool.name === 'drive') return { name: 'drive', title: 'Remote Control', tip: '', more: `<div class="mapjob">${drivePanel()}</div>`, pills: '', panel: '' };
  if (!live.snap || !live.home) return { name: 'edit', title: 'Edit map', tip: esc(closed()), more: '', pills: '', panel: '' };
  const flag = live.snap.floorMaps.find(f => f.mapFlag === live.snap.currentFloorFlag), no = closed(), mode = E.mode, n = name(), r = room(), say = E.say && esc(E.say.text), o = { name: 'edit', title: 'Edit map', tip: say || '', bad: !!E.say?.bad, rounds: '', more: '', pills: '', panel: '' };
  if (!mode) return Object.assign(o, { title: flag ? `<button class="mapname" data-do="ed-maps" aria-label="Manage Maps">${esc(flag.name)}${ic('pen')}</button>` : 'Edit map', tip: say || (no ? esc(no) : r ? `${esc(r.name)}, ${m2(r.m2)}` : ''), panel: grid(!!no || E.stale), pills: E.stale ? '<button class="pill go" data-do="ed-restart">Show the new map</button>' : '' });
  o.name = 'tool'; o.title = MODES[mode][0]; o.tip = say || MODES[mode][2]; o.panel = bar(E.busy || o.title, ready());
  if (E.busy) return Object.assign(o, { tip: `The map shows it as soon as ${esc(n)} has confirmed it. That can take 10 seconds or more.` });
  if (E.stale) return Object.assign(o, { tip: "The map was changed somewhere else in the meantime. Your changes would overwrite that, so they can't be saved.", bad: true, panel: bar(o.title, false), pills: '<button class="pill go" data-do="ed-restart">Show the new map</button>' });
  const stay = no || shut(); if (stay) return Object.assign(o, { tip: esc(stay), panel: bar(o.title, false), pills: E.asked === 'failed' && !no ? '<button class="pill" data-do="ed-ask">Ask again</button>' : '' });
  const t = E.held; if (E.fresh && !say) o.tip = 'Pull it into place, or draw it on the floor';
  if (mode === 'nogo') {
    const bad = t && !E.fresh ? tooTight(t) : []; if (bad.length && !say) Object.assign(o, { tip: `Too tight: the ${edgeName(bad[0].side).toLowerCase()} edge ${esc(nearSays(bad[0]))}`, bad: true }); else if (!o.tip) o.tip = t ? t.kind === 'wall' ? `${esc(n)} never crosses it` : whereIs(t) ? `In ${esc(whereIs(t))}` : '' : `${esc(n)} never enters these`;
    return Object.assign(o, { rounds: `<button class="round" data-do="ed-list" aria-label="Items and zones" aria-pressed="${E.list}">${ic('list')}</button>`, more: E.list ? listCard() : t && !E.fresh ? zoneCard(t) : '',
      pills: E.list ? '' : (bad.length ? `<button class="pill go" data-do="zn-safe">Leave ${long(E.space)} around everything</button>` : '') + (t && !E.fresh ? '' : plus('nogo', 'Zone') + plus('wall', 'Wall') + (things_().length ? `<button class="pill" data-do="ed-list">${ic('plus')}Around an item</button>` : '')) });
  }
  if (mode === 'sill') return Object.assign(o, { pills: plus('sill', 'Threshold') });
  if (mode === 'rug') return Object.assign(o, t?.kind === 'rug' ? { tip: say || (t.off ? "It doesn't treat this as a carpet" : 'It found this carpet by itself'), pills: `<button class="pill go" data-do="ed-rug">${t.off ? 'It is a carpet' : 'Not a carpet'}</button>` }
    : { tip: o.tip === MODES.rug[2] && E.things.some(x => x.kind === 'rug') ? 'Mark a carpet, or tap one it found' : o.tip, pills: plus('carpet', 'Carpet') + plus('round', 'Round carpet') });
  if (AREA[mode]) return Object.assign(o, { tip: t?.found && !say ? `${esc(n)} found this by itself. Remove it if it's wrong.` : o.tip || `${esc(n)} lowers its tower here to fit under`, pills: plus(mode, 'Area') });
  if (mode === 'furn') return Object.assign(o, { tip: say || (t ? furnitureKind(t.type, t.subtype)?.label || '' : o.tip), more: E.list ? catalog() : '', pills: E.list ? '' : `<button class="pill" data-do="ed-list">${ic('plus')}Furniture</button>` });
  o.pills = chips();
  if (mode === 'split' && r) { o.tip = say || (E.parts ? 'Drag the ends of the line' : "The line has to run from wall to wall"); o.panel = bar(E.parts ? `${m2(E.parts[0])} and ${m2(E.parts[1])}` : 'Divide', ready()); if (planned([r.id]) && !say) o.tip += '.' + esc(planned([r.id])); }
  if (mode === 'join' && r) { const x = live.home.room[E.other]; o.tip = say || (x ? `They become one room.${esc(planned([r.id, x.id]))}` : beside(r.id).length ? `Now pick the room next to ${esc(r.name)}` : `No room touches ${esc(r.name)}`); if (x) o.panel = bar(`${r.name} and ${x.name}`, true); }
  if (mode === 'name' && r) { o.tip = say || ''; o.more = nameCard(r); }
  if (mode === 'floor' && r) { o.tip = say || esc(r.name); o.more = floorCard(r); }
  if (mode === 'order') { o.tip = say || (E.order.length ? E.order.length < live.home.rooms.length ? 'The other rooms follow after these' : 'For cleaning the whole home' : `${esc(n)} decides the order now. ${MODES.order[2]}`); if (E.order.length) o.pills += '<button class="pill" data-do="ed-free">Clear the sequence</button>'; }
  return o;
}
/* After it was drawn: the stick needs its listeners */
export function toolDrew() { const p = $('#pad'); if (p && !p.onpointerdown) pad(p); if (tool.driving) driveSays(); }
document.addEventListener('input', e => { if (e.target.id === 'ed-name') { E.typed = e.target.value; tell(); } });
document.addEventListener('change', e => { if (e.target.id === 'zn-across' || e.target.id === 'zn-down') { typedLength(e.target.id.slice(3), e.target.value); const t = E.held; if (t?.kind === 'nogo') e.target.value = long(lengths(box(t))[e.target.id === 'zn-across' ? 0 : 1]); } });
document.addEventListener('submit', e => { if (e.target.id === 'ed-form') { e.preventDefault(); saveName(); } if (e.target.id === 'fl-form') { e.preventDefault(); renameMap(); } });

/* ---- On the map ---- */
export function toolShow(show, floor) {
  view = floor; const u = q => live.home.toUnits(...q);
  if (tool.name === 'drive' || tool.name === 'pin') { floor.tool = 'none'; if (tool.name === 'pin') { loadPin(); if (P.at) Object.assign(show, { spot: u(P.at), spotAt: P.since }); } Object.assign(show, { zones: [], trail: null, dim: false, now: null, ended: new Set(), notes: {} }); return; }
  floor.tool = 'edit'; const mode = E.mode, t = E.held && movable().includes(E.held) ? E.held : null, z = t && t.kind !== 'wall' && isBox(t.mm) ? box(t) : null, others = keep_ => new Set(live.home.rooms.map(r => r.id).filter(id => !keep_.includes(id)));
  Object.assign(show, { picks: [], order: mode === 'order' ? E.order : null, chosen: ['', 'name', 'floor'].includes(mode) ? E.room : null, faint: E.room !== null && mode === 'split' ? others([E.room]) : E.room !== null && mode === 'join' ? others([E.room, E.other]) : null, walls: E.things.filter(x => x.kind !== 'furn' && (x.kind !== 'gone' && !x.found || x.kind === mode)), furniture: E.furn?.map && mode === 'furn' ? E.things.filter(x => x.kind === 'furn') : show.furniture,
    held: t, cut: mode === 'split' ? E.cut : null, dim: false, trail: null, now: null, ended: new Set(), notes: mode === 'split' ? E.notes : {}, dots: mode === 'nogo' ? things_() : mode ? [] : show.dots, marks: mode === 'nogo' ? marks().filter(m => m.kind !== 'dirt') : [], mark: null, plan: null, rugs: mode === 'rug' ? [] : show.rugs, zoning: !!KINDS[mode], names: !(mode === 'nogo' && t), gaps: [], size: null, edge: null });
  if (!t) return; const wall = q => long(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]));
  show.size = t.kind === 'wall' ? [wall([[t.mm.x0, t.mm.y0], [t.mm.x1, t.mm.y1]])] : t.kind === 'sill' ? [wall(thresholdCenterLine(t.mm))] : z ? lengths(z).map(long) : null;
  if (t.kind !== 'nogo' || !z) return; const list = gaps(t), side = edgeOf(t, list);
  Object.assign(show, { gaps: list.map(g => ({ a: u(g.a), b: u(g.b), text: long(g.mm), bad: tight(g) })), edge: side[0] === 'x' ? [u([z[side], z.y0]), u([z[side], z.y1])] : [u([z.x0, z[side]]), u([z.x1, z[side]])] });
}
const away = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), near = (p, a, c) => distanceToSegmentMm(p[0], p[1], a[0], a[1], c[0], c[1]);
const covers = (t, p, r) => t.kind === 'wall' ? near(p, ...t.p) < r : zoneContains(t.mm, ...live.home.toMm(...p)) || t.kind === 'sill' && [0, 1, 2, 3].some(i => near(p, t.p[i], t.p[(i + 1) % 4]) < r);
const movable = () => !E.busy && !E.stale && KINDS[E.mode] && !closed() && !shut() ? E.things.filter(t => KINDS[E.mode].includes(t.kind)) : [];
/* A tap has to place or pick something, so it doesn't open what lies there. */
export const placing = () => tool.name === 'pin' || !!E.fresh || ['split', 'join', 'order', 'sill', 'rug', 'furn', 'gone', 'low'].includes(E.mode);
export function toolTap(p, r) {
  if (tool.name === 'pin') return pinTap(p);
  if (tool.name !== 'edit' || E.busy || E.stale || closed()) return; E.say = null; const k = E.held && view?.knobAt(p, E.held); if (k) { if (k.kind === 'x') removeHeld(); return; }
  if (!KINDS[E.mode]) { // a tap on a zone in the list of tools opens its tool
    if (!E.mode && !E.steps && !whichMap()) { const t = E.things.findLast(t => (t.kind === 'nogo' || t.kind === 'wall' ? !fixed() : t.kind === 'low' && !t.found) && covers(t, p, 10 / (view?.k || 3))); if (t) { E.held = t; setMode(t.kind === 'low' ? 'low' : 'nogo'); if (E.held) goTo(E.held); return; } }
    if (r) choose(r.id); else if (E.mode !== 'order') { E.room = E.other = null; E.cut = null; E.parts = null; } return;
  }
  const t = movable().findLast(t => covers(t, p, 14 / (view?.k || 3))); if (t !== E.held) { E.side = null; E.fresh = null; if (t && E.mode === 'nogo') goTo(t); } E.held = t || null;
}
/* What a finger or the mouse takes hold of: a round button, an edge, an end of the line, or a whole thing. Gives back what moving it does. */
let back = null;                                    // how it was before this drag, for when a second finger comes down
export function toolGrab(p, r) {
  if (tool.name !== 'edit' || E.busy) return null; const reach = r * 1.7; back = null;
  if (E.mode === 'split' && E.cut) {
    const c = E.cut, end = away(p, c.a) < away(p, c.b) ? 'a' : 'b'; let told_ = E.parts;
    const after = () => { measure(); if (!told_ !== !E.parts || E.parts) tell(); told_ = E.parts; };
    if (away(p, c[end]) < reach) return q => { c[end] = [...q]; after(); };
    if (near(p, c.a, c.b) < reach) { const { a, b: z } = c; return (q, o) => { c.a = [a[0] + q[0] - o[0], a[1] + q[1] - o[1]]; c.b = [z[0] + q[0] - o[0], z[1] + q[1] - o[1]]; after(); }; }
    return null;
  }
  const t = E.held; if (!t || t.found || !movable().includes(t)) return null;                                          // tap a zone first: so moving the map never moves a zone by accident
  const old = t.mm, k = view?.knobAt(p, t), glass = at => { if (view) view.show.glass = at; }, hold = f => { back = { t, mm: old, dirty: E.dirty, fresh: E.fresh }; return (q, o) => { if (!E.things.includes(t)) return; f(q, o); E.fresh = null; changed(); }; }, by = (q, o) => [(q[0] - o[0]) * 50, (o[1] - q[1]) * 50];
  if (k?.kind === 'x') return null; if (k?.kind === 'size' || k?.kind === 'end') return hold((q, o) => { reshape(t, old, k.i, ...by(q, o)); glass([...t.p[k.i]]); });
  if (k?.kind === 'turn') { const c = middle(t), a = q => Math.atan2(c[1] - q[1], q[0] - c[0]); return hold((q, o) => turnTo(t, old, a(q) - a(o))); }
  if (!k && t.kind === 'nogo' && isBox(old) && !E.fresh) {                                                  // an edge: only that one moves
    const z = box(t), u = (x, y) => live.home.toUnits(x, y), ends = { x0: [u(z.x0, z.y0), u(z.x0, z.y1)], x1: [u(z.x1, z.y0), u(z.x1, z.y1)], y0: [u(z.x0, z.y0), u(z.x1, z.y0)], y1: [u(z.x0, z.y1), u(z.x1, z.y1)] }, [side, far] = Object.entries(ends).map(([k, e]) => [k, near(p, ...e)]).sort((a, c) => a[1] - c[1])[0];
    if (far < reach * .7) return hold((q, o) => { const n = { ...z }; n[side] += Math.round(side[0] === 'x' ? (q[0] - o[0]) * 50 : (o[1] - q[1]) * 50); E.side = side; glass([...q]); setBox(t, n); });
  }
  if (k || covers(t, p, reach)) return hold((q, o) => { reshape(t, old, null, ...by(q, o)); glass(null); });
  if (E.fresh === t && t.kind !== 'furn') { back = { t, mm: old, dirty: E.dirty, fresh: t }; return (q, o) => { if (draw(t, o, q)) { glass([...q]); changed(); } }; }   // just added: it can be drawn anywhere
  return null;
}
/* A second finger came down: this was going to be a zoom, so nothing changes. */
export function toolPinched() { if (!back) return; const { t, mm, dirty, fresh } = back; t.mm = mm; place(t); Object.assign(E, { dirty, fresh }); back = null; tell(); }
/* The finger let go. A zone that was just drawn is shown up close, so it can be set exactly. */
export function toolDrawn() { const t = E.fresh; E.fresh = null; back = null; if (t && E.things.includes(t) && E.mode === 'nogo') goTo(t); tell(); }
/* With the keyboard: arrows move what's chosen by an inch or 2 cm (25 cm with Shift), Delete removes it. */
addEventListener('keydown', e => {
  if (tool.name !== 'edit' || !E.held || E.busy || $('dialog[open]') || e.target.closest?.('input, select, [role=radio]') || !movable().includes(E.held)) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return removeHeld(); }
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return; e.preventDefault();
  const a = -(view?.angle || 0), n = e.shiftKey ? 250 : STEP, x = d[0] * Math.cos(a) + d[1] * Math.sin(a), y = d[1] * Math.cos(a) - d[0] * Math.sin(a);   // the way it looks, also when the map is turned
  reshape(E.held, E.held.mm, null, x * n, y * n); E.fresh = null; changed();
});

/* The first time these are opened, a few words say what they are for. */
const FIRST = { gone: ['Remove', "Hides spots that aren't part of your home, like what the laser saw through a window or in a mirror. Your vacuum won't clean there, so don't cover floor you want clean."], sill: ['Threshold', 'A threshold is the raised strip in a doorway. Put one on the map where your vacuum has to climb, and it lifts itself there. Never put one near stairs.'], order: ['Cleaning sequence', 'Select the rooms in the order you want them cleaned. It counts when your vacuum cleans the whole home.'] };
function open(mode) {
  const f = FIRST[mode]; setMode(mode); tell(); if (!f || keep.get('told.' + mode, false)) return; keep.set('told.' + mode, true);
  const d = windowed(`<div class="intro"><div class="intro-pic">${ic(MODES[mode][1])}</div><h2>${f[0]}</h2><p>${f[1]}</p><button class="btn go big" data-close>OK</button></div>`, f[0]); d.classList.add('intro-win');
}
Object.assign(ACT, {
  'zn-keep': (el, n) => { el.closest('dialog')?.close(); if (!inZones()) tool.name === 'edit' ? setMode('nogo') : openZones(); keepAway(+n); }, 'zn-open': (el, i) => { const t = E.things[i]; if (!t) return; Object.assign(E, { held: t, list: false, side: null, fresh: null }); says(''); tell(); goTo(t); },
  'zn-go': (el, n) => { const s = things_()[n - 1]; if (!s) return; if (picOf(s)) return openDot(s); const [x, y] = s.p; E.list = false; tell(); view?.near([x - 20, y - 20, x + 20, y + 20]); },
  'zn-space': (el, v) => giveRoom(E.held, +v), 'zn-safe': () => giveRoom(E.held, E.space, true), 'zn-side': (el, v) => { E.side = v; tell(); }, 'zn-more': () => nudge(1), 'zn-less': () => nudge(-1),
  'zn-straight': () => { const t = E.held; if (setBox(t, box(t))) changed(); }, 'zn-photos': () => setPhotos(true),
  'ed-mode': (el, m) => open(m), 'ed-seen': () => { open('nogo'); E.list = true; tell(); }, 'ed-list': () => { E.list = !E.list; tell(); }, 'ed-room': (el, id) => choose(+id), 'ed-free': () => { E.order = []; tell(); },
  'ed-x': () => { if (E.list) { E.list = false; return tell(); } closeTool(); }, 'ed-ok': () => commit(), 'ed-restart': () => { take(); E.held = null; says(''); tell(); }, 'ed-ask': () => { E.asked = ''; askMaps(); tell(); }, 'ed-maps': () => openFloors(),
  'ed-add': (el, what) => add(what), 'ed-rug': () => removeHeld(), 'ed-furn': (el, i) => add(FURNITURE_CATALOG[i]), 'ed-kind': (el, v) => { E.kind = +v; E.typed = ROOM_TYPES.find(t => t.tag === +v).label; tell(); },
  'ed-floor': (el, v) => { const is = floorOf(E.room); E.floor = { mat: +v, dir: +v === FloorMaterial.WOOD ? is.dir ?? 0 : null }; tell(); }, 'ed-boards': (el, v) => { E.floor = { mat: FloorMaterial.WOOD, dir: +v }; tell(); }
});

/* ================ Driving by hand ================ */
/* on: this page has control. stick: [right, up], each -1..1. sent: the last move we sent wasn't a stop. duid: the vacuum being driven, also when the page shows another one later. */
const D = { stick: [0, 0], busy: '', say: null, sure: true, left: false, duid: null, turn: 0, going: false, sent: false, quiet: 0 };
const SPEED = .3, TURN = 1.2, KEEP = 1000, AGAIN = 400;                      // m/s and turns in radians a second. A move lasts a second and is sent again well before it ends, so without news it stops by itself.
const drive = (action, args) => call(action, args, D.duid), still = () => !D.stick[0] && !D.stick[1];
/* Straight to the server even when this page is just being closed. */
const last = (action, args = {}) => { try { fetch(`api/vacuums/${encodeURIComponent(D.duid)}/call`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: action, args }) }).catch(() => {}); } catch { /* it stops by itself within a second */ } };

/* Why it can't be driven, or sent somewhere, right now, or '' */
function noDrive(to = 'drive it') {
  const v = now(), n = name(), s = live.snap?.status || {};
  if (v.key === 'asking') return `Asking ${n}…`; if (['link', 'offline'].includes(v.key)) return `${n} isn't answering right now, so you can't ${to}.`;
  if (v.key === 'mapping') return `${n} is making a map. You can ${to} when the map is done.`; if (v.key === 'updating') return `${n} is installing an update. You can ${to} after that.`;
  if (s.state === S.WASHING_MOP || s.state === S.WASHING_MOP_ALT || s.state === S.EMPTYING_BIN) return `${n} is busy at its dock. You can ${to} in a moment.`;
  return v.key === 'looking' || v.key === 'other' ? `${n} is busy. You can ${to} after that.` : '';
}
const midClean = () => { const s = live.snap?.status || {}; return s.inCleaning > 0 || [S.CLEANING, S.SPOT_CLEANING, S.ZONED_CLEANING, S.SEGMENT_CLEANING, S.PAUSED].includes(s.state); };
/* Asks for control. A vacuum that says no gives no error here, so we also look at what it reports. */
async function takeControl() {
  if (D.busy || tool.driving || noDrive()) return; const turn = ++D.turn, n = name(); Object.assign(D, { busy: `Asking ${n}…`, say: null, duid: live.duid, stick: [0, 0], sent: false }); tell();
  try {
    if (midClean()) await drive('stop'); await drive('rcStart'); let state;
    for (let i = 0; i < 5; i++) { await sleep(i ? 700 : 200); if (turn !== D.turn) return; await drive('refreshStatus'); state = live.snap?.status.state; if (D.sure = [S.REMOTE_CONTROL_ACTIVE, S.MANUAL_MODE].includes(state)) break; }
    if (turn !== D.turn) return; if (!D.sure && (ACTIVE_STATES.has(state) || state === S.ERROR)) throw new Error(`${n} didn't give you control. Try again in a moment.`);
    tool.driving = true; D.left = true; D.quiet = Date.now(); D.busy = ''; follow();
  } catch (e) { if (turn !== D.turn) return; last('rcEnd'); D.busy = ''; D.say = { text: e.message, bad: true }; }
  tell();
}
/* Stops it and gives control back. words: said in the panel, or in passing when the tool is closing. */
function giveBack(words, panel = false) {
  D.turn++; const had = tool.driving || D.busy; tool.driving = false; D.busy = ''; D.stick = [0, 0]; held.clear(); if (had) { last('rcEnd'); }
  if (panel) D.say = { text: words, bad: false }; else if (had) toast(words); tell();
}
/* "Done": gives control back, and sends it home if that's what was pressed. */
async function finish(home) {
  if (D.busy) return; D.turn++; tool.driving = false; D.stick = [0, 0]; held.clear(); const n = name(), duid = D.duid || live.duid; D.duid = duid; D.busy = home ? 'Sending it home…' : 'Stopping…'; D.say = null; tell();
  let bad = ''; try { await drive('rcEnd'); } catch (e) { bad = e.message; }
  if (home) try { await drive('dock'); bad = ''; } catch (e) { bad = e.message; }
  D.busy = ''; if (bad) { D.say = { text: `${bad} Press the button again, or carry it to its dock.`, bad: true }; return tell(); }
  toast(home ? `${n} is going home` : `${n} stays where it is`); if (tool.name === 'drive') leaveTool();
}

/* The stick is relative to the vacuum: up is forward, left and right turn it. */
const move = () => ({ velocity: +(D.stick[1] * SPEED).toFixed(2), omega: +(-D.stick[0] * TURN).toFixed(2) });
function steer(x, y) {
  const l = Math.hypot(x, y), was = still(); if (l < .15) x = y = 0; else if (l > 1) { x /= l; y /= l; }
  D.stick = tool.driving ? [x, y] : [0, 0]; if (!still()) { D.quiet = Date.now(); D.say = null; pump(); } else if (!was) halt();
}
/* Stop right away, also when a move is still on its way; pump() sends one more stop after that one was answered. */
function halt() { if (D.sent) { D.sent = false; drive('rcMove', { velocity: 0, omega: 0, durationMs: 100 }).catch(lost); setTimeout(fresh, 700); } }
/* Sends the moves, one at a time, for as long as the stick is held. */
async function pump() {
  if (D.going) return; D.going = true; const turn = D.turn; let slow = 0;
  try {
    while (tool.driving && turn === D.turn && !still()) {
      const m = move(), at = Date.now(); D.sent = true;
      await drive('rcMove', { ...m, durationMs: Math.min(2500, Math.max(KEEP, slow + 600)) }); slow = Date.now() - at;
      const [x, y] = D.stick, turned = () => Math.hypot(D.stick[0] - x, D.stick[1] - y) > .25 && Date.now() - at > 120;   // a real change of direction doesn't wait
      while (Date.now() - at < AGAIN && !still() && !turned() && turn === D.turn) await sleep(25);
    }
    if (tool.driving && turn === D.turn) await drive('rcMove', { velocity: 0, omega: 0, durationMs: 100 });
  } catch (e) { if (turn === D.turn) lost(e); }
  D.going = false; if (tool.driving && !still()) pump();                    // pushed again in the meantime
}
const lost = e => { if (tool.driving) giveBack(`${e?.message || name() + " isn't answering"} You're no longer driving.`, true); };
/* The map shows where it is, asked for every few seconds while it moves. */
let asking = false;
function fresh() { if (asking || !tool.driving) return; asking = true; drive('refreshMap').catch(() => {}).then(() => { asking = false; }); }
/* Looks after a drive: a new place on the map, and an end after a minute without a move. */
function follow() {
  const turn = D.turn, step = () => {
    if (turn !== D.turn || !tool.driving) return;
    if (Date.now() - D.quiet > 60000) return giveBack(`You didn't drive for a minute, so ${name()} has control again. It stands where you left it.`, true);
    if (!still()) { D.quiet = Date.now(); if (Date.now() - (D.asked || 0) > 4000) { D.asked = Date.now(); fresh(); } } setTimeout(step, 1000);
  }; step();
}
/* It does something else now: another app or a button on it took over. */
on('vac', () => {
  if (!tool.driving || live.duid !== D.duid) return; const s = live.snap.status.state;
  if ((ACTIVE_STATES.has(s) && s !== S.MANUAL_MODE) || s === S.ERROR || s === S.OFFLINE || live.snap.lastKnown) { D.turn++; tool.driving = false; D.stick = [0, 0]; held.clear(); D.say = { text: `${name()} is doing something else now, so you're no longer driving.`, bad: false }; tell(); }
});
/* Another window or app: stop. The page hidden or closed: give control back too, nobody is watching. */
addEventListener('blur', () => { if (tool.driving) { held.clear(); knob(0, 0); steer(0, 0); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && (tool.driving || D.busy.startsWith('Asking'))) giveBack(`You left this page, so ${name()} has control again. It stands where you left it.`, true); });
addEventListener('pagehide', () => { if (tool.driving || D.busy.startsWith('Asking')) { D.turn++; tool.driving = false; last('rcEnd'); } });

/* W A S D and the arrow keys */
const held = new Set(), KEYS = { arrowup: [0, 1], w: [0, 1], arrowdown: [0, -1], s: [0, -1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
const byKeys = () => { const [x, y] = [...held].reduce((s, k) => [s[0] + KEYS[k][0], s[1] + KEYS[k][1]], [0, 0]), l = Math.hypot(x, y) || 1; knob(x / l, y / l); steer(x / l, y / l); };
addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (!tool.driving || !KEYS[k] || e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]')) return; e.preventDefault(); if (!held.has(k)) { held.add(k); byKeys(); } });
addEventListener('keyup', e => { if (held.delete(e.key.toLowerCase())) byKeys(); });

function knob(x, y) { const p = $('#pad'); if (!p) return; const r = p.clientWidth * .31; p.style.setProperty('--x', x * r + 'px'); p.style.setProperty('--y', -y * r + 'px'); }
function pad(el) {
  if (!el) return; let id = null;
  const at = e => { const r = el.getBoundingClientRect(), k = el.clientWidth * .31, x = (e.clientX - r.left - r.width / 2) / k, y = -(e.clientY - r.top - r.height / 2) / k, l = Math.max(1, Math.hypot(x, y)); knob(x / l, y / l); steer(x / l, y / l); };
  el.onpointerdown = e => { if (id !== null || e.button) return; id = e.pointerId; el.setPointerCapture(id); at(e); }; el.onpointermove = e => { if (e.pointerId === id) at(e); };
  el.onpointerup = el.onpointercancel = el.onlostpointercapture = e => { if (e.pointerId !== id) return; id = null; knob(0, 0); steer(0, 0); }; el.oncontextmenu = e => e.preventDefault();
}
function drivePanel() {
  const n = name(), no = noDrive(), say = D.say ? line(D.say.text, D.say.bad ? 'bad' : 'soft') : '';
  if (tool.driving) return `<div class="pad" id="pad" role="application" tabindex="0" aria-label="Stick. Up drives forward, left and right turn it. The arrow keys work too."><i></i></div><p class="say ed-mid" id="pad-say" role="status"></p><p class="say ed-mid ed-keys">Or hold <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> or the arrow keys</p><div class="two">${b('dr-stay', 'Done, leave it here')}${b('dr-home', 'Done, send it home', 'go')}</div>`;
  if (D.busy) return `<p class="ed-wait" role="status">${esc(D.busy)}</p>`;
  if (no) return say + line(no) + b('dr-close', 'Close');
  const about = D.left ? '' : line(midClean() ? 'Taking control ends the clean it is doing now.' : `${now().away ? `${n} waits for you.` : `${n} leaves the dock when you push the stick.`} It isn't cleaning while you drive. Keep it away from stairs.`);
  return say + about + `<div class="two">${D.left ? b('dr-home', 'Send it home') : b('dr-close', 'Cancel')}${b('dr-take', 'Take control', 'go')}</div>` + (D.left ? b('dr-close', 'Leave it here') : '');
}
const driveSays = () => { const p = $('#pad-say'), t = D.sure ? 'Up is forward, left and right turn it' : `${name()} hasn't confirmed yet. Give it a short push. If it doesn't move, press Done.`; if (p && p.textContent !== t) p.textContent = t; };
Object.assign(ACT, { 'dr-take': () => takeControl(), 'dr-home': () => finish(true), 'dr-stay': () => finish(false), 'dr-close': () => leaveTool() });

/* ================ Pin n Go ================ */
/* at: the spot someone tapped, in millimeters. since: when, for the pin that drops. busy: it's being sent.
   way: where it was sent, until it got there: { duid, at, since, seen: it said that it's on its way } */
const P = { at: null, since: 0, say: null, busy: false }; let way = null;
/** The spot it is on its way to, for the map */
export const pinNow = () => way && way.duid === live.duid && live.home ? live.home.toUnits(...way.at) : null;
/** Someone told it to do something else, so it won't get to that spot */
export const dropPin = () => { way = null; };
function pinTap(p) {
  if (P.busy) return; const bad = !live.home.onFloor(...p) ? 'Tap a spot on the floor.' : live.map.noGoZones.some(z => zoneContains(z, ...live.home.toMm(...p))) ? "That spot is in a no-go zone, so it can't go there." : '';
  if (bad) P.say = { text: bad, bad: true }; else Object.assign(P, { at: live.home.toMm(...p).map(Math.round), since: performance.now(), say: null }); tell();
}
function pinView() {
  const no = noDrive('send it to a spot'), say = P.say, go = !!P.at && !no && !P.busy;
  return { name: 'pin', title: 'Pin n Go', tip: esc(say?.text || no || (P.at ? midClean() ? 'Go pauses the clean first.' : `${name()} drives there and waits.` : 'Tap the map to set the target.')), bad: !!say?.bad, rounds: '', more: '', pills: '', panel: `<div class="pin-bar"><button class="btn big pc-only" data-do="pin-close">Cancel</button><button class="btn go big" data-do="pin-go"${go ? '' : ' disabled'}>${P.busy ? 'Sending…' : 'Go'}</button></div>` };
}
async function pinGo() {
  if (!P.at || P.busy) return; const duid = live.duid, at = P.at, n = name(); if (midClean() && !await ask('Send it to that spot?', `${n} pauses the clean that is running and drives there.`, 'Go')) return;
  P.busy = true; P.say = null; tell();
  try { if (midClean() && live.snap.status.state !== S.PAUSED) await call('pause', {}, duid); await call('gotoTarget', { x: at[0], y: at[1] }, duid); way = { duid, at, since: Date.now(), seen: false }; P.busy = false; toast(`${n} is on its way`); if (tool.name === 'pin') leaveTool(); }
  catch (e) { P.busy = false; P.say = { text: e.message, bad: true }; tell(); }
}
/* Did it get there? Only said when it stands still by itself, not when someone sent it home or it needs help. */
on('vac', async () => {
  const w = way; if (!w || w.duid !== live.duid || w.over) return; const s = live.snap?.status.state; if (s === S.GOING_TO_TARGET) { w.seen = true; return; } if (!w.seen && Date.now() - w.since < 20000) return;
  w.over = true; if (w.seen && (s === S.IDLE || s === S.PAUSED)) { await call('refreshMap', {}, w.duid).catch(() => {}); await sleep(700); const r = live.map?.robotMm; if (r && live.duid === w.duid) { const there = Math.hypot(r.x - w.at[0], r.y - w.at[1]) < 700; toast(there ? `${name()} is there` : `${name()} stopped before it got there`, !there); } }
  if (way === w) way = null; tell();
});
Object.assign(ACT, { 'pin-go': () => pinGo(), 'pin-close': () => leaveTool() });

/* ================ Six steps after a new map ================ */
/* Each: [the tool it uses, question, what to do]. What the vacuum doesn't know is left out. */
const STEPS = [
  ['', 'Check map direction', ''], ['split', 'Check room partitioning', 'Divide a room that should be two, or combine two that are one.'], ['name', 'Check room name', 'Tap a room to name it.'],
  ['nogo', 'Any areas to avoid?', 'Stairs, plants, speaker stands.'], ['sill', 'Check threshold position', 'Mark each doorway with a step. Not near stairs, or it could fall.'], ['furn', 'Add furniture', 'Put it on the map, so you find your way around.']
];
const steps = () => STEPS.filter(([m]) => m !== 'sill' || live.map && !lacks('THRESHOLD')).filter(([m]) => m !== 'furn' || live.snap?.furnitureSupport !== 'UNSUPPORTED');
/* What this vacuum's steps are, in words: six, or fewer without thresholds or furniture */
const extra = () => steps().map(([m]) => ({ sill: 'thresholds', furn: 'furniture' })[m]).filter(Boolean);
export const howMany = () => ['four', 'five', 'six'][extra().length];
export const canSteps = () => canEdit() && !!live.home && !live.snap?.unsavedMap;
export function openSteps() { call('mapSeen').catch(() => {}); if (!canSteps()) return toast(closed() || "This page can't change this map", true); openTool('edit'); setTimeout(() => toStep(1)); }
function toStep(n) {
  if (tool.name !== 'edit') return; const list = steps(), was = E.steps, floor = window.__floor, page = $('.steps .slides'), panel = $('#start'), high = page && panel.offsetHeight, old = page?.cloneNode(true);
  if (n > list.length) { leaveTool(); floor?.shine(2); return stepsDone(); }
  E.steps = n; E.room = null; setMode(list[n - 1][0]); tell(); queueMicrotask(() => turnPage(old, high, was, n, list.length));
  floor?.shine(1, list[n - 1][0] === 'name'); if (n === 1) floor?.swing();
}
/* From one step to the next: the old words leave on one side while the new ones come in from the other, one after the other. The panel grows or shrinks along, and light runs over the bar. */
function turnPage(old, high, was, n, all) {
  const page = $('.steps .slides'), panel = $('#start'), bar = $('.steps .bar'); if (!page || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const side = n >= was ? 1 : -1, spring = 'cubic-bezier(.22,1.18,.36,1)', bits = el => [...el.children].flatMap(x => x.matches('.step-do') ? [...x.children] : [x]);
  if (old) {
    old.className = 'gone'; old.setAttribute('aria-hidden', 'true'); old.inert = true; for (const x of old.querySelectorAll('[id]')) x.removeAttribute('id'); page.append(old);
    bits(old).forEach((x, i) => x.animate([{}, { transform: `translateX(${-54 * side}px) scale(.97)`, opacity: 0 }], { duration: 190, delay: i * 16, easing: 'cubic-bezier(.5,0,.9,.5)', fill: 'both' })); setTimeout(() => old.remove(), 460);
  }
  bits(page).filter(x => x !== old).slice(0, 14).forEach((x, i) => x.animate([{ transform: `translateX(${64 * side}px) scale(.97)`, opacity: 0 }, { opacity: 1, offset: .5 }, {}], { duration: 560, delay: (old ? 150 : 40) + Math.min(i, 8) * 45, easing: spring, fill: 'backwards' }));
  const now = panel.offsetHeight; if (high && Math.abs(now - high) > 2) { panel.classList.add('grows'); panel.animate([{ height: high + 'px' }, { height: now + 'px' }], { duration: 420, easing: 'cubic-bezier(.3,.9,.3,1)' }).finished.catch(() => {}).then(() => panel.classList.remove('grows')); }
  $('i', bar).animate([{ transform: `scaleX(${was / all})` }, {}], { duration: 720, easing: spring }); const glint = document.createElement('em'); bar.append(glint); glint.animate([{ transform: 'translateX(-100%)' }, { transform: `translateX(${n / all * 100 - 100}%)` }], { duration: 900, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' }).finished.catch(() => {}).then(() => glint.remove());
  $('.step-at b').animate([{ transform: `translateY(${9 * side}px)`, opacity: 0 }, {}], { duration: 380, easing: spring });
}
async function stepsDone() { await sleep(900); if (now().rest && await askFor('Your map is ready', 'Clean your whole home now?', [['', 'Later'], ['now', 'Clean now', 'go']]) === 'now') ACT.everything(); else toast('Your map is ready'); }
function stepView(o) {
  const list = steps(), n = E.steps, [mode, q, about] = list[n - 1] || list[0], ok = ready() && !E.busy && !E.stale, stay = closed() || shut(), pair = mode === 'split' && live.home?.rooms.length > 1;
  const tile = (act, v, icon, text, more = '') => `<button class="tile" data-do="${act}" data-v="${v}"${more}>${icon}<span>${text}</span></button>`, tiles = (...l) => `<div class="tiles"${mode === 'split' ? ' role="radiogroup" aria-label="What to do"' : ''}>${l.filter(Boolean).join('')}</div>`, deg = way => `<i class="deg">${ic(way)}90°</i>`;
  const free = !E.held && !E.fresh && !E.list;                               // nothing is being placed: the large buttons that start something are there
  const pills = !mode ? tiles(tile('turn', 'left', deg('ccw'), 'Counterclockwise'), tile('turn', 'right', deg('cw'), 'Clockwise'))
    : mode === 'split' ? `${pair ? tiles(...[['split', 'cut', 'Divide'], ['join', 'join', 'Combine']].map(([m, icon, t]) => tile('st-mode', m, ic(icon), t, ` role="radio" aria-checked="${E.mode === m}"`))) : ''}${o.pills || ''}`
    : !free || mode === 'name' ? o.pills : mode === 'nogo' ? tiles(tile('ed-add', 'nogo', ic('nogo'), 'Add No-Go Zone'), tile('ed-add', 'wall', ic('wall'), 'Invisible Wall'), things_().length && tile('ed-list', '', ic('cable'), 'Around an item'))
    : tiles(mode === 'sill' ? tile('ed-add', 'sill', ic('sill'), 'Add Threshold') : tile('ed-list', '', ic('sofa'), 'Add Furniture'));
  const does = E.busy || (ok ? { split: 'Divide', join: 'Combine', name: 'Save the name' }[E.mode] || 'Save and go on' : n === list.length ? 'Done' : 'Next'), tip = E.say || E.busy || E.stale || stay || E.held || E.room !== null ? o.tip : '';
  return Object.assign(o, { name: 'steps', title: 'Your new map', tip, pills: '', rounds: free ? '' : o.rounds, panel: `<div class="steps${E.list || E.mode === 'name' && E.room !== null ? ' naming' : ''}"><div class="step-at"><b class="num">${n}/${list.length}</b><div class="bar"><i style="--p:${n / list.length}"></i></div></div><div class="slides"><h2>${q}</h2>${about ? `<p>${about}</p>` : ''}${pills && !stay ? `<div class="step-do">${pills}</div>` : ''}</div>
    <div class="pin-bar"><button class="btn big pc-only" data-do="st-back"${E.busy ? ' disabled' : ''}>${n > 1 ? 'Back' : 'Later'}</button><button class="btn go big" data-do="st-next"${E.busy ? ' disabled' : ''}>${does}</button></div></div>` });
}
Object.assign(ACT, {
  'st-mode': (el, m) => { E.dirty = false; setMode(m); tell(); }, 'st-back': () => closeTool(),
  'st-next': () => { if (E.busy) return; if (!ready() || E.stale) return toStep(E.steps + 1); E.on = !['split', 'join', 'name'].includes(E.mode); return commit(); }
});

/* ================ Saved maps ================ */
let F = null;                                       // the open window: { box, say, busy, name: the map being renamed, keep: choosing which map stays, picked }
const dated = sec => { const d = new Date(sec * 1000), y = d.getFullYear() !== new Date().getFullYear(); return `${d.toLocaleDateString('en', { day: 'numeric', month: 'long', ...(y && { year: 'numeric' }) })}, ${clock(d.getHours(), d.getMinutes())}`; };
export function openFloors() {
  if (F) return; const d = windowed('<div class="fl"></div>', 'Manage Maps'); d.classList.add('fl-win'); F = { box: $('.fl', d), d, say: null, busy: '', name: null, keep: false, picked: null, asked: false };
  d.addEventListener('close', () => { F = null; }); d.addEventListener('cancel', e => { if (F?.name !== null) { e.preventDefault(); F.name = null; drawFloors(); } }); drawFloors(); readFloors();
}
/** The same as a screen of its own, under Settings. Gives back what ends it. */
export function floorsIn(el) {
  el.innerHTML = '<div class="sheet-page ds"><section class="fl"></section></div>'; const mine = F = { box: $('.fl', el), d: { close() {} }, page: true, say: null, busy: '', name: null, keep: false, picked: null, asked: false };
  if (live.snap && !bare.on) { drawFloors(); readFloors(); } else F.box.innerHTML = `<p class="soft">${bare.on ? 'The maps your vacuum keeps show here once one is paired.' : ''}</p>`; return () => { if (F === mine) F = null; };
}
function readFloors() { const at = F; if (!at) return; at.asked = false; call('fetchFloorMaps').catch(() => {}).then(() => { at.asked = true; if (F === at) drawFloors(); }); }
on('vac', () => { if (F) drawFloors(); });
/* Why nothing can be changed here now, or '' */
function floorsClosed() {
  const v = now(), n = name(); if (v.key === 'asking') return `Asking ${n}…`; if (['link', 'offline'].includes(v.key)) return `${n} isn't answering right now. This is what it said last.`;
  return ACTIVE_STATES.has(live.snap.status.state) || live.snap.status.inCleaning > 0 ? `${n} is busy. You can change its maps when it's back on its dock.` : '';
}
/* Does one thing with the maps. The window stays open and says how it went. */
async function doMaps(busy, action, args, done, close = false) {
  if (!F || F.busy) return; if (E.dirty) { F.say = { text: 'You have changes on the map that are not saved. Save or cancel them first.', bad: true }; return drawFloors(); }
  const at = F; Object.assign(at, { busy, say: null, name: null, keep: false }); drawFloors(); let bad = '';
  try { await call(action, args); } catch (e) { bad = why(e); }
  at.busy = ''; if (F !== at) return toast(bad || done, !!bad); if (!bad && close) { at.d.close(); return toast(done); }
  at.say = { text: bad || done, bad: !!bad }; drawFloors();
}
function renameMap() { const to = $('#fl-name').value.trim(), f = live.snap.floorMaps.find(x => x.mapFlag === F.name); if (!f || mapNameBlocker(to)) return; if (to === f.name) { F.name = null; return drawFloors(); } doMaps('Saving…', 'renameFloorMap', { mapFlag: f.mapFlag, name: to }, 'Renamed'); }
const nameNote = v => !v.trim() ? '' : mapNameBlocker(v) ? 'Only plain letters, numbers and signs. Letters like é or ü are not possible.' : '';
document.addEventListener('input', e => { if (e.target.id !== 'fl-name') return; const t = nameNote(e.target.value), p = $('#fl-bad'); p.hidden = !t; p.textContent = t; $('#fl-ok').disabled = !!mapNameBlocker(e.target.value); });
function drawFloors() {
  const s = live.snap; if (!F) return; const head = F.page ? '' : title('Manage Maps'); if (!s) return void put(F.box, head + line(`Asking ${name()}…`)); if (F.name !== null && $('#fl-name', F.box)) return;   // someone is typing
  const n = name(), no = floorsClosed(), off = !!(no || F.busy), maps = s.floorMaps, multi = multiLevelEnabled(s.status), smart = s.status.switchMapMode, room_ = maps.length < (s.maxFloorMaps ?? 1) && !(multi === false && maps.length);
  const row = f => {
    const here = f.mapFlag === s.currentFloorFlag && !s.unsavedMap, v = f.mapFlag;
    if (F.name === v) return `<li><form id="fl-form" class="ed-name"><label class="field"><span>Name of this map</span><input id="fl-name" value="${esc(f.name)}" maxlength="40" autocomplete="off" enterkeyhint="done" aria-describedby="fl-bad"></label><button class="btn go" id="fl-ok">Rename</button><button type="button" class="btn" data-do="fl-stop">Cancel</button><p class="say bad" id="fl-bad" hidden></p></form></li>`;
    const facts = [here ? '<b class="good">In use</b>' : '', f.savedAt ? 'Saved ' + esc(dated(f.savedAt)) : '', f.backupAt ? 'Copy from ' + esc(dated(f.backupAt)) : ''].filter(Boolean).join('<span aria-hidden="true"> · </span>');
    const link = (act, t, label, look = '') => `<button class="ed-link ${look}" data-do="${act}" data-v="${v}" aria-label="${esc(label)}"${off ? ' disabled' : ''}>${t}</button>`;
    return `<li><div class="fl-one"><div><b>${esc(f.name)}</b><small class="num">${facts}</small></div>${!here && (maps.length > 1 || s.unsavedMap) ? b('fl-use', 'Use this map', '', v, off) : ''}</div>
      <div class="fl-acts">${link('fl-name', 'Rename', 'Rename ' + f.name)}${link('fl-copy', f.backupAt ? 'Keep a new copy' : 'Keep a copy', 'Keep a copy of ' + f.name)}${f.backupAt && here ? link('fl-back', 'Go back to the copy', 'Go back to the copy of ' + f.name) : ''}${link('fl-gone', 'Delete', 'Delete ' + f.name, 'bad')}</div></li>`;
  };
  const set = (act, on_, t, why_, dis) => `<div class="set"><div><b>${t}</b><small>${why_}</small></div>${sw(act, on_, t, '', off || dis)}</div>`;
  put(F.box, head + (F.busy ? `<p class="fl-say" role="status">${esc(F.busy)}</p>` : F.say ? `<p class="fl-say ${F.say.bad ? 'bad' : 'good'}" role="status">${esc(F.say.text)}</p>` : no ? `<p class="fl-say">${esc(no)}</p>` : '')
    + (s.unsavedMap ? `<div class="fl-new"><h3>A new map isn't saved yet</h3><p>Save it, or ${esc(n)} can lose it.</p>${b('fl-save', 'Save the new map', 'go', '', off)}</div>` : '')
    + (!s.floorMapsLoaded ? line(F.asked ? `${n} didn't say which maps it keeps.` : `Asking ${n} which maps it keeps…`) + (F.asked ? b('fl-ask', 'Ask again') : '')
      : maps.length ? `<ul class="fl-list">${maps.map(row).join('')}</ul>`
      : mapSavingEnabled(s.status) === false ? `<div class="fl-new"><h3>${esc(n)} doesn't keep maps yet</h3><p>Without a kept map there are no rooms to choose from.</p>${b('fl-on', 'Keep maps', 'go', '', off)}</div>` : s.unsavedMap ? '' : line(`${n} has no saved map yet.`))
    + (F.keep ? `<div class="fl-new"><h3>Which map should stay?</h3><p>The others are deleted for good, with their rooms and no-go zones.</p><div class="ed-wrap">${opts('fl-pick', maps.map(f => [f.mapFlag, f.name]), F.picked, 'The map that stays')}</div><div class="two">${b('fl-stop', 'Cancel')}${b('fl-only', 'Delete the others', 'go danger', '', F.picked === null || off)}</div></div>` : '')
    + (F.page && maps.length && canSteps() ? `<div class="set"><div><b>Set up this map</b><small>${big(howMany())} short steps: ${and(['rooms', 'names', 'zones', ...extra()])}.</small></div><a class="btn" href="#map/steps">Start</a></div>` : '')
    + (multi === undefined || !s.floorMapsLoaded ? '' : set('fl-multi', multi, 'More than one floor', 'It keeps a map for each floor.')) + (multi && smart !== undefined ? set('fl-smart', smart === SWITCH_MAP_MODE_SMART, 'Recognize the floor by itself', smart === SWITCH_MAP_MODE_SMART ? 'It finds the right map when you carry it to another floor.' : 'You pick the map here when you carry it to another floor.') : '')
    + (s.floorMapsLoaded && !s.unsavedMap ? room_ ? `<div class="set"><div><b>${maps.length ? 'Map another floor' : 'Make a map'}</b><small>${maps.length ? `Carry ${esc(n)} there first. ` : ''}Open all doors, it drives through every room once.</small></div>${b('fl-make', 'Start', '', '', off)}</div>`
      : `<p class="say fl-foot">${esc(multi === false && maps.length ? `To map another floor, turn on More than one floor. To start over, delete ${maps[0].name} first.` : `${n} can keep ${s.maxFloorMaps ?? 1} ${(s.maxFloorMaps ?? 1) === 1 ? 'map' : 'maps'}. Delete one to make a new one.`)}</p>` : '')
    + (F.page ? '' : '<div class="fl-end"><button class="btn" data-close>Close</button></div>'));
}
const mapOf = v => live.snap.floorMaps.find(f => f.mapFlag === +v);
Object.assign(ACT, {
  'fl-ask': () => { readFloors(); drawFloors(); }, 'fl-stop': () => { F.name = null; F.keep = false; drawnAgain(); }, 'fl-save': () => doMaps('Saving the map…', 'saveNewMap', {}, 'Map saved'), 'fl-on': () => doMaps('Turning it on…', 'enableMapSaving', {}, `${name()} keeps its maps from now on`),
  'fl-use': (el, v) => doMaps('Changing the map…', 'switchFloor', { mapFlag: +v }, `${mapOf(v)?.name} is in use now`),
  'fl-name': (el, v) => { F.name = +v; F.say = null; drawnAgain(); const i = $('#fl-name'); i?.focus(); i?.select(); },
  async 'fl-copy'(el, v) { const f = mapOf(v); if (f.backupAt && !await ask('Replace the copy?', `${name()} keeps one copy of each map. The copy of ${f.name} from ${dated(f.backupAt)} is replaced with the map as it is now.`, 'Replace it')) return; doMaps('Making a copy…', 'backupFloorMap', { mapFlag: f.mapFlag }, `Copy of ${f.name} kept`); },
  async 'fl-back'(el, v) { const f = mapOf(v); if (await ask(`Go back to the copy of ${f.name}?`, `The map becomes what it was on ${dated(f.backupAt)}. Rooms, zones and walls you changed since then are lost.`, 'Go back to it', true)) doMaps('Going back to the copy…', 'restoreFloorMapBackup', { mapFlag: f.mapFlag }, `${f.name} is back to its copy`); },
  async 'fl-gone'(el, v) { const f = mapOf(v); if (await ask(`Delete ${f.name}?`, `${name()} forgets this map with its rooms, room names, floor types, no-go zones, walls and its copy. Cleans planned for its rooms stop working. This can't be undone.`, 'Delete the map', true)) doMaps('Deleting…', 'deleteFloorMap', { mapFlag: f.mapFlag }, `${f.name} is deleted`); },
  async 'fl-make'() { const n = name(); if (await ask('Make a new map?', `${n} drives through your home once and doesn't clean on that trip. Open all doors and pick up cables first.`, 'Start')) doMaps('Starting…', 'startMapping', {}, `${n} is on its way`, true); },
  'fl-multi'() { const s = live.snap, on_ = multiLevelEnabled(s.status); if (!on_) return doMaps('Turning it on…', 'setMultiLevel', { enabled: true, keepMapFlag: null }, 'It can keep more than one floor now'); if (s.floorMaps.length > 1) { F.keep = true; F.picked = null; F.say = null; return drawnAgain(); } doMaps('Turning it off…', 'setMultiLevel', { enabled: false, keepMapFlag: null }, 'It keeps one floor now'); },
  'fl-pick': (el, v) => { F.picked = +v; drawnAgain(); }, async 'fl-only'() { const f = mapOf(F.picked); if (f && await ask(`Keep only ${f.name}?`, `All other maps are deleted, with their rooms, no-go zones and copies. This can't be undone.`, 'Delete the others', true)) doMaps('Deleting the others…', 'setMultiLevel', { enabled: false, keepMapFlag: f.mapFlag }, `Only ${f.name} is left`); },
  'fl-smart': () => { const on_ = live.snap.status.switchMapMode === SWITCH_MAP_MODE_SMART; doMaps('Saving…', 'setSmartMapSwitching', { smart: !on_ }, 'Saved'); }
});
/* Draws the window again even when a name was being typed. */
function drawnAgain() { if (F) { drawn.delete(F.box); $('#fl-name', F.box)?.remove(); drawFloors(); } }

/* ================ What it steered around ================ */
const THING = { 0: 'Cable', 1: 'Pet mess', 2: 'Shoes', 3: 'Foot of a stand', 4: 'Foot of a stand', 5: 'Power strip', 9: 'Bathroom scale', 10: 'Cloth', 25: 'Dustpan', 26: 'Furniture it can get stuck on', 27: 'Furniture it can get stuck on', 34: 'Cloth', 48: 'Cable', 49: 'Pet', 50: 'Pet', 51: 'Ball of cloth or paper', 54: 'Standing mirror', 65: 'Plant', 66: 'Ball of cloth or paper', 67: 'Clothes hanger', 69: 'Plastic bag', 70: 'Shopping bag', 81: 'Card' };
export const dots = () => live.home && live.map ? live.map.obstacles.map(o => ({ x: o.x, y: o.y, type: o.type, p: live.home.toUnits(o.x, o.y), label: THING[o.type] || (obstacleType(o.type).name === 'Obstacle' ? 'Something in the way' : obstacleType(o.type).name), photoId: o.photoId, ignored: o.ignored, sure: confidencePercent(o) })) : [];
export function openDot(dot) {
  askPhotos();
  const n = name(), d = windowed(`${title(dot.label)}<p>${esc(dot.ignored ? `You told ${n} to ignore this, so it doesn't steer around it.` : dot.old ? `${n} saw this before its last clean. It hasn't been there again since.` : `${n} saw this and steered around it.`)}${dot.sure !== null ? ` It's ${dot.sure}% sure what it is.` : ''}</p><div class="dot-pic" role="status">${esc(dot.photoId ? `Getting the photo from ${n}…` : photosAre() === false ? 'Photos are off. You can turn them on under Settings.' : `${n} kept no photo of it.`)}</div><div class="fl-end">${tool.name !== 'drive' && dot.n && canEdit() !== false && !closed() && !fixed() ? `<button class="btn go" data-do="zn-keep" data-v="${dot.n}">Keep away from it</button>` : ''}<button class="btn" data-close>Close</button></div>`, dot.label);
  d.classList.add('dot-win'); if (!dot.photoId) return; const box = $('.dot-pic', d);
  call('fetchObstaclePhoto', { photoId: dot.photoId }).then(pic => {
    const img = new Image(); img.alt = `Photo of what ${n} saw`; img.onerror = () => { box.textContent = "This photo can't be shown."; };
    img.onload = () => { box.replaceChildren(img); const q = pic.box, w = img.naturalWidth, h = img.naturalHeight; if (!q || !w) return; const i = document.createElement('i'); i.style.cssText = `left:${q.left / w * 100}%;top:${q.top / h * 100}%;width:${(q.right - q.left) / w * 100}%;height:${(q.bottom - q.top) / h * 100}%`; box.append(i); };
    img.src = pic.dataUrl;
  }).catch(e => { box.textContent = e.message; });
}
