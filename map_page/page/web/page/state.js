/* What the vacuum is doing, worked out in one place. The headline, the picture, the colors and the buttons all come from the one answer of now().
   Checked from the top: no connection first, then problems, then work, then rest. Nothing is guessed: what isn't known is left out. */
import { State as S, CLEANING_STATES, describeError } from '../../shared/codes.ts';
import { TO_EMPTY } from '../../shared/docks.ts';
import { live, name } from './live.js';
import { bare, clock, long, m2, when } from './kit.js';

/* Problems in plain words: what it is, then what to do, one step per line. {n} is the vacuum's name. */
const STUCK = ['{n} is stuck', ['Lift it onto open floor.', 'Pull anything out of the wheels.']], SIDE = ['The side brush is jammed', ['Turn it over.', 'Pull hair off the small spinning brush.']], BUMPER = ['The front bumper is stuck', ['Tap the bumper a few times.', 'Remove anything caught behind it.']];
const EYE = ["It can't see the room", ['Wipe the round sensor on top with a dry cloth.', "Check that nothing presses on it."]], MOP = ['The mop is jammed or came off', ['Remove what is caught in it.', 'Press the mop back on.']], CARPET = ["It's stuck on a carpet", ['Lift it onto hard floor.']];
const TRAY = ["The dock's washing tray needs cleaning", ['Take the tray out and rinse it.', 'Clear the drain underneath.']], DIRTY = ['The dirty water tank needs you', ["It's full or open: empty it and rinse it.", 'Close the lid and push it back in.']], POWER = ["It isn't charging", ['Check that the dock is plugged in.', 'Wipe the metal contacts on the dock and on the vacuum.']], DOCK = ["It can't find its dock", ['Clear the space in front of the dock.']], BIN = ['The dustbin is missing', ['Put the dustbin and its filter back until they click.']];
const PROBLEM = {
  7: STUCK, 8: STUCK, 59: STUCK, 141: STUCK, 143: STUCK, 5: ['The main brush is jammed', ['Turn it over and take the brush out.', 'Pull off hair and string.']], 6: SIDE, 17: SIDE, 154: SIDE, 2: BUMPER, 21: BUMPER,
  3: ['A wheel is off the ground', ['Set it on flat floor, away from steps and cables.']], 4: ["It thinks it's at a drop", ['Move it away from stairs.', 'Wipe the small sensors underneath with a dry cloth.']], 1: EYE, 61: EYE, 98: EYE, 9: BIN, 32: BIN,
  10: ['The filter is damp or clogged', ['Tap the filter clean.', 'If it is damp, let it dry fully first.']], 12: ['The battery is too low', ['Put it on the dock and let it charge.']], 13: POWER, 19: POWER, 22: DOCK, 23: DOCK,
  24: ["It's standing in a no-go zone", ["If it's still in there, first make the zone smaller with No-go, or steer it out with Remote. Both are on Clean, at the map."]], 27: MOP, 54: MOP, 56: MOP, 28: CARPET, 29: CARPET,
  38: ['The clean water tank needs you', ["It's empty, or not all the way in: fill it.", 'Push it back in until it sits flat.']], 39: DIRTY, 44: DIRTY, 46: ['The dust bag is missing or loose', ['Open the dock and push the bag in all the way.', 'Close the lid.']],
  34: ["The dock can't suck the dust out", ["Check that the bag isn't full.", 'Check that nothing blocks the opening.']], 52: TRAY, 53: TRAY, 55: TRAY, 99: TRAY
};
/** [headline, [step, …]] for a problem code */
export function problem(code) {
  const say = t => t.replaceAll('{n}', name()), known = PROBLEM[code]; if (known) return [say(known[0]), known[1].map(say)];
  const text = describeError(code);
  if (/^Internal error/.test(text)) return [name() + ' has a fault inside', ['Turn it off, wait 10 seconds, turn it on again.', "Don't use the reset button.", `If it comes back, note the code ${code}.`]];
  if (/^Dock error/.test(text)) return ['The dock has a fault', ['Unplug the dock, wait 10 seconds, plug it back in.', `If it comes back, note the code ${code}.`]];
  if (/^Error code/.test(text)) return [name() + ' reports a problem', [`This page doesn't know its code ${code}.`, 'Check the wheels, brushes and dock, then try again.']];
  return [text, ['Check that part, then try again.']];
}

const btn = (act, text, look = 'grow', wait = '') => ({ act, text, look, wait });
const PAUSE = btn('pause', 'Pause', 'go grow', 'Pausing…'), HOME = btn('home', 'Send home', 'grow', 'Sending…'), GO_ON = btn('resume', 'Continue', 'go grow', 'Starting…'), FIND = btn('find', 'Find it', '', 'Calling…'), END = btn('end', 'End', '', 'Ending…'), STOP = btn('stop', 'Stop', '', 'Stopping…'), END_LONG = btn('end', 'End the clean', 'grow', 'Ending…'), HALT = btn('stop', 'Stop here', 'grow', 'Stopping…');

/** Where the vacuum is, as a room name, or '' */
export const where = () => { const r = live.map?.robotMm; return r && live.home?.roomAt(...live.home.toUnits(r.x, r.y))?.name || ''; };
export const percent = () => { const c = live.course?.share, p = live.snap?.status.cleanPercent; return c > .005 ? Math.round(c * 100) : p > 0 ? Math.min(100, p) : null; };
/** How long this clean still takes: "About 20 min left", or ''. The vacuum works it out by size; once its rooms are known, they count with the time they took before. */
export const leftText = () => { const s = live.course?.left; if (s == null) return ''; const m = s / 60; return m < 1.5 ? 'Almost done' : `About ${long(m > 12 ? Math.round(m / 5) * 5 : m)} left`; };
/* Charging: how far it is, from how fast it charged before. Null until it knows. */
const fullIn = () => { const f = live.own?.fill, b = live.snap?.status.battery; if (!f?.slow || b == null || b >= 100) return null; return (Math.max(0, 80 - b) * f.slow + (100 - Math.max(80, b)) * (f.top || f.slow)) / 60; };
export const fullText = () => { const m = fullIn(); if (m === null) return ''; const at = new Date(Date.now() + m * 6e4); at.setMinutes(Math.round(at.getMinutes() / 5) * 5); return m < 4 ? 'Almost full' : `Full at about ${clock(at.getHours(), at.getMinutes())}`; };
/** It says it charges, but its battery hasn't gone up for a while: minutes, or 0. The first percent can take it ten minutes. */
const stuckFor = () => { const f = live.own?.fill, s = live.snap?.status; if (!f?.at || !s || s.battery >= 95 || s.battery !== f.battery) return 0; const m = (Date.now() - f.at) / 6e4; return m >= 20 ? m : 0; };
/** What this clean did until now: "12 m² in 14 min", or '' */
export const sofar = () => { const s = live.snap.status; return s.cleanArea > 0 && s.cleanTime > 0 ? `${m2(s.cleanArea / 1e6)} in ${long(s.cleanTime / 60)}` : ''; };
const dryLeft = s => s.remainingDryTimeSec > 0 ? `About ${s.remainingDryTimeSec > 5400 ? Math.round(s.remainingDryTimeSec / 3600) + '\u00a0hours' : long(s.remainingDryTimeSec / 60)} left` : '';

/* charge_status can say 1 in the middle of a room: a Qrevo Edge 3 Pro does. So where the state alone doesn't settle it, the place on the map does.
   Without a map, a vacuum that reports a problem counts as away from its dock: one button too many is better than none. */
const DOCKED = [S.CHARGING, S.CHARGING_ERROR, S.EMPTYING_BIN, S.WASHING_MOP, S.WASHING_MOP_ALT, S.DRYING_MOP, S.CHARGING_COMPLETE], AT_DOCK_MM = 600;
function atDock(code, s) {
  if (DOCKED.includes(code)) return true; if (s.chargeStatus !== 1) return false;
  const me = live.map?.robotMm, dock = live.map?.chargerMm; return me && dock ? Math.hypot(me.x - dock.x, me.y - dock.y) < AT_DOCK_MM : code !== S.ERROR;
}

/** { key, head, why, fix, tone, pic, buttons, rest, job, place, battery }
    rest: a new clean can be started. job: a clean is open, so its progress is shown. */
export function now() {
  const n = name(), snap = live.snap, s = snap?.status || {}, code = s.state, out = (key, head, why = '', more = {}) => ({ key, head, why, fix: [], tone: '', pic: 'offline', buttons: [], rest: false, job: false, battery: s.battery ?? null, open, ...more });
  const docked = atDock(code, s);
  const open = s.inCleaning !== undefined ? s.inCleaning > 0 : CLEANING_STATES.has(code) || code === S.PAUSED;
  const AGAIN = btn('again', 'Try again now', 'go grow', 'Trying…');
  if (bare.on) return out('none', n, "What it's doing shows here.", { rest: true });
  /* Nobody to talk to */
  if (!live.connected && live.heardAt) return out('link', "Can't reach your VacMITM server", `Trying again. Last update ${clock(new Date(live.heardAt).getHours(), new Date(live.heardAt).getMinutes())}.`, { tone: 'warn', buttons: [AGAIN] });
  if (live.app?.mqttStarted && !live.app.mqttConnected) return out('link', `Your server lost its link to ${n}`, 'Trying again.', { tone: 'warn', buttons: [AGAIN] });
  if (snap?.lastKnown || code === S.OFFLINE) {
    const k = snap.lastKnown, at = k?.offlineAt || k?.lastSeenAt, w = at && when(Date.parse(at)), room = where(), bat = k?.battery ?? s.battery;
    return out('offline', n + " isn't answering", [w && `Last answer ${w.day === 'today' ? '' : w.day + ' '}at ${w.time}`, room && `in ${room}`, bat != null && `battery ${bat}%`].filter(Boolean).join(', '), { tone: 'warn', battery: null, buttons: [btn('check', 'Check again', 'go grow', 'Asking…')],
      fix: ["Check that it's switched on.", 'Check that your Wi-Fi works near it.', 'Lights on but still nothing? Turn it off and on.'] });
  }
  if (code === undefined) return out('asking', live.connected && live.heardAt ? `Asking ${n} how it's doing` : 'Connecting…');
  if (code === S.UPDATING) return out('updating', 'Installing an update', 'Leave it on the dock.', { pic: 'updating' });
  /* It needs a person */
  const room = where(), done = [room && `In ${room}`, percent() !== null && `${percent()}% done`].filter(Boolean).join(', '), err = s.errorCode || 0, dock = s.dockErrorStatus || 0;
  if (err || code === S.ERROR || code === S.CHARGING_ERROR) {
    const [head, fix] = err ? problem(err) : code === S.CHARGING_ERROR ? problem(13) : [n + ' stopped and needs a look', ['Check the wheels, brushes and dustbin.']];
    if (docked) return out('trouble', head, open ? "The clean isn't finished yet." : '', { fix: open ? [...fix, 'Press Continue.'] : fix, tone: 'warn', pic: 'trouble', rest: !open, job: open, buttons: open ? [GO_ON, END] : [] });
    // Sending it home, going on and stopping always stay possible: the vacuum itself says no when it can't.
    return out('stuck', head, done || 'It stopped away from its dock.', { fix: [...fix, open ? 'Press Continue or Send home.' : 'Press Send home.'], tone: 'bad', pic: 'problem', job: open, rest: !open, away: true, buttons: [open ? GO_ON : btn('home', 'Send home', 'go grow', 'Sending…'), ...(open ? [HOME, END] : [STOP]), FIND] });
  }
  /* It works */
  const extra = dock ? problem(dock)[0] + '. Look when you can.' : '', add = t => [t, extra].filter(Boolean).join(' '), job = live.own?.job, here = live.map?.robotMm && live.home?.roomAt(...live.home.toUnits(live.map.robotMm.x, live.map.robotMm.y)), inJob = job?.target === 'all' || job?.rooms?.includes(here?.id), cleaning = { pic: 'cleaning', job: true, buttons: [PAUSE, HOME] };
  // What the vacuum says about its rooms counts more than where it stands: it drives through other rooms too.
  const c = live.course, first = c?.rooms && c.between ? live.own?.skip?.early?.id : null, told = c?.rooms ? live.home?.room[first ?? c.now]?.name : '', bound = c?.rooms && !told ? live.home?.room[c.going]?.name : '';
  if (CLEANING_STATES.has(code)) return out('cleaning', code === S.ZONED_CLEANING || job?.target === 'zones' ? job?.target === 'spot' ? 'Cleaning one spot' : 'Cleaning your area' : code === S.SPOT_CLEANING ? 'Cleaning one spot' : told ? 'Cleaning ' + told : bound ? `Going to ${bound}` : room && inJob ? 'Cleaning ' + room : job?.rooms?.length || job?.target === 'all' ? 'Cleaning' : room ? 'Cleaning ' + room : 'Cleaning', add(''), cleaning);
  // Paused with no clean open, like on its way home: there is nothing to continue, and Continue would start a whole new clean.
  if (code === S.PAUSED && !open) return out('still', 'Paused', add(docked ? '' : room ? `In ${room}, away from its dock.` : 'Away from its dock.'), { pic: docked ? 'docked' : 'paused', rest: true, away: !docked });
  if (code === S.PAUSED) return out('paused', 'Paused', add(done), { pic: docked ? 'docked' : 'paused', job: true, buttons: [GO_ON, HOME, END] });
  if (code === S.GOING_TO_WASH_MOP) return out('towash', s.backType === TO_EMPTY ? 'Going to empty its dust' : 'Going to wash the mop', add("The clean isn't finished yet."), { ...cleaning, pic: 'returning' });
  if (code === S.WASHING_MOP || code === S.WASHING_MOP_ALT) return out('washing', 'Washing the mop', add(open ? "The clean isn't finished yet." : ''), { pic: 'docked', job: open, buttons: [btn('stopwash', 'Stop washing', 'grow', 'Stopping…'), ...(open ? [END_LONG] : [])] });
  if (code === S.EMPTYING_BIN) return out('emptying', 'Emptying its dust into the dock', add("It's loud for a moment."), { pic: 'docked', job: open });
  if (code === S.RETURNING_HOME || code === S.DOCKING) return out('returning', 'Going home', add(open ? "The clean isn't finished yet." : sofar() ? 'Cleaned ' + sofar() : 'To its dock'), { pic: 'returning', job: open, buttons: [HALT, ...(open ? [END_LONG] : [])] });
  if (code === S.MAPPING) return out('mapping', 'Making a map', 'Leave the doors open. The map appears here as it drives.', { pic: 'cleaning', buttons: [btn('stop', 'Finish the map', 'go grow', 'Finishing…'), HOME] });
  if (code === S.GOING_TO_TARGET) return out('going', 'Going to the spot you picked', '', { pic: 'cleaning', buttons: [HALT, HOME] });
  if (code === S.REMOTE_CONTROL_ACTIVE || code === S.MANUAL_MODE) return out('driven', 'Driven by hand', "It isn't cleaning while someone drives it.", { pic: 'cleaning', buttons: [btn('home', 'Send home', 'go grow', 'Sending…')] });
  if (code === S.PATROLLING) return out('looking', 'Looking around with its camera', '', { pic: 'cleaning', buttons: [HOME] });
  const plain = { [S.IN_CALL]: 'A video call is open on it', [S.SETUP_MOP]: 'Putting its mops on', [S.TEARDOWN_MOP]: 'Taking its mops off', 43: 'Changing its mops', [S.STARTING]: 'Starting up', 41: 'Starting up', [S.SHUTTING_DOWN]: 'Turning off', [S.LOCKED]: 'Saving the map', [S.EGG_ATTACK]: 'Looking around' }[code];
  if (plain) return out('other', plain, add(''), { pic: docked ? 'docked' : 'paused' });
  /* It rests */
  const dry = s.dryStatus === 1 || code === S.DRYING_MOP, low = s.battery <= 20 && docked ? 'The battery is low, so it may stop to charge.' : '';
  const stuck = code === S.CHARGING && stuckFor();
  if (stuck) return out('slow', "The battery isn't going up", `It says it's charging, but it has been at ${s.battery}% for ${long(stuck)}.`, { tone: 'warn', pic: 'trouble', job: open, rest: !open, fix: ['Wipe the metal contacts on the dock and on the vacuum with a dry cloth.', 'Push it back onto the dock until it sits straight.', 'Check that the dock is plugged in.'], buttons: open ? [GO_ON, END_LONG] : [] });
  if (open && docked) return out('refill', 'Charging', "The clean isn't finished yet.", { pic: 'charging', job: true, buttons: [GO_ON, END_LONG] });
  if (dock && docked) { const [head, fix] = problem(dock); return out('dock', head, '', { fix, tone: 'warn', pic: 'trouble', rest: true }); }
  if (snap.unsavedMap && live.keptMap !== live.duid) return out('unsaved', "The new map isn't saved yet", 'Save it, or it can be lost.', { tone: 'warn', pic: docked ? 'docked' : 'paused', buttons: [btn('savemap', 'Save the map', 'go grow', 'Saving…'), btn('notnow', 'Not now', '')] });
  const last = live.own?.last, ago = last && when(last.at), lastly = last ? `Last clean ${ago.day} at ${ago.time}, ${m2(last.m2)} in ${long(last.min)}` : '';
  if (dry && docked) return out('drying', 'Drying the mop', [dryLeft(s), 'You can still start a clean.'].filter(Boolean).join('. '), { pic: 'charging', rest: true });
  if ([S.CHARGING, S.CHARGING_COMPLETE].includes(code) || docked) return code === S.CHARGING && s.battery < 100 ? out('charging', 'Charging', low, { pic: 'charging', rest: true }) : out('ready', 'Ready to clean', lastly, { pic: 'docked', rest: true });
  if ([S.IDLE, S.CHARGER_DISCONNECTED, S.NOT_CHARGING].includes(code)) return out('still', 'Standing still', room ? `In ${room}, away from its dock.` : 'Away from its dock.', { pic: 'paused', rest: true, away: true });
  return out('other', n + ' is busy', `It reports state ${code}, which this page doesn't know.`, { pic: docked ? 'docked' : 'paused', buttons: [HOME] });
}

/** The dock in one line: { text, warn } */
export function dockSays(v) {
  const s = live.snap?.status || {}; if (bare.on) return { text: '' }; if (['link', 'offline', 'asking'].includes(v.key)) return { text: "Can't ask the dock right now" };
  if (s.dockErrorStatus) return { text: v.key === 'dock' ? 'Needs you' : problem(s.dockErrorStatus)[0], warn: true };
  if (v.key === 'washing' || v.key === 'emptying') return { text: '' };                                       // the headline says it already
  if (s.dryStatus === 1 || s.state === S.DRYING_MOP) return { text: 'Drying the mop' + (dryLeft(s) ? ', ' + dryLeft(s).toLowerCase() : '') };
  return { text: s.dockErrorStatus === 0 ? 'No problems reported' : '' };
}
