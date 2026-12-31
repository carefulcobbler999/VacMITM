/* The page around this one (dashboard.html) has the menu, Home and the list of settings. This is the wire between the two.
   Both come from the same server, so they simply call each other: here window.vac, there window.vacShell. Opened on its own, this page goes to the one around it. */
import { TAB, ACT, tab, part, heard, drawn, bare, big, long, m2, when, GROUPS } from './kit.js';
import { live, on, name, call, choose } from './live.js';
import { desk } from './map.js';
import { unsaved, mayGo } from './edit.js';
import { nextText, begin, routines } from './schedule.js';
import { index as settings, screens } from './settings.js';
import { index as dockRows, due } from './dock.js';
import { onHere } from './alerts.js';
import { finishReasonLabel, shownAreaMm2 } from '../../shared/history.ts';

export const out = (() => { try { return window.parent !== window && window.parent.vacShell || null; } catch { return null; } })();
const here = () => tab + (part ? '/' + part : '');

/* ---- What Home needs to know. Told only when something in it changed. ---- */
function last() {
  const r = [...live.snap?.cleanHistory || []].sort((a, b) => b.beginEpoch - a.beginEpoch)[0], l = live.own?.last; if (!r) return l ? { text: `${big(when(l.at).day)}, ${m2(l.m2)} in ${long(l.min)}`, ok: l.end === 'ok', m2: m2(l.m2), min: long(l.min) } : null;
  const area = m2(shownAreaMm2(r) / 1e6), took = long(r.durationSeconds / 60); return { text: `${big(when(r.beginEpoch * 1000).day)}, ${area} in ${took}`, ok: finishReasonLabel(r) === 'Finished', m2: area, min: took };
}
const alerts = () => { const n = live.app?.notify; return !n ? '' : !n.enabled ? 'Off' : onHere() ? 'On for this device' : 'Off on this device'; };
const state = () => ({
  duid: live.duid, name: live.duid ? name() : '', known: !!live.snap && !bare.on && live.snap.status?.state !== undefined, many: (live.devices || []).filter(d => d.paired && !d.unpaired).length > 1, ...desk(),
  plan: big(nextText()), plans: live.own ? live.own.plans.length : null, last: last(), routines: routines(), parts: bare.on || !live.snap ? [] : due(), alerts: alerts(), has: screens(), map: live.snap?.floorMaps?.find(f => f.mapFlag === live.snap.currentFloorFlag)?.name || ''
});
let told = '';
function tell() { if (!out) return; const s = state(), t = JSON.stringify(s); if (t !== told) { told = t; out.home(s); } }

/* ---- What the page around this one asks for ---- */
let asked = '';
window.vac = {
  /** Shows a screen. It takes the place of the one before in the browser's list of pages, because the page around it keeps that list. */
  go(to) { if (here() !== to) location.replace(location.href.split('#')[0] + '#' + to); },   // the whole address: called from there, a short one would count from there
  /** on: someone looks at this page. narrow: the page around it is that of a phone. */
  seen(on, narrow) { document.body.toggleAttribute('data-away', !on); document.body.toggleAttribute('data-narrow', narrow); if (on) dispatchEvent(new Event('resize')); },
  act(what, v) { return what === 'routine' ? begin(v) : ACT[what]?.(null, v); },
  addRoutine() { TAB.schedule.acts.sadd(); },
  choose,
  unsaved, mayGo, state,
  /** Every setting this vacuum has: [{ text, small, group, to, also }]. also: other words someone may look for */
  settings: () => [...settings(), ...dockRows()],
  groups: GROUPS,
  /** Home was opened: what isn't told by itself is asked for, once. */
  ask() { if (!live.duid || !live.snap || asked === live.duid) return; asked = live.duid; for (const what of ['history', 'fetchDnd']) call(what).catch(() => {}); }
};
heard.push(() => { out?.at(here()); tell(); });
/* A link to another screen goes by the page around this one, so its menu, its address and the way back stay right. */
if (out) document.addEventListener('click', e => { const a = e.target.closest?.('a[href^="#"]'); if (!a || e.defaultPrevented || e.ctrlKey || e.metaKey) return; e.preventDefault(); out.open(a.getAttribute('href').slice(1)); });
drawn.push(tell); on('app own', () => setTimeout(tell));
export const ready = () => { document.body.toggleAttribute('data-framed', !!out); out?.ready(window.vac); };
