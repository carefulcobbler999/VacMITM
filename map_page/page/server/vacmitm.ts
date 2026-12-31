import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CleanRecord, ServerMessage, VacuumSnapshot } from '../shared/api.js';
import {
  ACTIVE_STATES, CLEANING_STATES, FanPower, MopRoute, State, WaterBoxMode, describeError, isCleanEfficiencySupported, isVacuumThenMopRepeatSupported,
  isCustomizeModeSet, isSmartModeSet, isVacuumThenMopSupported, newFeatureBit, type RoomCleanMode, type VacuumStatus,
} from '../shared/codes.js';
import { finishReasonLabel, isCruise, parseTimelinePage, shownAreaMm2, startTypeLabel, type CleanTimelineEvent } from '../shared/history.js';
import { cleansTray } from '../shared/docks.js';
import { MAX_PLUS, fastOf, isWater, maxPlusOf, routeOf, sameWater, waterCode, waterOf, wetOf, type Route, type Suction, type Type, type Water, type Wet } from '../shared/levels.js';
import { AREA, AREA_ZONE, type AreaKind } from '../shared/areas.js';
import { MAX_MAP_COORD_MM, type ParsedMap } from '../shared/map.js';
import type { App } from './app.js';
import { areaDone, guessOf, learnt, leftOf, middle, short, sizesOf, wayOf, type Took, type Way } from './course.js';
import { log } from './log.js';
import { Push } from './push.js';
import { sleep } from './util.js';
import * as C from './vacuum/commands.js';
import { RobotCommandError, UserError, describeError as describeProblem } from './vacuum/errors.js';
import { mergeStatus, parseStatus, type VacuumRepository } from './vacuum/repository.js';
import { TO_EMPTY } from '../shared/docks.js';
import { bool, int, intList, obj, str, zoneList, type Args } from './validate.js';

/*
 * VacMITM's own part of this server: it starts cleans and checks that they really start, keeps the planned and
 * saved cleans, and starts the planned ones on time, also when nobody has the page open.
 * Everything it keeps is in <dataDir>/vacmitm.json. LocalRock Web's own files don't know about it, except for two
 * small hooks: vacuumCalls.ts hands over our actions, index.ts starts the clock.
 */

// ---- What we keep ---------------------------------------------------------------------------

/** How to clean. first = vacuum everything first, then mop. The levels are in shared/levels.ts. */
export interface How { type: Type; first: boolean; suction: Suction; water: Water; route: Route; times: number }
export interface Zone { x1: number; y1: number; x2: number; y2: number }
export type By = 'page' | 'plan' | 'saved';
/** same: one way for everything. rooms: each room its own, as the vacuum keeps them. smart: it decides itself. */
export type PlanKind = 'same' | 'rooms' | 'smart';
export interface Job { target: 'all' | 'rooms' | 'zones' | 'spot'; rooms: number[]; zones: Zone[]; plan: PlanKind; how: How; per: Record<string, How>; name: string; by: By; startedAt: number }
/** What was last chosen on Clean, so every phone and computer shows the same. */
export interface Choice { plan: PlanKind; how: How }
/** A planned clean. at = minutes after midnight in its zone, days: 0 = Monday, no rooms = everything. plan: left out for 'same'. */
export interface Plan { id: string; at: number; days: number[]; rooms: number[]; plan?: PlanKind; how: How; on: boolean; skip: string[]; zone: string; mapFlag: number; ran: { at: number; ok: boolean; why: string } | null }
/** since: earlier times don't count, so saving a plan never starts it at once. done: the last date and time that is settled. */
export interface KeptPlan extends Plan { since: number; done: string }
export interface Saved { id: string; name: string; rooms: number[]; plan?: PlanKind; how: How; mapFlag: number }
/** A clean that another app planned. date is only there for one that runs once. */
export interface Other { id: string; kind: 'vacuum' | 'server'; at: number; days: number[]; on: boolean; rooms: number[] | null; once: boolean; date?: string }
export interface Last { at: number; min: number; m2: number; end: 'ok' | 'stop' | 'problem'; by: string }
/** Rooms it goes over again right after the clean that is running, with the settings it has then. times: how often it still goes over that room.
    since: when they were last picked. over: when the clean before them was over (ms), null while it still runs. */
export interface Again { rooms: { id: number; times: number }[]; mapFlag: number; since: number; over: number | null; skipped?: boolean }
/** What a person changed about the clean that is running. rooms: it leaves these out when it gets there. passed: left out already.
    early: a room it does first (at: when that was asked, in seconds). had: done that way, so it isn't cleaned a second time when its turn comes. */
export interface Skip { rooms: number[]; passed: number[]; had: number[]; early: { id: number; at: number } | null }
/** How the running clean is going, asked for by an open page. left: seconds. share: how much is done, 0 to 1. low: the battery won't last. between: it does an added area.
    rooms: false when this vacuum doesn't tell about its rooms. */
export interface Course { rooms: boolean; done: number[]; now: number | null; going: number | null; todo: number[]; between: boolean; left: number | null; share: number | null; low: boolean }
/** Charging. battery and since when it stands there (ms). slow and top: seconds for one percent, below 80% and above it, from how it charged before. */
export interface Fill { at: number; battery: number; slow: number | null; top: number | null }
/** Keeping the mops in the dock after a clean without mopping. worked: did they stay off the last time, null = not known yet. fails: how often in a row they didn't. */
export interface Mops { on: boolean; worked: boolean | null; fails: number }
/** planned: when the planned cleans really began (ms), newest last, so History can name them. mops: null for a vacuum that can't take its mops off by itself.
    mapped: it made a map, and nobody has looked at the steps that come after that. */
export interface Own { choice: Choice | null; mops: Mops | null; again: Again | null; skip: Skip | null; fill: Fill | null; job: Job | null; plans: Plan[]; saved: Saved[]; other: Other[]; pace: number | null; last: Last | null; planned: number[]; mapped: boolean }

/** One vacuum in the file. battery: what it had when our last clean began. took: how long each room takes. timed: the cleans that went into it. skips: when rooms were left out (ms). slow, top: the last seconds per percent, see Fill. began: our last clean, to know later which one in the history it was. repeat: how often app_start goes over it now. */
interface Kept { choice?: Choice | undefined; mops?: Mops | undefined; again?: Again | null | undefined; skip?: Skip | null | undefined; battery?: number | undefined; took?: Took | undefined; timed?: number[] | undefined; skips?: number[] | undefined; slow?: number[] | undefined; top?: number[] | undefined; job: Job | null; plans: KeptPlan[]; saved: Saved[]; pace: number | null; last: Last | null; began?: { at: number; by: By } | undefined; repeat?: number | undefined; planned?: number[] | undefined; mapping?: boolean | undefined; mapped?: number | undefined }

// ---- Checking what the page sends -----------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[\w-]{1,40}$/;
const DAY_MS = 86_400_000;
const MINUTE = 60_000;

function word<T extends string>(v: unknown, name: string, allowed: readonly T[], or?: T): T {
  if (v === undefined && or !== undefined) return or;
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new UserError(`Invalid ${name}`);
  return v as T;
}
const roomList = (v: unknown, least = 0) => [...new Set(intList(v ?? [], 'rooms', 0, 255, 64, least))];
const mapNumber = (v: unknown) => (v === undefined || v === null ? 0 : int(v, 'map', 0, 63));

function waterIn(v: unknown): Water {
  if (v === undefined) return 'medium';
  if (!isWater(v)) throw new UserError('Invalid water');
  return v;
}
/** Left out where it's the usual one, so what was kept before it existed stays the same. */
const planIn = (v: unknown): { plan?: PlanKind } => { const plan = word<PlanKind>(v, 'plan', ['same', 'rooms', 'smart'], 'same'); return plan === 'same' ? {} : { plan }; };

export function howOf(v: unknown): How {
  const h = obj(v ?? {}, 'cleaning mode');
  const type = word<Type>(h['type'], 'cleaning type', ['both', 'vac', 'mop'], 'both');
  return {
    type,
    first: type === 'both' && (h['first'] === undefined ? false : bool(h['first'], 'cleaning order')),
    suction: word<Suction>(h['suction'], 'suction', ['quiet', 'standard', 'strong', 'max', 'max+'], 'standard'),
    water: waterIn(h['water']),
    route: word<Route>(h['route'], 'route', ['fast', 'standard', 'deep', 'deep+'], 'standard'),
    times: h['times'] === undefined ? 1 : int(h['times'], 'number of times', 1, 3),
  };
}

function zoneOf(v: unknown): Zone {
  const z = obj(v, 'area');
  const side = (k: string) => int(z[k], 'area', 0, MAX_MAP_COORD_MM);
  const zone = { x1: side('x1'), y1: side('y1'), x2: side('x2'), y2: side('y2') };
  if (zone.x2 <= zone.x1 || zone.y2 <= zone.y1) throw new UserError('Invalid area');
  return zone;
}

/** One spot is always 1.5 by 1.5 m around its middle. */
export function spotOf(z: Zone): Zone {
  const x = Math.round((z.x1 + z.x2) / 2), y = Math.round((z.y1 + z.y2) / 2);
  return { x1: Math.max(0, x - 750), y1: Math.max(0, y - 750), x2: Math.min(MAX_MAP_COORD_MM, x + 750), y2: Math.min(MAX_MAP_COORD_MM, y + 750) };
}

export function jobOf(v: unknown): Job {
  const j = obj(v, 'clean');
  const target = word(j['target'], 'clean', ['all', 'rooms', 'zones', 'spot'] as const);
  const zones: Zone[] = [];
  if (target === 'zones' || target === 'spot') {
    const list = j['zones'];
    if (!Array.isArray(list) || list.length === 0 || list.length > (target === 'spot' ? 1 : 10)) throw new UserError(target === 'spot' ? 'Pick one spot' : 'Draw between 1 and 10 areas');
    for (const z of list) zones.push(target === 'spot' ? spotOf(zoneOf(z)) : zoneOf(z));
  }
  const plan = word(j['plan'], 'plan', ['same', 'rooms', 'smart'] as const, 'same');
  if (plan === 'rooms' && zones.length) throw new UserError('Settings for each room only work when you clean rooms');
  const per: Record<string, How> = {};
  if (plan === 'rooms') {
    const all = Object.entries(obj(j['per'] ?? {}, 'room settings'));
    if (all.length > 64) throw new UserError('Invalid room settings');
    for (const [id, how] of all) per[int(Number(id), 'room', 0, 255)] = howOf(how);
  }
  return {
    target, zones, plan, per, rooms: target === 'rooms' ? roomList(j['rooms'], 1) : [], how: howOf(j['how']),
    name: j['name'] === undefined || j['name'] === null ? '' : str(j['name'], 'name', 60, true).trim(), by: word<By>(j['by'], 'start', ['page', 'plan', 'saved'], 'page'), startedAt: 0,
  };
}

export function zoneName(v: unknown): string {
  const zone = str(v, 'time zone', 64);
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { throw new UserError('Invalid time zone'); }
  return zone;
}

const idOf = (v: unknown) => { const id = str(v, 'clean', 40); if (!ID.test(id)) throw new UserError('Invalid clean'); return id; };
const newId = () => randomUUID().slice(0, 8);
const dateOf = (v: unknown) => { const d = str(v, 'date', 10); if (!DATE.test(d) || Number.isNaN(Date.parse(d))) throw new UserError('Invalid date'); return d; };

/** A plan as the page sends it. What this server found out itself (ran, since, done) is never taken from the page. */
export function planOf(v: unknown): Omit<Plan, 'ran'> {
  const p = obj(v, 'planned clean');
  const skip = p['skip'] ?? [];
  if (!Array.isArray(skip) || skip.length > 60) throw new UserError('Invalid dates');
  return {
    id: p['id'] === undefined || p['id'] === null || p['id'] === '' ? newId() : idOf(p['id']),
    at: int(p['at'], 'time', 0, 1439), days: [...new Set(intList(p['days'], 'days', 0, 6, 7, 1))].sort((a, b) => a - b), rooms: roomList(p['rooms']), ...planIn(p['plan']), how: howOf(p['how']),
    on: p['on'] === undefined ? true : bool(p['on'], 'switch'), skip: [...new Set(skip.map(dateOf))].sort(), zone: zoneName(p['zone']), mapFlag: mapNumber(p['mapFlag']),
  };
}

export function savedOf(v: unknown): Saved {
  const s = obj(v, 'saved clean');
  return { id: s['id'] === undefined || s['id'] === null || s['id'] === '' ? newId() : idOf(s['id']), name: str(s['name'], 'name', 60).trim(), rooms: roomList(s['rooms']), ...planIn(s['plan']), how: howOf(s['how']), mapFlag: mapNumber(s['mapFlag']) };
}

// ---- The vacuum's numbers -------------------------------------------------------------------

const FAN: Record<Suction, number> = { quiet: FanPower.QUIET, standard: FanPower.BALANCED, strong: FanPower.TURBO, max: FanPower.MAX, 'max+': MAX_PLUS };
const WAY: Record<Route, number> = { fast: MopRoute.FAST, standard: MopRoute.STANDARD, deep: MopRoute.DEEP, 'deep+': MopRoute.DEEP_PLUS };

/** What this vacuum can do, from what it reports. The page works it out the same way, see web/page/how.js. */
export interface Can { skip: boolean; area: boolean; sheds: boolean; mop: boolean; route: boolean; wet: Wet; maxPlus: '' | 'vac' | 'all'; smart: boolean; first: boolean; firstTwice: boolean; efficiency: boolean; fast: boolean; roomTimes: boolean }
export function canDo(s: Pick<VacuumSnapshot, 'model' | 'status' | 'mopMode' | 'newFeatureSet' | 'supportsSmartPlan' | 'supportsWaterSlide'> & Partial<Pick<VacuumSnapshot, 'roomCleanModes'>>): Can {
  const bits = s.newFeatureSet, mop = s.status.waterBoxCustomMode !== undefined;
  return {
    // While it cleans: leave the room it's in, and do an area first. sheds: it takes its mops off by itself.
    skip: newFeatureBit(bits, 25), area: newFeatureBit(bits, 26), sheds: newFeatureBit(bits, 80),
    mop, route: mop && s.mopMode !== null, wet: wetOf(bits, s.supportsWaterSlide), maxPlus: maxPlusOf(s.model), smart: s.supportsSmartPlan || isSmartModeSet(s.status.fanPower, s.status.waterBoxCustomMode, s.mopMode),
    first: mop && isVacuumThenMopSupported(bits), firstTwice: isVacuumThenMopRepeatSupported(bits), efficiency: isCleanEfficiencySupported(bits), fast: fastOf(s),
    // Its table of rooms also says how often.
    roomTimes: newFeatureBit(bits, 51),
  };
}

export interface Codes { fan: number; water: number; mop: number }
/** What a vacuum can't do becomes the closest it can: Max+ while it mops becomes Max, for example. */
export function codesOf(h: How, can: Pick<Can, 'wet' | 'maxPlus' | 'efficiency' | 'fast'>): Codes {
  const plus = can.maxPlus === 'all' || (can.maxPlus === 'vac' && h.type === 'vac');
  return {
    fan: h.type === 'mop' ? FanPower.OFF : FAN[h.suction === 'max+' && !plus ? 'max' : h.suction],
    water: h.type === 'vac' ? WaterBoxMode.OFF : waterCode(h.water, can.wet), mop: WAY[routeOf(h.route, h, can)],
  };
}
/** The closest level that every vacuum with a mop has */
const plainWater = (code: number) => { const w = waterOf(code); return w === null ? code : waterCode(w, { slide: false, extreme: false }); };
export const SMART: Codes = { fan: FanPower.SMART, water: WaterBoxMode.SMART, mop: MopRoute.SMART };
export const PER_ROOM: Codes = { fan: FanPower.CUSTOM, water: WaterBoxMode.CUSTOM, mop: MopRoute.CUSTOM };

/** One line of the vacuum's table of rooms. How often, and vacuuming first, are only in there for vacuums that keep them. */
export function roomModeOf(segment: number, h: How, can: Pick<Can, 'wet' | 'maxPlus' | 'efficiency' | 'fast' | 'first' | 'firstTwice' | 'roomTimes'>): RoomCleanMode {
  const first = h.first && can.first, c = codesOf({ ...h, first }, can);
  return {
    segment, fanPower: c.fan, waterBoxMode: c.water, mopMode: c.mop,
    ...(can.roomTimes && { repeat: first && !can.firstTwice ? 1 : Math.min(2, h.times) }), ...(can.first && { seqType: first ? 1 : 0 }),
  };
}

// ---- May it start, and is it working? -------------------------------------------------------

/** Why a clean can't start now, in words. again: worth another try in a moment. */
export class NotNow extends UserError {
  constructor(message: string, readonly again: boolean) { super(message); }
}

/** The same reason, told afterwards: "The robot is already cleaning" becomes "The robot was already cleaning". */
export const told = (why: string) => why.replace(/ (right )?now$/, '').replace("isn't", "wasn't").replace("can't", "couldn't").replace('needs a hand first', 'needed a hand').replace(/^(The robot) is /, '$1 was ').replace(' has no link', ' had no link');

const REST = new Set<number>([State.CHARGER_DISCONNECTED, State.IDLE, State.CHARGING, State.NOT_CHARGING, State.DRYING_MOP, State.CHARGING_COMPLETE]);

export function whyNot(s: VacuumStatus): NotNow | null {
  const state = s.state;
  if (state === undefined || state === State.OFFLINE) return new NotNow("The robot isn't answering right now", true);
  if (state === State.UPDATING) return new NotNow('The robot is installing an update', false);
  if (state === State.MAPPING || s.inCleaning === 4) return new NotNow('The robot is making a map', false);
  if (state === State.PAUSED) return new NotNow('The robot is paused in the middle of a clean', false);
  if ((s.inCleaning ?? 0) !== 0 || CLEANING_STATES.has(state)) return new NotNow('The robot is already cleaning', false);
  // On its dock an old error may still be listed: then the vacuum decides by itself.
  if (state === State.ERROR || state === State.CHARGING_ERROR || (s.errorCode && s.chargeStatus !== 1 && state !== State.CHARGING && state !== State.CHARGING_COMPLETE)) {
    return new NotNow(`The robot needs a hand first${s.errorCode ? ': ' + describeError(s.errorCode) : ''}`, false);
  }
  if (REST.has(state)) return null;
  const doing = state === State.RETURNING_HOME || state === State.DOCKING ? 'is still on its way home' : state === State.EMPTYING_BIN || state === State.GOING_TO_WASH_MOP && s.backType === TO_EMPTY ? 'is emptying its dust'
    : state === State.WASHING_MOP || state === State.WASHING_MOP_ALT || state === State.GOING_TO_WASH_MOP ? 'is washing its mop' : 'is busy with something else';
  return new NotNow(`The robot ${doing}`, true);
}

export const works = (s: VacuumStatus) => (s.inCleaning ?? 0) !== 0 || (s.state !== undefined && ACTIVE_STATES.has(s.state));
/** Washing the mops, or on its way to it */
const WASHING = new Set<number>([State.WASHING_MOP, State.WASHING_MOP_ALT, State.GOING_TO_WASH_MOP]);
/** The clean is over: nothing is open any more, and it isn't on its way. Breaks at the dock don't count, a clean stays open through those. */
export const over = (s: VacuumStatus) => s.state !== undefined && (s.inCleaning === undefined ? REST.has(s.state) : s.inCleaning === 0 && !ACTIVE_STATES.has(s.state));

// ---- Rooms again after a clean --------------------------------------------------------------

/** From this battery on it goes over the rooms. With less it charges first. */
export const ENOUGH = 30;
/** How long the vacuum may take to list the clean that just ended, and how long the rooms wait for it to be ready or charged. */
const LISTED = 10 * MINUTE, READY = 3 * 60 * MINUTE;

/** The rooms a page sent, [{ id, times }]. */
export function againOf(v: unknown): Again['rooms'] {
  if (!Array.isArray(v) || v.length > 64) throw new UserError('Invalid rooms');
  const rooms = v.map((x) => { const r = obj(x, 'room'); return { id: int(r['id'], 'room', 0, 255), times: int(r['times'], 'number of times', 1, 2) }; });
  if (new Set(rooms.map((r) => r.id)).size !== rooms.length) throw new UserError('Invalid rooms');
  return rooms;
}

/**
 * What to do now about rooms that wait for the clean before them. They only go ahead after a clean that was really finished: one that a person
 * ended or that got stuck must not start again by itself. drop: they're forgotten, with the reason, or '' when a person did it.
 */
export function afterClean(a: Again, s: VacuumStatus, list: CleanRecord[], now: number): 'wait' | 'go' | { drop: string } {
  if (a.over !== null && (s.inCleaning ?? 0) !== 0) return { drop: '' };   // someone started another clean in the meantime
  if (a.over === null || !over(s)) return a.over !== null && now - a.over > READY ? { drop: "The robot wasn't ready for it" } : 'wait';
  // The one that ran when the rooms were picked. Never the one before it, so the end has to be later than that.
  const r = list.filter((x) => !isCruise(x)).sort((x, y) => y.beginEpoch - x.beginEpoch).find((x) => x.beginEpoch * 1000 <= a.since + 2 * MINUTE && x.endEpoch * 1000 >= a.since - 10_000);
  if (!r) return now - a.over > LISTED ? { drop: "The robot didn't say how the clean before it went" } : 'wait';
  const user = finishReasonLabel(r) === 'Stopped by you';
  // With rooms left out, the vacuum may not call the clean complete.
  if (a.skipped ? user || r.errorCode !== 0 : r.complete !== 1 || lastOf([{ ...r, durationSeconds: Math.max(1, r.durationSeconds) }])?.end !== 'ok') return { drop: user ? '' : "The clean before it wasn't finished" };
  const no = whyNot(s), late = now - a.over > READY;
  if (no) return no.again && !late ? 'wait' : { drop: told(no.message) };
  if (s.battery !== undefined && s.battery < ENOUGH) return late ? { drop: 'The battery was too low' } : 'wait';
  return 'go';
}

// ---- Time -----------------------------------------------------------------------------------

/** How late a planned clean may still start. */
export const LATE = 5 * MINUTE;
const formats = new Map<string, Intl.DateTimeFormat>();

/** The date, minutes after midnight and day (0 = Monday) that a clock on the wall shows in that time zone. */
export function wall(zone: string, t: number): { date: string; min: number; day: number } {
  let f = formats.get(zone);
  if (!f) formats.set(zone, f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(t)) p[x.type] = x.value;
  const date = `${p['year']}-${p['month']}-${p['day']}`;
  return { date, min: Number(p['hour']) * 60 + Number(p['minute']), day: (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7 };
}

type When = Pick<KeptPlan, 'at' | 'days' | 'zone' | 'on' | 'skip' | 'since' | 'done'>;
/** The name of one planned moment. It is stored once settled, so nothing runs twice, also not when the clocks go back. */
const mark = (p: Pick<Plan, 'at'>, date: string) => `${date} ${p.at}`;

/** The date if the plan's time comes in the minute t. A time that the clocks jump over in spring comes right after the jump. */
export function comes(p: Pick<Plan, 'at' | 'days' | 'zone'>, t: number): string | null {
  const now = wall(p.zone, t), before = wall(p.zone, t - MINUTE);
  const from = before.date === now.date ? before.min : -1;
  return p.at > from && p.at <= now.min && p.days.includes(now.day) ? now.date : null;
}
const open = (p: When, t: number, date: string) => p.on && t >= p.since && !p.skip.includes(date) && p.done !== mark(p, date);

/** The planned moment that should start now, at most 5 minutes late. */
export function due(p: When, now: number): { t: number; date: string } | null {
  if (!p.on) return null;
  for (let t = Math.floor(now / MINUTE) * MINUTE; now - t <= LATE; t -= MINUTE) {
    const date = comes(p, t);
    if (date) return open(p, t, date) ? { t, date } : null;
  }
  return null;
}

/** The last planned moment after `from` that passed without a start, because this server or its computer was off. */
export function missed(p: When, from: number, now: number): { t: number; date: string } | null {
  if (!p.on) return null;
  // Looks around the right time of day only, an hour more to both sides for days on which the clocks change.
  const near = Math.floor(now / MINUTE) - ((wall(p.zone, now).min - p.at + 1440) % 1440);
  for (const day of [0, 1440]) {
    for (let m = near - day + 61; m >= near - day - 61; m--) {
      const t = m * MINUTE;
      if (t > now - LATE || t <= from) continue;
      const date = comes(p, t);
      if (date) return open(p, t, date) ? { t, date } : null;
    }
  }
  return null;
}

// ---- Learning from past cleans --------------------------------------------------------------

const cleans = (list: CleanRecord[]) => list.filter((r) => !isCruise(r) && r.durationSeconds > 0).sort((a, b) => b.beginEpoch - a.beginEpoch);

/** Minutes per m², the middle one of its complete cleans of at least 3 m². Null until there are two. */
export function paceOf(list: CleanRecord[]): number | null {
  const all = cleans(list).filter((r) => r.complete === 1 && r.errorCode === 0 && shownAreaMm2(r) >= 3_000_000).map((r) => r.durationSeconds / 60 / (shownAreaMm2(r) / 1e6)).sort((a, b) => a - b);
  if (all.length < 2) return null;
  const mid = all.length >> 1;
  return Math.round((all.length % 2 ? all[mid]! : (all[mid - 1]! + all[mid]!) / 2) * 1000) / 1000;
}

/** Its latest clean. by: page, plan or saved when it was ours, else what the vacuum says started it. */
export function lastOf(list: CleanRecord[], began?: { at: number; by: By }): Last | null {
  const r = cleans(list)[0];
  if (!r) return null;
  const at = r.beginEpoch * 1000, end = finishReasonLabel(r);
  return {
    at, min: Math.max(1, Math.round(r.durationSeconds / 60)), m2: Math.round(shownAreaMm2(r) / 1e5) / 10,
    end: end === 'Finished' ? 'ok' : end === 'Stopped by you' || (r.errorCode === 0 && r.finishReason === 0) ? 'stop' : 'problem',
    by: began && Math.abs(began.at - at) < 10 * MINUTE ? began.by : (startTypeLabel(r.startType) ?? '').toLowerCase(),
  };
}

// ---- Cleans that other apps planned ---------------------------------------------------------

/** "0 9 * * 1-5" in our words: { at, days, date }. Null when it says something this page can't show. */
export function cronOf(cron: string, now = Date.now()): { at: number; days: number[]; date?: string } | null {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  if (!m || !h || !/^\d+$/.test(m) || !/^\d+$/.test(h) || +m > 59 || +h > 23 || !dom || !mon || !dow) return null;
  const at = +h * 60 + +m;
  if (/^\d+$/.test(dom) && /^\d+$/.test(mon)) {   // one date: the next one that fits
    for (const year of [new Date(now).getFullYear(), new Date(now).getFullYear() + 1]) {
      const d = new Date(Date.UTC(year, +mon - 1, +dom));
      if (d.getTime() >= now - DAY_MS && d.getUTCDate() === +dom) return { at, days: [(d.getUTCDay() + 6) % 7], date: d.toISOString().slice(0, 10) };
    }
    return null;
  }
  if (dom !== '*' && dom !== '?') return null;
  if (dow === '*' || dow === '?') return { at, days: [0, 1, 2, 3, 4, 5, 6] };
  const days = new Set<number>();
  for (const part of dow.split(',')) {
    const r = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (!r) return null;
    for (let d = +r[1]!; d <= +(r[2] ?? r[1]!); d++) days.add((d + 6) % 7);   // cron: 0 and 7 are Sunday
  }
  return days.size ? { at, days: [...days].sort((a, b) => a - b) } : null;
}

const idsIn = (v: unknown): number[] | null => {
  const list = (typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return list.length ? list : null;
};
const fields = (v: unknown): Record<string, unknown> => {
  const o = typeof v === 'string' ? (() => { try { return JSON.parse(v) as unknown; } catch { return null; } })() : v;
  const one = Array.isArray(o) ? o[0] : o;
  return typeof one === 'object' && one !== null ? (one as Record<string, unknown>) : {};
};

/** The rooms in it. None = everything, null = it says something this page doesn't know. */
const roomsIn = (what: Record<string, unknown>, known: boolean): number[] | null => idsIn(what['segments']) ?? (known && !what['segments'] ? [] : null);

/** The timers the vacuum keeps itself (get_timer), and the ones on the VacMITM server (GET …/jobs). One that is on both is listed once. */
export function othersOf(timers: unknown, jobs: unknown, now = Date.now()): Other[] {
  const out: Other[] = [];
  for (const t of Array.isArray(timers) ? timers : []) {
    if (!Array.isArray(t) || t[0] == null || !Array.isArray(t[2]) || typeof t[2][0] !== 'string') continue;
    const c = cronOf(t[2][0], now), what = Array.isArray(t[2][1]) ? fields(t[2][1][1]) : {};
    if (c) out.push({ id: String(t[0]), kind: 'vacuum', on: t[1] === 'on', rooms: roomsIn(what, Array.isArray(t[2][1]) && t[2][1][0] === 'start_clean'), once: !!c.date, ...c });
  }
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (typeof j !== 'object' || j === null) continue;
    const job = j as Record<string, unknown>, param = fields(job['param']), what = fields(param['params']), rooms = roomsIn(what, param['method'] === 'server_scheduled_start');
    const same = out.find((o) => o.kind === 'vacuum' && o.id === String(what['name'] ?? ''));
    if (same) { if (!same.rooms?.length) same.rooms = rooms; continue; }
    const c = cronOf(String(job['cron'] ?? ''), now);
    if (c) out.push({ id: `s${String(job['id'])}`, kind: 'server', on: job['enabled'] !== false, rooms, once: job['repeated'] === false, ...c });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---- Doing it -------------------------------------------------------------------------------

const TICK = 15_000;
const STARTS_WITHIN = 10_000;
const PLANNED_KEPT = 100;
/** One answer about the running clean is good for this long, for every page that asks. */
const COURSE = 4_000;

export class OwnPart {
  private readonly file: string;
  private data: Record<string, Kept> = {};
  private readonly others = new Map<string, { at: number; list: Other[]; busy: boolean }>();
  private readonly heard = new WeakSet<VacuumRepository>();     // vacuums whose changes we listen to
  private readonly asked = new WeakSet<VacuumRepository>();     // asked once what they can do
  private readonly noOrder = new WeakSet<VacuumRepository>();   // don't take a room order
  private readonly starting = new Set<string>();
  private readonly checking = new Set<string>();
  private readonly serving = new Set<string>();
  private readonly learned = new Set<string>();
  private readonly filling = new Map<string, { at: number; battery: number; steps: number }>();
  private readonly minding = new Set<string>();
  private readonly ran = new Map<string, { fan: number; state: number }>();   // the clean that is running: its suction, and the last state seen
  private readonly shedding = new Set<string>();
  /** How often it looks whether the mops stay off (ms). Putting them on takes the vacuum about 7 seconds. */
  private readonly shedEvery = 3_000;
  /** How often it looks which room the vacuum is in, while one waits to be left out (ms). */
  private readonly mindEvery = 4_000;
  private readonly mute = new WeakMap<VacuumRepository, Set<string>>();   // questions a vacuum doesn't know
  private readonly steps = new WeakMap<VacuumRepository, { begin: number; events: CleanTimelineEvent[] }>();
  private readonly courses = new Map<string, { at: number; now: Promise<Course | null> }>();
  private readonly sizes = new WeakMap<ParsedMap, Record<number, number>>();
  private readonly maybe = new Map<string, { job: Job; until: number }>();              // sent, but not seen working yet
  private readonly waiting = new Map<string, { mark: string; t: number; why: string }>();   // planned cleans that get another try
  private lastTick = 0;
  private devicesAt = 0;
  private timer: NodeJS.Timeout | null = null;

  /** Alerts on phones and computers, also while the page is closed. */
  private readonly alerts: Push;

  constructor(private readonly app: App) {
    this.file = join(app.store.dataDir, 'vacmitm.json');
    this.alerts = new Push(join(app.store.dataDir, 'alerts.json'));
    if (existsSync(this.file)) {
      try { this.data = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Kept>; } catch (e) {
        log.error(`Could not read ${this.file}: ${(e as Error).message}. It is kept as vacmitm.json.broken.`);
        try { renameSync(this.file, `${this.file}.broken`); } catch { /* it stays where it is until the next save */ }
      }
    }
    for (const k of Object.values(this.data)) {
      if (k.job && Date.now() - k.job.startedAt > DAY_MS) k.job = null;
      if (k.again && Date.now() - k.again.since > DAY_MS) k.again = null;
    }
  }

  /** Starts the clock for the planned cleans, and passes alerts on to the devices that want them. */
  run(): void {
    if (this.timer) return;
    this.app.on('message', (m: ServerMessage) => { if (m.t === 'alert' && this.app.store.get().notify.enabled) void this.alerts.alert(m.alert).catch((e: unknown) => log.warn(`Alert not sent: ${describeProblem(e)}`)); });
    this.timer = setInterval(() => this.tick(), TICK);
    this.timer.unref();
    setTimeout(() => this.tick(), 3_000).unref();
  }

  // ---- Keeping ----

  private kept(duid: string): Kept {
    return Object.prototype.hasOwnProperty.call(this.data, duid) ? this.data[duid]! : { job: null, plans: [], saved: [], pace: null, last: null };
  }

  /** Changes what is kept for a vacuum, stores it in one go and tells every open page. */
  private change(duid: string, f: (k: Kept) => void): void {
    const k = this.kept(duid);
    f(k);
    this.data[duid] = k;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.file);
    this.push(duid);
  }

  private push(duid: string): void { this.app.emit('message', { t: 'own', duid, own: this.view(duid) }); }

  view(duid: string): Own {
    const k = this.kept(duid);
    return { choice: k.choice ?? null, mops: this.sheds(duid) ? k.mops ?? { on: true, worked: null, fails: 0 } : null, again: k.again ?? null, skip: k.skip ?? null, fill: this.fill(duid, k), job: k.job, plans: k.plans.map(({ since: _since, done: _done, ...p }) => p), saved: k.saved, other: this.others.get(duid)?.list ?? [], pace: k.pace, last: k.last, planned: k.planned ?? [], mapped: k.mapped !== undefined };
  }

  // ---- Reaching the vacuum ----

  /** Reads the list of vacuums again if that is due. Needed when the VacMITM server came up later than this one. */
  private async devices(): Promise<void> {
    if (Date.now() - this.devicesAt < 10_000) return;
    this.devicesAt = Date.now();
    await this.app.refreshDevices();
  }

  private repo(duid: string): VacuumRepository {
    const repo = this.app.repository(duid);
    if (!this.heard.has(repo)) {
      this.heard.add(repo);
      repo.on('change', (s: VacuumSnapshot) => this.noticed(duid, s.status));
    }
    return repo;
  }

  private async reach(duid: string): Promise<VacuumRepository> {
    if (!this.app.store.get().userData) throw new NotNow("The map page isn't signed in to your server yet", true);
    let repo: VacuumRepository;
    try { repo = this.repo(duid); } catch {
      await this.devices();
      try { repo = this.repo(duid); } catch { throw new NotNow("Your server can't find the robot right now", true); }
    }
    for (let i = 0; !this.app.link.connected; i++) {
      if (i === 0) this.app.retryMqttNow();
      if (i >= 20) throw new NotNow('Your server has no link to the robot right now', true);
      await sleep(250);
    }
    return repo;
  }

  /** The status as it is this moment, straight from the vacuum. Works without anyone watching. */
  private async fresh(repo: VacuumRepository): Promise<VacuumStatus> {
    try {
      if (!repo.session.started) await repo.probe(4_000);
      repo.session.ensureSubscribed();
      for (let i = 0; i < 2; i++) {
        try {
          const s = parseStatus((await C.getStatusRaw(repo.session, 5_000)).result);
          if (s) return mergeStatus(repo.snapshot().status, s);
        } catch (e) { log.debug(`${repo.info.name}: status not read: ${describeProblem(e)}`); }
      }
    } catch (e) { log.debug(`${repo.info.name}: not reached: ${describeProblem(e)}`); }
    throw new NotNow("The robot isn't answering right now", true);
  }

  // ---- Starting a clean ----

  /**
   * Starts a clean and waits until the vacuum really works. False: it said yes, but nothing moved within 10 seconds.
   * plan: only for a clean that this server starts by itself. Its map is checked first, and sending() is called right before anything is sent.
   * as: the settings stay as the clean before left them.
   */
  async start(duid: string, job: Job, plan?: { mapFlag: number; sending: () => void; as?: boolean }): Promise<boolean> {
    if (this.starting.has(duid)) throw new NotNow('The robot is already starting', false);
    this.starting.add(duid);
    try {
      const repo = await this.reach(duid);
      const no = whyNot(await this.fresh(repo));
      if (no) throw no;
      if (!this.asked.has(repo)) {
        try { await repo.fetchRobotFeatureSet(); this.asked.add(repo); } catch { /* then the server's own record of it counts */ }
      }
      if (repo.snapshot().status.waterBoxCustomMode === undefined || plan) await repo.refreshStatus();
      await repo.fetchMopMode();
      if (plan && repo.currentFloorFlag() !== plan.mapFlag) throw new NotNow('The robot is using another map now', false);

      const needsRooms = job.target === 'rooms' || job.plan === 'rooms' || (job.target === 'all' && job.how.times > 1);
      if (needsRooms && (plan || !repo.map() || repo.snapshot().offlineMap)) {
        try { await repo.fetchMap(); } catch { if (plan) throw new NotNow("The robot didn't send its map", true); }
      }
      const onMap = repo.map()?.rooms.map((r) => r.id) ?? [];
      if (onMap.length && job.rooms.some((id) => !onMap.includes(id))) throw new NotNow("A room of this clean is no longer on the map", false);

      const can = canDo(repo.snapshot());
      if (!can.mop && job.how.type === 'mop') throw new UserError("The robot can't mop");
      if (job.plan === 'smart' && !can.smart) throw new UserError("The robot can't decide for each room by itself");
      if (job.plan === 'smart') job = { ...job, how: { ...job.how, first: false, times: 1 } };   // it decides that too
      if (job.plan === 'same' && job.how.first && !can.first) throw new UserError("The robot can't vacuum everything first and then mop");
      plan?.sending();
      if (plan?.as) job = await this.sameAgain(repo, job, can);
      else {
        if (job.plan === 'rooms' && can.roomTimes) job = { ...job, how: { ...job.how, times: 1 } };   // how often is one of each room's own settings then
        await this.setModes(repo, job, can, onMap);
      }
      await this.send(duid, repo, job, onMap);

      const startedAt = Date.now(), started = { ...job, startedAt };
      while (Date.now() - startedAt < STARTS_WITHIN) {
        await sleep(700);
        const s = await this.fresh(repo).catch(() => null);
        if (!s || !works(s)) continue;
        void repo.refreshStatus();
        this.began(duid, started, s.battery);
        return true;
      }
      this.maybe.set(duid, { job: started, until: startedAt + 2 * MINUTE });
      return false;
    } finally {
      this.starting.delete(duid);
    }
  }

  private began(duid: string, job: Job, battery?: number): void {
    this.maybe.delete(duid);
    this.change(duid, (k) => { if (k.again?.over) k.again = null; k.skip = null; k.battery = battery; k.job = job; k.began = { at: job.startedAt, by: job.by }; if (job.by === 'plan') k.planned = [...(k.planned ?? []), job.startedAt].slice(-PLANNED_KEPT); });
  }

  /** Leaves suction, water and route as they are. Only vacuum-then-mop has its number of times among them. */
  private async sameAgain(repo: VacuumRepository, job: Job, can: Can): Promise<Job> {
    const { status: s, mopMode } = repo.snapshot(), { fanPower: fan, waterBoxCustomMode: water } = s, first = s.cleanSequenceType === 1;
    if (first && can.firstTwice && fan !== undefined && water !== undefined && mopMode !== null) await repo.setCleanSequenceType(1, fan, water, mopMode, job.how.times);
    return { ...job, plan: isSmartModeSet(fan, water, mopMode) ? 'smart' : isCustomizeModeSet(fan, water, mopMode) ? 'rooms' : 'same', how: { ...job.how, first } };
  }

  private async setModes(repo: VacuumRepository, job: Job, can: Can, onMap: number[]): Promise<void> {
    if (job.plan === 'smart') return this.setCodes(repo, SMART, can);
    if (job.plan === 'same') return this.setCodes(repo, codesOf(job.how, can), can, job.how.first ? job.how.times : 0);
    await this.keepRooms(repo, job, can, onMap);
    await this.setCodes(repo, PER_ROOM, can);
  }

  /** Each room's own settings. The vacuum keeps a table with one line per room, and always gets the whole table. */
  private async keepRooms(repo: VacuumRepository, job: Pick<Job, 'per' | 'how'>, can: Can, onMap: number[]): Promise<void> {
    await repo.fetchRoomCleanModes();
    const stored = repo.snapshot().roomCleanModes, ids = onMap.length ? onMap : [...new Set([...stored.map((m) => m.segment), ...Object.keys(job.per).map(Number)])];
    const modes = ids.map((id) => {
      const own = job.per[id];
      return own ? roomModeOf(id, can.mop ? own : { ...own, type: 'vac' }, can) : stored.find((m) => m.segment === id) ?? roomModeOf(id, { ...job.how, first: false, times: 1, ...(!can.mop && { type: 'vac' as const }) }, can);
    });
    if (!C.roomCleanModesStored(modes, stored)) await this.saveRooms(repo, modes);
  }

  /** Writes the table of rooms. A vacuum that says no to Max+ or to a fine water step in there gets the closest plain level. */
  private async saveRooms(repo: VacuumRepository, modes: RoomCleanMode[]): Promise<void> {
    try { await repo.saveRoomCleanModes(modes); } catch (e) {
      const plain = modes.map((m) => ({ ...m, fanPower: m.fanPower === MAX_PLUS ? FanPower.MAX : m.fanPower, waterBoxMode: plainWater(m.waterBoxMode) }));
      if (!(e instanceof RobotCommandError) || plain.every((m, i) => m.fanPower === modes[i]!.fanPower && m.waterBoxMode === modes[i]!.waterBoxMode)) throw e;
      log.info(`${repo.info.name}: ${e.message}. Trying the room settings with plain levels.`);
      await repo.saveRoomCleanModes(plain);
    }
  }

  /** Suction, water and route. first: 0 = as usual, else vacuum everything first, then mop, this many times. A vacuum that says no to Max+ gets Max. */
  private async setCodes(repo: VacuumRepository, c: Codes, can: Can, first = 0): Promise<void> {
    try { await this.sendCodes(repo, c, can, first); } catch (e) {
      if (c.fan !== MAX_PLUS || !(e instanceof RobotCommandError)) throw e;
      log.info(`${repo.info.name}: ${e.message}. Trying Max instead of Max+.`);
      await this.sendCodes(repo, { ...c, fan: FanPower.MAX }, can, first);
    }
  }

  private async sendCodes(repo: VacuumRepository, c: Codes, can: Can, first: number): Promise<void> {
    if (!can.mop) return repo.setFanPower(c.fan);
    // Water goes first: suction off is refused while the water is off too.
    const single = async () => {
      await repo.setWaterBoxMode(c.water);
      await repo.setFanPower(c.fan);
      if (can.route) await repo.setMopMode(c.mop);
    };
    if (!can.route) return single();
    if (first) return repo.setCleanSequenceType(1, c.fan, c.water, c.mop, can.firstTwice ? first : null);
    if (repo.snapshot().status.cleanSequenceType === 1) return repo.setCleanSequenceType(0, c.fan, c.water, c.mop, null);
    // All three in one go: a real a296 takes that, and refuses some of them one by one.
    try { await repo.setCleanMotorMode(c.fan, c.water, c.mop); } catch (e) {
      if (!(e instanceof RobotCommandError)) throw e;
      log.info(`${repo.info.name}: ${e.message}. Trying one by one.`);
      return single();
    }
    const s = await this.fresh(repo);
    if (s.fanPower !== c.fan || !sameWater(s.waterBoxCustomMode, c.water)) await single();
  }

  /** The start command itself. Every answer is checked, unlike in the repository's clean() and cleanRooms(). */
  private async send(duid: string, repo: VacuumRepository, job: Job, onMap: number[]): Promise<void> {
    const s = repo.session, start = async () => { C.requireOk(await C.appStart(s), 'app_start'); };
    // Vacuum-then-mop got its number of times together with the settings.
    const times = job.plan === 'same' && job.how.first ? 1 : job.how.times;
    if (job.zones.length) { C.requireOk(await C.appZonedClean(s, job.zones.map((z) => ({ ...z, times }))), 'app_zoned_clean'); return; }
    if (job.target === 'rooms') {
      if (job.rooms.length > 1) await this.order(repo, (stored) => C.cleanSequenceFor(job.rooms, stored));
      C.requireOk(await C.appSegmentClean(s, job.rooms, times), 'app_segment_clean');
      return;
    }
    const usual = this.app.store.cleanOrder(duid, repo.currentFloorFlag()).filter((r) => !onMap.length || onMap.includes(r));
    if (usual.length) await this.order(repo, (stored) => (usual.length === stored.length && usual.every((v, i) => v === stored[i]) ? null : usual));
    if (times > 1 && onMap.length) {
      C.requireOk(await C.appSegmentClean(s, [...new Set([...usual, ...onMap])], times), 'app_segment_clean');
      return;
    }
    if (times > 1 || (this.kept(duid).repeat ?? 1) > 1) {
      C.requireOk(await s.sendCommandRaw('set_clean_repeat_times', { repeat: times }), 'set_clean_repeat_times');
      this.change(duid, (k) => { k.repeat = times; });
    }
    await start();
  }

  /** Writes the order of the rooms. A vacuum that doesn't take one still cleans, in its own order. */
  private async order(repo: VacuumRepository, next: (stored: number[]) => number[] | null): Promise<void> {
    if (this.noOrder.has(repo)) return;
    try {
      const order = next(C.parseCleanSequence((await C.getCleanSequence(repo.session)).result));
      if (order) await C.setCleanSequence(repo.session, order);
    } catch (e) {
      log.info(`${repo.info.name}: room order not stored: ${describeProblem(e)}`);
      if (e instanceof RobotCommandError) this.noOrder.add(repo);
    }
  }

  // ---- Following the clean ----

  /** Every new status comes by here. */
  private noticed(duid: string, s: VacuumStatus): void {
    this.charge(duid, s);
    this.water(duid, s);
    this.map(duid, s);
    if (this.starting.has(duid)) return;
    const late = this.maybe.get(duid);
    if (late && Date.now() > late.until) this.maybe.delete(duid);
    else if (late && works(s)) this.began(duid, late.job, s.battery);
    else if (this.kept(duid).job && over(s)) void this.check(duid);
  }

  /** Its trip to make a map is over: the page then offers the steps that come after it, to whoever opens it next. */
  private map(duid: string, s: VacuumStatus): void {
    const was = this.kept(duid).mapping === true;
    if (s.state === State.MAPPING) { if (!was) this.change(duid, (k) => { k.mapping = true; k.mapped = undefined; }); }
    else if (was && over(s)) this.change(duid, (k) => { k.mapping = undefined; k.mapped = Date.now(); });
  }

  // ---- Mops that stay in the dock ----

  private sheds(duid: string): boolean { try { return canDo(this.app.repository(duid).snapshot()).sheds; } catch { return false; } }

  /** After every clean the vacuum sets itself back to mopping, and then puts its mops on at the dock, also when nothing was mopped. The next clean without mopping takes them off again.
      So when a clean that left the mops in the dock is over, we set it back to vacuum only, before it has emptied its bin. */
  private water(duid: string, s: VacuumStatus): void {
    if (s.state === undefined) return;
    const ran = this.ran.get(duid);
    if (CLEANING_STATES.has(s.state) && s.inCleaning !== 0) { if (s.fanPower !== undefined) this.ran.set(duid, { fan: s.fanPower, state: s.state }); return; }
    if (!ran || ran.state === s.state) return;
    ran.state = s.state;
    void this.shed(duid, ran.fan);
  }

  /** What the vacuum says right now. on: are the mops on it? null when it doesn't say. */
  private async mopsNow(repo: VacuumRepository): Promise<{ state: number; open: boolean; off: boolean; on: boolean | null }> {
    const f = fields((await C.getStatusRaw(repo.session, 5_000)).result), at = f['water_box_carriage_status'];
    return { state: Number(f['state'] ?? 0), open: Number(f['in_cleaning'] ?? 0) !== 0, off: Number(f['water_box_mode']) === WaterBoxMode.OFF, on: at === 0 ? false : at === 1 ? true : null };
  }

  /** Tells it once more to vacuum only, then watches what it does with its mops, so the page can say whether this works. */
  private async shed(duid: string, fan: number): Promise<void> {
    const kept = this.kept(duid).mops;
    // Twice in a row without success: this vacuum does it its own way, so nothing is changed for nothing.
    if (kept && (!kept.on || kept.fails > 1) || this.starting.has(duid) || this.shedding.has(duid)) return;
    this.shedding.add(duid);
    try {
      const repo = await this.reach(duid), again = () => repo.setCleanMotorMode(fan, WaterBoxMode.OFF, MopRoute.STANDARD), until = Date.now() + 15 * MINUTE;
      await repo.fetchRobotFeatureSet();
      if (!this.sheds(duid)) { this.ran.delete(duid); return; }
      let now = await this.mopsNow(repo);
      if (now.open) return;                                                // only a break: asked again at its next change
      this.ran.delete(duid);
      if (now.on !== false) return;                                        // it mopped, so the mops have to be washed as usual
      await again();
      for (let docked = 0; Date.now() < until;) {
        await sleep(this.shedEvery);
        now = await this.mopsNow(repo);
        if (this.starting.has(duid) || now.open || WASHING.has(now.state)) return;       // someone wants something else now
        if (now.state === State.SETUP_MOP || now.on) return this.shedded(duid, false);
        if (now.state !== State.CHARGING && now.state !== State.CHARGING_COMPLETE && now.state !== State.EMPTYING_BIN) continue;
        if (!docked) { docked = Date.now(); if (!now.off) await again(); }
        else if (Date.now() - docked > 30 * this.shedEvery && now.state !== State.EMPTYING_BIN) return now.on === false ? this.shedded(duid, true) : undefined;
      }
    } catch (e) { log.info(`Mops not kept off: ${describeProblem(e)}`); } finally { this.shedding.delete(duid); }
  }

  private shedded(duid: string, worked: boolean): void {
    this.change(duid, (k) => { const m = k.mops ?? { on: true, worked: null, fails: 0 }; k.mops = { ...m, worked, fails: worked ? 0 : m.fails + 1 }; });
    log.info(worked ? 'The mops stayed off after a clean without mopping' : 'The vacuum put its mops on although nothing was mopped');
  }

  private fill(duid: string, k: Kept): Fill | null {
    const f = this.filling.get(duid);
    return f ? { at: f.at, battery: f.battery, slow: k.slow?.length ? middle(k.slow) : null, top: k.top?.length ? middle(k.top) : null } : null;
  }

  /** Learns how fast it charges, one percent after the other. The first one after it docked starts late, so it doesn't count. */
  charge(duid: string, s: VacuumStatus, now = Date.now()): void {
    const b = s.battery, was = this.filling.get(duid);
    if (b === undefined || s.state !== State.CHARGING || b >= 100) { if (was && s.state !== undefined) { this.filling.delete(duid); this.push(duid); } return; }
    if (was && b === was.battery) return;
    const up = was ? b - was.battery : 0, secs = was && up > 0 ? (now - was.at) / 1000 / up : 0;
    this.filling.set(duid, { at: now, battery: b, steps: was && up > 0 ? was.steps + 1 : 0 });
    if (was && was.steps > 0 && up > 0 && up <= 3 && secs >= 20 && secs <= 900) this.change(duid, (k) => { const l = b <= 80 ? 'slow' : 'top'; k[l] = [...(k[l] ?? []), Math.round(secs)].slice(-10); });
    else this.push(duid);
  }

  /** Asks the vacuum itself before a clean counts as over: what it sends by itself can be half a message. */
  private async check(duid: string): Promise<void> {
    if (this.checking.has(duid) || this.starting.has(duid)) return;
    this.checking.add(duid);
    try {
      const s = await this.fresh(this.repo(duid));
      if (!over(s) || this.starting.has(duid) || !this.kept(duid).job) return;
      this.change(duid, (k) => { k.job = null; k.skip = null; });
      setTimeout(() => { void this.learn(duid).catch((e: unknown) => log.debug(`History not read: ${describeProblem(e)}`)); }, MINUTE).unref();
    } catch { /* not reached: asked again at the next tick */ } finally {
      this.checking.delete(duid);
    }
  }

  /** Reads the last 20 cleans: they go to the page, and tell how fast it is. */
  private async learn(duid: string): Promise<void> {
    const repo = await this.reach(duid);
    if (!repo.session.started) await repo.probe(4_000);
    await repo.fetchCleanHistory();
    this.learned.add(duid);
    const list = repo.snapshot().cleanHistory, k = this.kept(duid), pace = paceOf(list), last = lastOf(list, k.began);
    if (pace !== k.pace || JSON.stringify(last) !== JSON.stringify(k.last)) this.change(duid, (x) => { x.pace = pace; x.last = last; });
    await this.time(duid, repo, list).catch((e: unknown) => log.debug(`Rooms not timed: ${describeProblem(e)}`));
  }

  /** Learns from the newest finished cleans how long each room takes. A clean with rooms left out doesn't count. */
  private async time(duid: string, repo: VacuumRepository, list: CleanRecord[]): Promise<void> {
    const k = this.kept(duid), good = cleans(list).filter((r) => r.complete === 1 && r.errorCode === 0).slice(0, 3).reverse().filter((r) => !k.timed?.includes(r.beginEpoch));
    for (const r of good) {
      const cut = k.skips?.some((t) => t >= r.beginEpoch * 1000 && t <= r.endEpoch * 1000), events = cut ? [] : await this.stepsOf(repo, r.beginEpoch);
      if (!events) return;
      const took = learnt(this.kept(duid).took ?? {}, repo.currentFloorFlag(), wayOf(events, r.endEpoch));
      this.change(duid, (x) => { x.took = took; x.timed = [...(x.timed ?? []), r.beginEpoch].slice(-10); });
    }
  }

  // ---- How the running clean is going ----

  /** Asks something only some vacuums know. Null when this one doesn't, and then it isn't asked again. */
  private async wonder(repo: VacuumRepository, method: string, params: Parameters<VacuumRepository['session']['sendCommandRaw']>[1]): Promise<unknown> {
    let no = this.mute.get(repo);
    if (!no) this.mute.set(repo, no = new Set());
    if (no.has(method)) return null;
    const r = await repo.session.sendCommandRaw(method, params, { timeoutMs: 6_000 });
    if (!r.error && r.result !== 'unknown_method') return r.result ?? null;
    no.add(method);
    return null;
  }

  /** Every step of one past clean, or null when this vacuum doesn't keep them. */
  private async stepsOf(repo: VacuumRepository, begin: number): Promise<CleanTimelineEvent[] | null> {
    const events: CleanTimelineEvent[] = [];
    for (let i = 0; i < 20; i++) {
      const p = parseTimelinePage(await this.wonder(repo, 'get_clean_detail', { begin, type: 0, id: 0, from: events.length }));
      if (!p) return i ? events : null;
      events.push(...p.events);
      if (!p.more || !p.events.length) break;
    }
    return events;
  }

  /** The steps of the clean that is running. Only the new ones are read each time. Null when this vacuum doesn't tell. */
  private async stepsNow(repo: VacuumRepository): Promise<CleanTimelineEvent[] | null> {
    let had = this.steps.get(repo) ?? { begin: 0, events: [] };
    for (let i = 0; i < 20; i++) {
      const raw = await this.wonder(repo, 'get_rt_clean_detail', { type: 0, from: had.events.length }), p = parseTimelinePage(raw);
      if (!p) return null;
      const o = raw as Record<string, unknown>, begin = typeof o['begin'] === 'number' ? o['begin'] : had.begin;
      // Another clean, or the vacuum starts its list anew: then all of it again.
      if (o['need_clear'] === 1 || begin !== had.begin || (p.events.length > 0 && p.from !== had.events.length)) {
        const fresh = p.from === 0 && p.events.length > 0;
        had = { begin, events: fresh ? p.events : [] };
        if (!fresh && p.events.length) { this.steps.set(repo, had); continue; }
      } else had.events.push(...p.events);
      this.steps.set(repo, had);
      if (!p.more || !p.events.length) break;
    }
    return had.events;
  }

  /** Its status this moment, and the room it says it's cleaning. */
  private async look(repo: VacuumRepository): Promise<{ s: VacuumStatus; room: number | null }> {
    const r = (await C.getStatusRaw(repo.session, 5_000)).result, s = parseStatus(r);
    if (!s) throw new NotNow("The robot isn't answering right now", true);
    const info = fields(fields(r)['cleaning_info'])['segment_id'];
    return { s, room: typeof info === 'number' && info > 0 ? info : null };
  }

  private sizeOf(repo: VacuumRepository): Record<number, number> {
    const map = repo.map();
    if (!map) return {};
    let s = this.sizes.get(map);
    if (!s) this.sizes.set(map, s = sizesOf(map));
    return s;
  }

  private async course(duid: string): Promise<Course | null> {
    const repo = await this.reach(duid);
    if (!repo.session.started) await repo.probe(4_000);
    const { s } = await this.look(repo);
    if (over(s) || !works(s) || this.starting.has(duid)) { this.steps.delete(repo); return null; }
    const events = await this.stepsNow(repo), k = this.kept(duid), w: Way | null = events ? wayOf(events, Date.now() / 1000) : null, tells = !!w?.todo && w.rooms.length > 0;
    const out = [...(k.skip?.rooms ?? []), ...(k.skip?.passed ?? []), ...(k.skip?.had ?? [])];
    // Vacuum-then-mop goes through every room twice, so there its own guess is the better one.
    const sum = w && tells && s.cleanSequenceType !== 1 ? leftOf(w, out, k.took ?? {}, repo.currentFloorFlag(), this.sizeOf(repo)) : null;
    const guess = sum || out.length ? null : guessOf(await this.wonder(repo, 'app_get_clean_estimate_info', [])), left = sum?.left ?? guess;
    return {
      rooms: tells, done: tells ? w!.rooms.filter((r) => r.to !== null && r.id !== w!.now).map((r) => r.id) : [], now: w?.now ?? null, going: w?.going ?? null, todo: w?.todo ?? [], between: w?.between ?? false,
      left, share: sum ? Math.min(0.99, sum.spent / Math.max(1, sum.spent + sum.left)) : null,
      low: left !== null && short(k.job ? k.battery : undefined, s.battery, sum?.spent ?? s.cleanTime ?? 0, left),
    };
  }

  // ---- Leaving rooms out while it cleans ----

  private skipping(duid: string, f: (s: Skip) => void): void {
    this.change(duid, (k) => { const s: Skip = k.skip ?? { rooms: [], passed: [], had: [], early: null }; f(s); k.skip = s; });
  }

  /** Makes it leave the room it's in. Told once only: a second one would skip the next room too. */
  private async pass(duid: string, repo: VacuumRepository, id: number): Promise<void> {
    const was = this.kept(duid).skip, had = was?.had.includes(id) ?? false;
    this.skipping(duid, (s) => { s.rooms = s.rooms.filter((x) => x !== id); if (!s.passed.includes(id)) s.passed = [...s.passed, id]; });
    this.change(duid, (k) => { k.skips = [...(k.skips ?? []), Date.now()].slice(-50); if (k.again) k.again.skipped = true; });
    try { C.requireOk(await repo.session.sendCommandRaw('app_skip_current_cleaning_area', { source: 2 }), 'app_skip_current_cleaning_area'); } catch (e) {
      // It said no, so it's still in there. Without an answer it may have done it.
      if (e instanceof RobotCommandError) this.skipping(duid, (s) => { s.passed = s.passed.filter((x) => x !== id); if (had) s.had = s.had.filter((x) => x !== id); });
      throw e;
    }
    log.info(`${repo.info.name}: left out a room`);
  }

  /** Watches the clean as long as rooms wait to be left out: each one when the vacuum gets there, because it can only leave the room it's in. */
  private async mind(duid: string): Promise<void> {
    if (this.minding.has(duid)) return;
    this.minding.add(duid);
    try {
      for (;;) {
        const k = this.kept(duid).skip;
        if (!k || (!k.rooms.length && !k.had.some((x) => !k.passed.includes(x)) && !k.early)) return;
        const repo = await this.reach(duid), { s, room } = await this.look(repo);
        if (over(s)) return;
        if (k.early) {
          const events = await this.stepsNow(repo), { id, at } = k.early;
          if (events && areaDone(events, at)) this.skipping(duid, (x) => { if (x.early?.id === id) { x.early = null; x.had = [...x.had, id]; } });
        }
        const next = this.kept(duid).skip;
        if (room !== null && s.state !== undefined && CLEANING_STATES.has(s.state) && next && !next.passed.includes(room) && (next.rooms.includes(room) || (next.had.includes(room) && !next.early))) {
          try { await this.pass(duid, repo, room); } catch (e) { log.info(`${repo.info.name}: room not left out: ${describeProblem(e)}`); }
        }
        await sleep(this.mindEvery);
      }
    } catch (e) { log.debug(`Not watched: ${describeProblem(e)}`); /* the next tick goes on */ } finally {
      this.minding.delete(duid);
    }
  }

  // ---- Planned cleans ----

  private tick(): void {
    const now = Date.now(), gap = now - this.lastTick;
    if (gap > LATE) this.tellMissed(this.lastTick || now - DAY_MS, now);
    this.lastTick = now;
    // After a restart this part is often up before the server it asks. Without another try, the page would say so until someone presses something.
    const list = this.app.devicesMessage();
    if (list.t === 'devices' && list.error && !list.refreshing) void this.devices();
    for (const [duid, k] of Object.entries(this.data)) if (k.job || k.again || k.skip || k.plans.length) void this.serve(duid);
  }

  /** This server or its computer was off at the planned time. */
  private tellMissed(from: number, now: number): void {
    for (const [duid, k] of Object.entries(this.data)) for (const p of k.plans) {
      const m = missed(p, Math.max(from, now - DAY_MS), now);
      if (m) this.settle(duid, p.id, mark(p, m.date), { at: m.t, ok: false, why: 'Your VacMITM server was off' });
    }
  }

  private settle(duid: string, id: string, done: string, ran: Plan['ran']): void {
    this.waiting.delete(id);
    this.change(duid, (k) => { const p = k.plans.find((x) => x.id === id); if (p) { p.done = done; p.ran = ran; } });
    if (ran && !ran.ok) log.info(`Planned clean not started: ${ran.why}`);
  }

  private async serve(duid: string): Promise<void> {
    if (this.serving.has(duid)) return;
    this.serving.add(duid);
    try {
      if (this.kept(duid).job) { try { this.repo(duid); await this.check(duid); } catch { await this.devices(); } }
      if (this.kept(duid).again) await this.follow(duid);
      if (this.kept(duid).skip) {
        // A clean that wasn't started here has no job, so its end is noticed here.
        if (!this.kept(duid).job && !this.starting.has(duid)) { const s = await this.fresh(await this.reach(duid)).catch(() => null); if (s && over(s)) this.change(duid, (k) => { k.skip = null; }); }
        void this.mind(duid);
      }
      for (const { id } of [...this.kept(duid).plans]) {
        const p = this.kept(duid).plans.find((x) => x.id === id);
        if (!p) continue;
        const now = Date.now(), today = wall(p.zone, now - 2 * DAY_MS).date;
        if (p.skip.some((d) => d < today)) this.change(duid, () => { p.skip = p.skip.filter((d) => d >= today); });
        const d = due(p, now), late = this.waiting.get(id);
        if (!d) { if (late) this.settle(duid, id, late.mark, { at: late.t, ok: false, why: late.why }); continue; }
        await this.startPlan(duid, p, d);
      }
    } catch (e) { log.error(`Planned cleans: ${describeProblem(e)}`); } finally {
      this.serving.delete(duid);
    }
  }

  /** Rooms that wait for the clean before them: starts them once it's finished and the vacuum is ready. */
  private async follow(duid: string): Promise<void> {
    let a = this.kept(duid).again;
    if (!a || this.starting.has(duid)) return;
    const names = (ids: number[]) => { try { const all = this.repo(duid).map()?.rooms ?? []; return ids.map((id) => all.find((r) => r.id === id)?.name ?? `Room ${id}`).join(', '); } catch { return 'The room'; } };
    const drop = (ids: number[], why: string) => {
      this.change(duid, (k) => { k.again = null; });
      if (!why) return;
      log.info(`Rooms not cleaned again: ${why}`);
      let title = 'Your vacuum';
      try { title = this.repo(duid).info.name; } catch { /* then without its name */ }
      this.app.emit('message', { t: 'alert', alert: { duid, kind: 'error', title, body: `Didn't clean again: ${names(ids)}. ${why.replace('The robot', 'It')}.`, alert: true } });
    };
    const ids = a.rooms.map((r) => r.id);
    try {
      const repo = await this.reach(duid), s = await this.fresh(repo);
      if (a.over === null && over(s)) this.change(duid, (k) => { if (k.again) k.again.over = Date.now(); });
      a = this.kept(duid).again;
      if (!a || a.over === null) return;
      if ((s.inCleaning ?? 0) === 0) await repo.fetchCleanHistory();
      a = this.kept(duid).again;   // taken back while the vacuum was asked
      if (!a) return;
      const next = afterClean(a, s, repo.snapshot().cleanHistory, Date.now());
      if (next === 'wait') return;
      if (next !== 'go') return drop(ids, next.drop);
    } catch (e) {
      if (a?.over && Date.now() - a.over > READY) drop(ids, "The robot didn't answer"); else log.debug(`Rooms again: ${describeProblem(e)}`);
      return;
    }
    // One start takes one number of times, so rooms with another number wait for the next round.
    const picked = a, { times } = a.rooms[0]!, now = a.rooms.filter((r) => r.times === times).map((r) => r.id), rest = a.rooms.filter((r) => r.times !== times), mapFlag = a.mapFlag;
    const job: Job = { target: 'rooms', rooms: now, zones: [], plan: 'same', how: { ...howOf({}), times }, per: {}, name: '', by: 'page', startedAt: 0 };
    let sent = false;
    const sending = () => {
      if (this.kept(duid).again !== picked) throw new NotNow('The rooms were changed', true);   // or taken back, while it was getting ready
      sent = true;
      this.change(duid, (k) => { k.again = rest.length ? { rooms: rest, mapFlag, since: Date.now(), over: null } : null; });
    };
    try {
      const ok = await this.start(duid, job, { mapFlag, as: true, sending });
      if (!ok) drop(ids, "The robot took it, but didn't start");
    } catch (e) {
      if (!sent && e instanceof NotNow && e.again) return;   // another try at the next tick
      drop(ids, e instanceof UserError ? told(e.message) : e instanceof RobotCommandError ? 'The robot said no to it' : "The robot didn't answer");
    }
  }

  private async startPlan(duid: string, p: KeptPlan, d: { t: number; date: string }): Promise<void> {
    const m = mark(p, d.date);
    const job: Job = { target: p.rooms.length ? 'rooms' : 'all', rooms: p.rooms, zones: [], plan: p.plan ?? 'same', how: p.plan ? { ...p.how, first: false, times: 1 } : p.how, per: {}, name: '', by: 'plan', startedAt: 0 };
    try {
      // Settled before the first command goes out: if this server stops in the middle, it must not start a second time.
      const ok = await this.start(duid, job, { mapFlag: p.mapFlag, sending: () => this.settle(duid, p.id, m, p.ran) });
      this.settle(duid, p.id, m, { at: d.t, ok, why: ok ? '' : "The robot took it, but didn't start" });
    } catch (e) {
      const why = e instanceof UserError ? e.message : e instanceof RobotCommandError ? 'The robot said no to it' : "The robot didn't answer";
      const again = e instanceof NotNow && e.again && this.kept(duid).plans.find((x) => x.id === p.id)?.done !== m;
      if (again) this.waiting.set(p.id, { mark: m, t: d.t, why: told(why) }); else this.settle(duid, p.id, m, { at: d.t, ok: false, why: told(why) });
    }
  }

  // ---- Planned in another app ----

  private async loadOthers(duid: string, most = MINUTE): Promise<void> {
    const had = this.others.get(duid);
    if (had && (had.busy || Date.now() - had.at < most)) return;
    const list = had?.list ?? [];
    this.others.set(duid, { at: Date.now(), list, busy: true });
    let timers: unknown = null, jobs: unknown = null, repo: VacuumRepository | null = null;
    try {
      repo = await this.reach(duid);
      if (!repo.session.started) await repo.probe(4_000);
      timers = C.requireOk(await C.getTimer(repo.session), 'get_timer').result;
    } catch (e) { log.debug(`Timers not read: ${describeProblem(e)}`); }
    try {
      const raw = await this.app.api['call']('GET', `/user/devices/${encodeURIComponent(duid)}/jobs`);
      const body = raw.status === 200 ? (JSON.parse(raw.body) as Record<string, unknown>) : {};
      jobs = body['result'] ?? body['data'];
    } catch (e) { log.debug(`Jobs not read: ${describeProblem(e)}`); }
    // Without the vacuum's own answer its timers stay as they were known.
    const next = timers === null ? [...list.filter((o) => o.kind === 'vacuum'), ...othersOf(null, jobs)] : othersOf(timers, jobs);
    this.others.set(duid, { at: Date.now(), list: next, busy: false });
    if (JSON.stringify(next) !== JSON.stringify(list)) this.push(duid);
  }

  // ---- What the page can ask for ----

  readonly calls: Record<string, (duid: string, a: Args) => unknown> = {
    own: (duid) => {
      try { this.repo(duid); } catch { /* not reachable yet: what we keep is shown anyway */ }
      void this.loadOthers(duid);
      if (!this.learned.has(duid)) { this.learned.add(duid); setTimeout(() => { void this.learn(duid).catch(() => this.learned.delete(duid)); }, 4_000).unref(); }
      return this.view(duid);
    },
    start: async (duid, a) => ({ started: await this.start(duid, jobOf(a['job'])) }),
    history: (duid) => this.learn(duid),
    /** How the running clean is going. Null when none is. */
    course: (duid) => {
      const had = this.courses.get(duid);
      if (had && Date.now() - had.at < COURSE) return had.now;
      const now = this.course(duid);
      this.courses.set(duid, { at: Date.now(), now });
      return now;
    },
    /** Leaves a room out of the running clean, or takes that back. now: it was in there and goes on to the next one. */
    skip: async (duid, a) => {
      const id = int(a['id'], 'room', 1, 255), on = a['on'] === undefined ? true : bool(a['on'], 'on');
      this.courses.delete(duid);
      if (!on) { if (this.kept(duid).skip) this.skipping(duid, (s) => { s.rooms = s.rooms.filter((x) => x !== id); }); return { now: false }; }
      const repo = await this.reach(duid);
      if (!canDo(repo.snapshot()).skip) throw new UserError("The robot can't leave out a room");
      const { s, room } = await this.look(repo);
      if (over(s)) throw new UserError("It isn't cleaning right now");
      if (room === id && s.state !== undefined && CLEANING_STATES.has(s.state)) { await this.pass(duid, repo, id); return { now: true }; }
      const events = await this.stepsNow(repo), w = events && wayOf(events, Date.now() / 1000);
      if (w?.todo && !w.todo.includes(id) && w.now !== id && w.going !== id) throw new UserError(w.rooms.some((r) => r.id === id) ? 'It has already cleaned that room' : "That room isn't part of this clean");
      this.skipping(duid, (x) => { x.rooms = [...x.rooms.filter((y) => y !== id), id]; x.passed = x.passed.filter((y) => y !== id); if (x.early?.id === id) x.early = null; });
      void this.mind(duid);
      return { now: false };
    },
    /** Cleans an area right away and then goes on. room: the area is this whole room, so it's left out when its turn comes. */
    areaNow: async (duid, a) => {
      const z = zoneOf(a['zone']), at50 = (n: number) => Math.round(n / 50) * 50, [x1, y1, x2, y2] = [at50(z.x1), at50(z.y1), at50(z.x2), at50(z.y2)];
      const id = a['room'] === undefined || a['room'] === null ? null : int(a['room'], 'room', 1, 255);
      if (Math.min(x2 - x1, y2 - y1) < 500) throw new UserError('That area is too small');
      this.courses.delete(duid);
      const repo = await this.reach(duid);
      if (!canDo(repo.snapshot()).area) throw new UserError("The robot can't do that while it cleans");
      const { s } = await this.look(repo);
      if (s.state === undefined || !CLEANING_STATES.has(s.state)) throw new UserError("It isn't cleaning right now");
      const at = Math.floor(Date.now() / 1000) - 5;
      C.requireOk(await repo.session.sendCommandRaw('app_start_replenish_clean_area', { zones: [[x1, y2, x2, y2, x2, y1, x1, y1]], source: 2 }), 'app_start_replenish_clean_area');
      if (id === null) return;
      this.skipping(duid, (x) => { x.rooms = x.rooms.filter((y) => y !== id); x.early = { id, at }; });
      void this.mind(duid);
    },
    /** The rooms to go over again after this clean, all of them each time. An empty list takes them back. */
    againSet: (duid, a) => {
      const rooms = againOf(a['rooms']), had = this.kept(duid).again;
      if (!rooms.length && !had && this.starting.has(duid)) throw new UserError('It has already started. End the clean to stop it.');
      if (!rooms.length) { if (had) this.change(duid, (k) => { k.again = null; }); return; }
      const repo = this.repo(duid), onMap = repo.map()?.rooms.map((r) => r.id) ?? [];
      if (!had?.over && (repo.snapshot().status.inCleaning ?? 0) === 0) throw new UserError("It isn't cleaning right now");
      if (rooms.some((r) => !onMap.includes(r.id))) throw new UserError('That room is no longer on the map');
      this.change(duid, (k) => { k.again = { rooms, mapFlag: had?.mapFlag ?? repo.currentFloorFlag(), since: had?.over ? had.since : Date.now(), over: had?.over ?? null }; });
    },

    planSave: (duid, a) => {
      this.known(duid);
      const p = planOf(a['plan']);
      this.change(duid, (k) => {
        const was = k.plans.find((x) => x.id === p.id);
        if (!was && k.plans.length >= 50) throw new UserError("That's enough planned cleans. Delete one first.");
        const sameTime = was && was.at === p.at && was.zone === p.zone && was.on === p.on && was.days.join() === p.days.join();
        const next: KeptPlan = { ...p, ran: was?.at === p.at ? was.ran : null, since: sameTime ? was.since : Date.now(), done: was?.done ?? '' };
        if (!sameTime) this.waiting.delete(p.id);
        k.plans = was ? k.plans.map((x) => (x === was ? next : x)) : [...k.plans, next];
      });
      return { id: p.id };
    },
    planDelete: (duid, a) => { const id = idOf(a['id']); this.waiting.delete(id); this.change(duid, (k) => { k.plans = k.plans.filter((p) => p.id !== id); }); },
    planSkip: (duid, a) => {
      const id = idOf(a['id']), date = dateOf(a['date']), skip = bool(a['skip'], 'skip');
      this.change(duid, (k) => {
        const p = k.plans.find((x) => x.id === id);
        if (!p) throw new UserError('That planned clean is no longer there');
        p.skip = [...p.skip.filter((d) => d !== date), ...(skip ? [date] : [])].sort();
      });
    },
    savedSave: (duid, a) => {
      this.known(duid);
      const s = savedOf(a['saved']);
      this.change(duid, (k) => {
        const was = k.saved.some((x) => x.id === s.id);
        if (!was && k.saved.length >= 50) throw new UserError("That's enough saved cleans. Delete one first.");
        k.saved = was ? k.saved.map((x) => (x.id === s.id ? s : x)) : [...k.saved, s];
      });
      return { id: s.id };
    },
    savedDelete: (duid, a) => { const id = idOf(a['id']); this.change(duid, (k) => { k.saved = k.saved.filter((s) => s.id !== id); }); },

    /** The way of cleaning someone set on Clean. Nothing goes to the vacuum before a clean starts. */
    choose: (duid, a) => {
      this.known(duid);
      const choice: Choice = { plan: word<PlanKind>(a['plan'], 'plan', ['same', 'rooms', 'smart']), how: howOf(a['how']) };
      if (JSON.stringify(choice) !== JSON.stringify(this.kept(duid).choice)) this.change(duid, (k) => { k.choice = choice; });
    },

    /** Someone opened the steps after a new map, or doesn't want them. */
    mapSeen: (duid) => { if (this.kept(duid).mapped !== undefined) this.change(duid, (k) => { k.mapped = undefined; }); },

    /** Whether the mops stay in the dock after a clean without mopping. Turning it on tries it afresh. */
    mopsOff: (duid, a) => { const on = bool(a['on'], 'on'); this.change(duid, (k) => { k.mops = { on, worked: null, fails: 0 }; }); },

    /** Other suction, water or route for the rest of the running clean. Its order, like vacuuming first, stays. */
    change: async (duid, a) => {
      const repo = await this.reach(duid), can = canDo(repo.snapshot()), c = codesOf(howOf(a['how']), can);
      const send = (fan: number) => (can.mop ? repo.setCleanMotorMode(fan, c.water, c.mop) : repo.setFanPower(fan));
      try { await send(c.fan); } catch (e) {
        if (c.fan !== MAX_PLUS || !(e instanceof RobotCommandError)) throw e;
        await send(FanPower.MAX);
      }
      await repo.refreshStatus();
    },

    /** Keeps settings for single rooms on the vacuum, without cleaning. */
    keepRooms: async (duid, a) => {
      const repo = await this.reach(duid), job = jobOf({ target: 'all', plan: 'rooms', per: a['per'], how: {} });
      await this.keepRooms(repo, job, canDo(repo.snapshot()), (repo.map()?.rooms ?? []).map((r) => r.id));
    },

    /** Areas that aren't part of the home ('gone'), or where it lowers its tower ('low'). Always all of that kind, see shared/areas.ts. */
    areas: async (duid, a) => {
      const repo = await this.reach(duid), kind = word<AreaKind>(a['kind'], 'kind of area', ['gone', 'low']);
      if (!newFeatureBit(repo.snapshot().newFeatureSet, AREA[kind].bit)) throw new UserError("The robot doesn't have that");
      await repo.saveAreas(kind, zoneList(a['areas'], AREA_ZONE, 64));
    },

    /** Something it marked on the map by itself that a person knows better, see shared/marks.ts: a place where it got stuck, dirt that is none, or all the places that are no carpet. */
    marks: async (duid, a) => {
      const repo = await this.reach(duid), kind = word<'stuck' | 'dirt' | 'rugs'>(a['kind'], 'kind of mark', ['stuck', 'dirt', 'rugs']);
      if (kind === 'rugs') await repo.saveNotRugs(zoneList(a['zones'], 'CARPET', 64));
      else if (kind === 'stuck') await repo.ignoreStuck({ x: int(a['x'], 'place', 0, 65_535), y: int(a['y'], 'place', 0, 65_535) });
      else await repo.ignoreDirt({ type: int(a['type'], 'kind of dirt', 0, 65_535), zone: zoneList([a['zone']], 'CARPET', 1)[0]!, photoId: null });
    },

    /** Its camera's switches, see EYES. With `key` and `on` it turns one on or off, and says what the vacuum reports afterwards. Null is a switch this vacuum doesn't have. */
    camera: async (duid, a) => {
      const repo = await this.reach(duid), s = repo.session, { model, newFeatureSet } = repo.snapshot();
      const ask = async () => { const r = await s.sendCommandRaw('get_camera_status', []); return r.error ? null : cameraOf(r.result); };
      let now = await ask();
      if (now !== null && a['key'] !== undefined) {
        const key = word<Eye>(a['key'], 'switch', EYE_KEYS), on = bool(a['on'], 'on'), has = eyesOf(now, model, newFeatureSet);
        if (has[key] === null) throw new UserError("The robot doesn't have that");
        if (has[key] !== on) {
          if (EYES[key].rest && !over(await this.fresh(repo))) throw new UserError("The robot can't change that while it cleans");
          const no = eyeStop(now, key, on);
          if (no) throw new UserError(no);
          C.requireOk(await s.sendCommandRaw('set_camera_status', [withEye(now, key, on)]), 'set_camera_status');
          now = await ask();
        }
      }
      return eyesOf(now, model, newFeatureSet);
    },

    /** What it leaves out in its quiet hours, 1 = left out. Null when this vacuum doesn't say. With `key` and `on` it changes one of them. */
    quiet: async (duid, a) => {
      const s = (await this.reach(duid)).session;
      const ask = async () => { const r = await C.getDndTimer(s); return r.error ? null : heldOf(r.result); };
      const now = await ask();
      if (now === null || a['key'] === undefined) return now;
      const key = word<Held>(a['key'], 'switch', HELD), on = bool(a['on'], 'on');
      if (now[key] === undefined) throw new UserError("The robot doesn't have that");
      if (now[key] === +on) return now;
      // The command replaces all of them, so the others go back as they came.
      C.requireOk(await s.sendCommandRaw('set_dnd_timer_actions', { ...now, [key]: +on }), 'set_dnd_timer_actions');
      return ask();
    },

    /** When it dries the mop: at = null after washing, else minutes after midnight, every day. Null for a vacuum that can't do that at a set time. */
    drying: async (duid, a) => {
      const repo = await this.reach(duid), s = repo.session;
      if (!newFeatureBit(repo.snapshot().newFeatureSet, 83)) return null;
      const ask = async () => { const r = await C.getDryerSetting(s), o = r.error ? {} : fields(r.result); return typeof o['status'] === 'number' ? o : null; };
      let now = await ask();
      if (now && a['at'] !== undefined) {
        const at = a['at'] === null ? null : int(a['at'], 'time', 0, 1439);
        if (at !== null && now['cron'] && dryAt(now['cron']) === null) throw new UserError('Another app set other days for this. Change it there.');
        const body = { ...now, status: at === null ? 1 : 2, ...(at !== null && { cron: `${at % 60} ${Math.floor(at / 60)} * * *` }) };
        C.requireOk(await C.setDryerSetting(s, body as Parameters<typeof C.setDryerSetting>[1]), 'app_set_dryer_setting');
        await repo.fetchDockSettings();
        now = await ask();
      }
      return now && { timed: now['status'] === 2, at: dryAt(now['cron']) };
    },

    /** Has the dock clean the tray it washes the mop in. */
    tray: async (duid) => {
      const repo = await this.reach(duid), s = await this.fresh(repo);
      if (!cleansTray(s.dockType)) throw new UserError("This dock can't clean its tray by itself");
      if ((s.inCleaning ?? 0) !== 0 || (s.state !== State.CHARGING && s.state !== State.CHARGING_COMPLETE)) throw new UserError('The robot has to be in its dock, with nothing left to do');
      C.requireOk(await repo.session.sendCommand('app_amethyst_self_check'), 'app_amethyst_self_check');
      await repo.refreshStatus();
    },

    /** Alerts on a device: the key it needs, putting it on the list, taking it off, and one to try it out. */
    alertsKey: () => ({ key: this.alerts.key }),
    alertsAdd: (_duid, a) => { this.alerts.add(a['device']); if (!this.app.store.get().notify.enabled) this.app.setNotify({ enabled: true }); },
    alertsDrop: (_duid, a) => this.alerts.drop(str(a['endpoint'], 'endpoint', 2048)),
    alertsTry: async (_duid, a) => {
      if (!await this.alerts.tell({ title: 'VacMITM', body: 'Alerts work on this device.', tag: 'try' }, true, str(a['endpoint'], 'endpoint', 2048))) throw new UserError("The alert didn't go out. Check that the server's computer has internet.");
    },

    otherToggle: (duid, a) => this.changeOther(duid, a, (repo, o) => C.updTimer(repo.session, o.id, !o.on), 'upd_timer'),
    otherDelete: (duid, a) => this.changeOther(duid, a, (repo, o) => C.delTimer(repo.session, o.id), 'del_timer'),
  };

  private known(duid: string): void {
    if (!this.app.deviceSummaries().some((d) => d.duid === duid)) throw new UserError('Your server does not know this vacuum');
  }

  private async changeOther(duid: string, a: Args, f: (repo: VacuumRepository, o: Other) => ReturnType<typeof C.getTimer>, method: string): Promise<void> {
    const id = str(a['id'], 'clean', 64), o = this.others.get(duid)?.list.find((x) => x.id === id && x.kind === 'vacuum');
    if (!o) throw new UserError('That planned clean is no longer there');
    C.requireOk(await f(await this.reach(duid), o), method);
    await this.loadOthers(duid, 0);
  }
}

// ---- The camera's switches ------------------------------------------------------------------

/* The vacuum keeps them in one number (get_camera_status), one or two bits for each. The number holds more than these, like live video,
   and everything we don't know goes back as it came. see: it recognizes things. careful: it keeps more distance from pets and doesn't disturb them.
   light: its lamp, when it's dark. photos: of things in its way. petPhotos: of pets. */
export type Eye = 'see' | 'careful' | 'light' | 'photos' | 'petPhotos';
const PHOTOS = 1 << 10, PHOTOS_AGREED = 1 << 11, PET_PHOTOS = 1 << 14, READ_ONLY = 1 << 15, LOOKS_AROUND = 1 << 6;
/** mask: its own bits. ends: what goes off with it, because it doesn't work without. rest: not while it cleans. */
const EYES: Record<Eye, { mask: number; on: number; off: number; ends: number; rest: boolean }> = {
  see: { mask: 1, on: 1, off: 0, ends: PHOTOS | PET_PHOTOS, rest: true },
  careful: { mask: 1 << 1, on: 1 << 1, off: 0, ends: PET_PHOTOS, rest: true },
  light: { mask: 3 << 3, on: 0, off: 2 << 3, ends: 0, rest: false },
  photos: { mask: PHOTOS, on: PHOTOS, off: 0, ends: PET_PHOTOS, rest: false },
  petPhotos: { mask: PET_PHOTOS, on: PET_PHOTOS, off: 0, ends: 0, rest: true },
};
const EYE_KEYS = Object.keys(EYES) as Eye[];
/* Which models have a switch, by the last part of their name. Photos come with the number itself. */
const models = (s: string) => new Set(s.split(' '));
const LAMP = models('a20 a21 a26 a27 a86 a87 a96 a97 a116 a117 a120 a121 a134 a135 a136 a143 a144 a146 a147 a155 a156 a157 a179 a182 a184 a185 a196 a197 a216 a217 a219 a220 a224 a225 a226 a231 a232 a236 a243 a244 a245 a249 a250 a278 a279 a287 a288 a295 a296 a297 a298 a306 a307 a308 a311 a312 a327 a328 a373 a376 a390 a391');
const PETS = new Set([...LAMP, ...models('a09 a10 a23 a24 a46 a47 a50 a51 a52 a66 a68 a69 a70 a94 a95 t7p a388 a389')]);
const SEES = new Set([...PETS, ...models('a64 a65 a73 a74 a75 a85 a100 a101 a103 a104 a122 a123 a158 a159 a167 a168 a169 a170 a186 a187 a198 a199 a205 a209 a210 a246 a293 a294 a325 a326 a358 a359 a374 a375 a404 a405')]);

/** The number out of the vacuum's answer, or null when this vacuum has no such switches. */
export function cameraOf(result: unknown): number | null {
  const n = Array.isArray(result) ? result[0] : result;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n & (READ_ONLY - 1) : null;
}
/** Photos also need that someone agreed to them once. */
const eyeOn = (camera: number, key: Eye): boolean => (camera & EYES[key].mask) === EYES[key].on && (key !== 'photos' || (camera & PHOTOS_AGREED) !== 0);
export const photosOn = (camera: number): boolean => eyeOn(camera, 'photos');
/** Each switch: on, off, or null when this vacuum doesn't have it */
export function eyesOf(camera: number | null, model: string | null, newFeatureSet: string | null): Record<Eye, boolean | null> {
  const m = model?.split('.').pop() ?? '', has: Record<Eye, boolean> = { see: SEES.has(m), careful: PETS.has(m), light: LAMP.has(m), photos: true, petPhotos: LAMP.has(m) && newFeatureBit(newFeatureSet, 50) };
  return Object.fromEntries(EYE_KEYS.map((k) => [k, camera !== null && has[k] ? eyeOn(camera, k) : null])) as Record<Eye, boolean | null>;
}
/** The same number with one switch on or off. What doesn't work without it goes off too, everything else stays as it is. */
export const withEye = (camera: number, key: Eye, on: boolean): number => { const e = EYES[key]; return on ? (camera & ~e.mask) | e.on | (key === 'photos' ? PHOTOS_AGREED : 0) : ((camera & ~e.mask) | e.off) & ~e.ends; };
/** Why a switch can't be changed now, or ''. */
export function eyeStop(camera: number, key: Eye, on: boolean): string {
  if (((camera >> 12) & 3) === 1) return 'The robot waits for a press on its buttons. Try again in a minute.';
  if (!on) return key === 'see' && camera & LOOKS_AROUND ? "The robot can't turn that off while it looks around by itself" : '';
  if (key === 'photos' || key === 'careful' || key === 'petPhotos') if (!eyeOn(camera, 'see')) return 'Turn on recognizing things first';
  return key === 'petPhotos' && !(eyeOn(camera, 'careful') && photosOn(camera)) ? 'Turn on photos and care around pets first' : '';
}

// ---- Quiet hours, drying, tray --------------------------------------------------------------

/** What it can leave out in its quiet hours: going on after a recharge, its voice, its lights, emptying its dust, drying the mop */
export type Held = 'resume' | 'vol' | 'led' | 'dust' | 'dry';
const HELD: Held[] = ['resume', 'vol', 'led', 'dust', 'dry'];
/** Out of its answer about the quiet hours, only what it names itself. */
export function heldOf(result: unknown): Partial<Record<Held, number>> | null {
  const all = fields(fields(result)['actions']), found = HELD.filter((k) => all[k] === 0 || all[k] === 1);
  return found.length ? Object.fromEntries(found.map((k) => [k, all[k] as number])) : null;
}
/** "30 14 * * *" as minutes after midnight, or null when it isn't one time a day. */
export function dryAt(cron: unknown): number | null {
  const m = typeof cron === 'string' ? /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(cron.trim()) : null, min = m ? +m[2]! * 60 + +m[1]! : -1;
  return m && +m[1]! < 60 && +m[2]! < 24 ? min : null;
}

// ---- The two hooks --------------------------------------------------------------------------

const parts = new WeakMap<App, OwnPart>();
const partOf = (app: App) => { let p = parts.get(app); if (!p) parts.set(app, p = new OwnPart(app)); return p; };

/** For index.ts: planned cleans run from the moment this server is up. */
export const startOwn = (app: App) => partOf(app).run();

/** For vacuumCalls.ts: our own action with this name, or null when it is one of LocalRock Web's. */
export function ownCall(app: App, duid: string, name: string, args: Args): Promise<unknown> | null {
  const calls = partOf(app).calls;
  return Object.prototype.hasOwnProperty.call(calls, name) ? (async () => (await calls[name]!(duid, args)) ?? null)() : null;
}
