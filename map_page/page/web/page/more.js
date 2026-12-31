/* More options: what comes up over the choices on Clean. These are settings of the vacuum itself, which keeps them for every clean until someone changes them.
   They are the same ones as in Settings and Dock, saved by the same code. */
import { ACT, TAB, bare, esc } from './kit.js';
import { live } from './live.js';
import { need, option, setOption, shown, told, waiting, washing } from './dock.js';
import { acts, carpetWays } from './settings.js';
import { track } from './picks.js';

const NEEDS = ['fetchDockSettings', 'fetchFeatures', 'fetchRobotSettings'];
/** Asks for what isn't known yet. again: also for what is, because someone is about to look at it. */
export const askMore = (again = false) => { if (live.snap && !bare.on) need(again ? NEEDS : NEEDS.filter(a => !told(a)), 15e3); };
const has = id => option(id) !== null, now = id => bare.on ? null : shown(id, option(id));

/** The rows, only of what this vacuum has */
export function moreRows() {
  const carpet = carpetWays(), wash = washing(), timed = /^\d/.test(wash?.is || '');
  return [carpet && track('x', 'carpet', 'Carpets', carpet.list, carpet.is),
    wash && track('x', 'every', 'Mop Wash Frequency', [...(wash.smart ? [['smart', 'Smart']] : []), ['room', 'By Room'], ['time', 'By Time']], timed ? 'time' : wash.is) + (timed ? track('x', 'minutes', 'Time between washes', wash.times.map(m => [m, m + ' min']), wash.is) : ''),
    has('clean_fluid_delivery') && track('x', 'fluid', 'Cleaning Solution Filling', [[0, 'None'], [1, 'Standard'], [3, 'High Volume']], now('clean_fluid_delivery')),
    has('mop_again') && track('x', 'again', 'Automatic Re-Mopping', [[0, 'Off'], [1, 'On']], now('mop_again'))].filter(Boolean).join('');
}
/** Is it still to say what it has? A vacuum without any of these answers too, just with no. */
export const moreAsks = () => bare.on || waiting(NEEDS) || !NEEDS.some(told);
/** What is in there, in a few words */
export const moreNames = () => { const l = [carpetWays() && 'carpets', washing() && 'mop washing', has('clean_fluid_delivery') && 'cleaning fluid'].filter(Boolean).join(', ') || 'routines and more'; return esc(l[0].toUpperCase() + l.slice(1)); };

const of = (where, k) => (el, v) => (where === 'dock' ? TAB.dock.acts : acts)[k](el, v);
Object.assign(ACT, { xcarpet: of('settings', 'carpet'), xevery: of('dock', 'every'), xminutes: of('dock', 'minutes'), xfluid: of('dock', 'fluid'), xagain: (el, v) => setOption('mop_again', +v) });
