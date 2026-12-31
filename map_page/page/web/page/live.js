/* The live connection: what the vacuum says, and how to ask it something. Every screen reads from `live` and hears changes through on(). */
import { homeOf } from './home.js';
import { openMap, applyStep } from './step.js';
import { keep, toast, bare, tab, go } from './kit.js';
import { BLANK } from './blank.js';

export const live = {
  connected: false,     // this page has a connection to the VacMITM server
  heardAt: 0,           // when the last message came in
  app: null,            // AppState, see shared/api.ts
  devices: null,        // every vacuum on the server, or null while that isn't known yet
  devicesError: null,
  duid: null,           // the vacuum this page shows
  snap: null,           // VacuumSnapshot: status, settings, history, parts … see shared/api.ts
  map: null,            // ParsedMap, see shared/map.ts
  home: null,           // the same map as outlines, see home.js
  own: null,            // what our own server part keeps: { job, plans, saved, other, pace, last }, see server/vacmitm.ts
  course: null,         // how the running clean is going: rooms done and to do, seconds left, see Course in server/vacmitm.ts
};
export const name = () => live.snap?.name || live.devices?.find(d => d.duid === live.duid)?.name || 'Your vacuum';
/** The name in the middle of a sentence */
export const named = () => bare.on ? 'your vacuum' : name();

const ears = {};        // 'vac' | 'map' | 'own' | 'app' | 'devices' | 'link' | 'alert'
export const on = (what, f) => { for (const w of what.split(' ')) (ears[w] ??= []).push(f); };
const tell = (what, x) => (ears[what] || []).forEach(f => f(x, what));

/* ---- Asking ---- */
async function answer(res) {
  let body = null; try { body = await res.json(); } catch { /* not JSON: handled below */ }
  if (res.status === 401) top.location.reload();                                // signed out of the dashboard
  if (!res.ok || !body || body.ok === false) throw Object.assign(new Error(plain(body?.error || '')), { raw: body?.error, status: res.status });
  return body.result;
}
/* What went wrong, in words a person can use. The technical text stays in the error's `raw`. */
function plain(raw) {
  if (/refused/.test(raw)) return /-10007|busy/i.test(raw) ? `${name()} is busy with something else right now` : `${name()} said no to that`;
  if (/didn't answer/i.test(raw)) return `No answer yet. ${name()} may still do it.`;
  if (/doesn't support/i.test(raw)) return `${name()} can't do that`;
  return raw ? raw.replace(/^The robot\b/, name()).replace(/\bthe robot\b/g, name()) : "That didn't go through. Your server isn't answering.";
}
const send = async (path, body) => { let res; try { res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error(plain('')); } return answer(res); };
export const post = (path, body = {}) => send(path, body);
/** call('setVolume', { volume: 60 }): one action by name. The names are in server/vacuumCalls.ts and server/vacmitm.ts. Throws an Error with a plain message. */
export const call = (action, args = {}, duid = live.duid) => send(`api/vacuums/${encodeURIComponent(duid)}/call`, { name: action, args });

/** Runs an action behind a button: the button says what is happening, a problem is told in words. Resolves to true or false.
    ask('pause', {}, { el, wait: 'Pausing…', done: 'Saved' }) */
export async function run(action, args = {}, { el, wait, done } = {}) {
  const was = el?.innerHTML; if (el) { el.disabled = true; el.setAttribute('aria-busy', 'true'); if (wait) el.textContent = wait; }
  try { await (typeof action === 'function' ? action() : call(action, args)); if (done) toast(done); return true; }
  catch (e) { toast(e.message, true); return false; }
  finally { if (el?.isConnected) { el.disabled = false; el.removeAttribute('aria-busy'); if (wait) el.innerHTML = was; } }
}

/* ---- Maps ---- */
export { openMap };

/* ---- The connection ---- */
let socket = null, wait = 1000;
const say = m => { if (socket?.readyState === 1) socket.send(JSON.stringify(m)); };
export function choose(duid) {
  if (duid === live.duid) return; if (live.duid) say({ t: 'unwatch', duid: live.duid });
  bare.on = false; Object.assign(live, { duid, snap: null, map: null, home: null, own: null, course: null }); keep.set('vacuum', duid); if (duid) { say({ t: 'watch', duid, steps: true }); own(); } tell('devices');
}
const own = () => { const duid = live.duid; call('own').then(o => { if (duid === live.duid) { live.own = o; tell('own'); } }).catch(() => setTimeout(() => { if (duid === live.duid && !live.own) own(); }, 5000)); };
let looking = 0;
/* No vacuum on this server yet: the screens open anyway, see blank.js. Once one is paired they are drawn anew. */
function nobody(was) {
  clearInterval(looking); if (!live.duid) looking = setInterval(() => { if (live.connected && !document.hidden) post('api/devices/refresh').catch(() => {}); }, 20000); // so a vacuum that was just paired shows up by itself
  bare.on = !live.duid && !!live.devices && !live.devicesError && !live.app?.sessionProblem;
  document.body.toggleAttribute('data-bare', bare.on); if (!live.duid) live.snap = bare.on ? BLANK : null; if (was !== bare.on && tab) go(tab);
}
/* While it cleans a map comes every two seconds, mostly for its place. The outlines of the rooms take some work, so they're only drawn anew when the floor
   changed, and while it only grows a little here and there, every few seconds. */
let floor = false, shape = '', builtAt = 0;                                       // floor: squares changed since the outlines were drawn
function homeNow(map, changed) {
  const s = JSON.stringify([map.width, map.height, map.pixelOffsetLeft, map.pixelOffsetTop, map.rooms, map.segmentMaterials, map.eraserZones]); floor ||= changed;
  if (live.home && s === shape && (!floor || Date.now() - builtAt < 6000)) return live.home;
  floor = false; shape = s; builtAt = Date.now(); return homeOf(map);
}
function hear(m) {
  live.heardAt = Date.now(); const was = bare.on;
  if (m.t === 'app') { live.app = m.state; nobody(was); tell('app'); }
  else if (m.t === 'devices') {
    if (m.refreshing && !m.devices.length) return;                               // it's only asking again, so what's on the screen stays
    live.devices = m.devices; live.devicesError = m.error; const ready = m.devices.filter(d => d.paired && !d.unpaired);
    if (!ready.some(d => d.duid === live.duid)) choose((ready.find(d => d.duid === keep.get('vacuum')) || ready[0])?.duid ?? null);
    nobody(was); tell('devices');
  }
  else if (m.t === 'vac' && m.snapshot.duid === live.duid) { live.snap = m.snapshot; tell('vac'); }
  else if (m.t === 'map' && m.duid === live.duid) { live.map = m.map ? openMap(m.map) : null; live.home = live.map ? homeNow(live.map, true) : null; tell('map'); }
  else if (m.t === 'step' && m.duid === live.duid && live.map) { live.map = applyStep(live.map, m); live.home = homeNow(live.map, m.cells.length > 0); tell('map'); }
  else if (m.t === 'own' && m.duid === live.duid) { live.own = m.own; tell('own'); }
  else if (m.t === 'alert') tell('alert', m.alert);
}
export function connect() {
  const url = new URL('ws', location.href); url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'; url.hash = '';
  const ws = socket = new WebSocket(url);
  ws.onopen = () => { wait = 1000; live.connected = true; if (opened++) newer(); if (live.duid) { say({ t: 'watch', duid: live.duid, steps: true }); own(); } tell('link'); };
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } hear(m); };
  ws.onclose = () => { if (socket !== ws) return; live.connected = false; tell('link'); clearTimeout(again); again = setTimeout(connect, wait); wait = Math.min(wait * 2, 10000); };
}
let again, opened = 0;
/* The connection was gone for a moment, maybe for an update. If the server hands out a newer page now, it's loaded as soon as nobody is in the middle of something. */
async function newer() {
  const mine = document.querySelector('script[type=module][src]')?.getAttribute('src'), page = await fetch(location.pathname, { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '');
  if (!mine || !page.includes('type="module"') || page.includes(mine)) return;
  const swap = () => { if (document.hidden) location.reload(); };
  document.addEventListener('visibilitychange', swap); swap();
}
/** Tries right away instead of waiting for the next try. */
export function reconnect() { clearTimeout(again); if (!live.connected) { if (socket) socket.onclose = null; socket?.close(); connect(); } else post('api/mqtt/retry').catch(() => {}); }
