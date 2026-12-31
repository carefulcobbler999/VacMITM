import { CLEANING_STATES } from '../shared/codes.js';
import { roomIdAtCell, type ParsedMap } from '../shared/map.js';
import type { CleanTimelineEvent } from '../shared/history.js';

/*
 * How a clean is going, from the steps the vacuum writes down itself (get_rt_clean_detail while it cleans, get_clean_detail afterwards).
 * Every step has a number, e.type. The ones used here, as a Qrevo Edge 3 Pro sends them:
 *   41 drives to a room · 42 begins it · 43 is done with it · 47 with field 471: the rooms that still come · 11 goes from one state to another
 *   61 begins something in between, with field 611: why (1 and 2: an area someone added) · 62 goes back to what it was doing
 */

/** One room of a clean. secs: how long it really cleaned there, without breaks. to: null until it's done. route and times as the vacuum numbers them. */
export interface RoomRun { id: number; from: number; to: number | null; secs: number; route: number; times: number }
/** now: the room it's in. going: the room it drives to. todo: the rooms after that, not in their order, or null while it hasn't said. */
export interface Way { rooms: RoomRun[]; now: number | null; going: number | null; todo: number[] | null; between: boolean; route: number; times: number }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Rooms have the numbers 1 to 31. Higher ones are its extra rounds. */
const isRoom = (id: number | null): id is number => id !== null && id >= 1 && id <= 31;
const ADDED = new Set([1, 2]);

/** Reads the steps up to now (seconds). */
export function wayOf(events: CleanTimelineEvent[], now: number): Way {
  const w: Way = { rooms: [], now: null, going: null, todo: null, between: false, route: 0, times: 1 };
  let busy = true, from = 0;
  const here = () => (w.now === null ? undefined : w.rooms.find((r) => r.id === w.now));
  // Adds the time since the last step to the room it's in, unless it had a break or did something in between.
  const count = (t: number) => { const r = here(); if (r && busy && !w.between) r.secs += Math.max(0, t - from); from = Math.max(from, t); };
  for (const e of events) {
    const f = (k: number) => num(e.fields[k]);
    count(e.time);
    if (e.type === 25 && f(252) !== null) { w.route = f(5) ?? 0; w.times = f(6) ?? 1; }
    else if (e.type === 11 && f(112) !== null) busy = CLEANING_STATES.has(f(112)!);
    else if (e.type === 41 && isRoom(f(2))) w.going = f(2);
    else if (e.type === 42 && isRoom(f(2)) && f(421) !== null) {
      const id = f(2)!, had = w.rooms.find((r) => r.id === id);
      if (had) had.to = null; else w.rooms.push({ id, from: e.time, to: null, secs: 0, route: f(5) ?? w.route, times: f(6) ?? w.times });
      w.now = id; w.going = null; busy = true; w.between = false;
    } else if (e.type === 43 && isRoom(f(2))) { const r = w.rooms.find((x) => x.id === f(2)); if (r) r.to = e.time; if (w.now === f(2)) w.now = null; }
    else if (e.type === 47 && Array.isArray(e.fields[471])) w.todo = (e.fields[471] as unknown[]).filter((x): x is number => isRoom(num(x)));
    else if (e.type === 61 && ADDED.has(f(611) ?? 0)) w.between = true;
    else if (e.type === 62) w.between = false;
  }
  count(now);
  return w;
}

/** Is an area that someone added at that time (seconds) done? */
export function areaDone(events: CleanTimelineEvent[], since: number): boolean {
  const i = events.findIndex((e) => e.time >= since && e.type === 61 && ADDED.has(num(e.fields[611]) ?? 0));
  return i >= 0 && events.slice(i + 1).some((e) => e.type === 62);
}

// ---- How long a room takes ------------------------------------------------------------------

/** Seconds per room from its last cleans, newest last: { "map.room.route.times": [748, 731] } */
export type Took = Record<string, number[]>;
const KEPT = 3;
const nameOf = (map: number, r: Pick<RoomRun, 'id' | 'route' | 'times'>) => `${map}.${r.id}.${r.route}.${r.times}`;
export const middle = (l: number[]) => { const a = [...l].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2; };

/** Adds the rooms of a finished clean to what is known. */
export function learnt(took: Took, map: number, way: Way): Took {
  const out = { ...took };
  for (const r of way.rooms) if (r.to !== null && r.secs >= 20) { const k = nameOf(map, r); out[k] = [...(out[k] ?? []), Math.round(r.secs)].slice(-KEPT); }
  return out;
}

/** The size of every room on the map, in m². */
export function sizesOf(map: ParsedMap): Record<number, number> {
  const out: Record<number, number> = {};
  for (let i = 0; i < map.grid.length; i++) { if (!map.grid[i]) continue; const id = roomIdAtCell(map, i); if (id) out[id] = (out[id] ?? 0) + 0.0025; }
  return out;
}

/** Driving from one room to the next. */
const DRIVE = 20;

/**
 * How long this clean still takes, and how long it took until now, in seconds. Each room counts with the time it took before.
 * A room it doesn't know yet counts by its size, once two other rooms tell how fast it is. Null when that isn't known either.
 */
export function leftOf(w: Way, out: number[], took: Took, map: number, size: Record<number, number>): { left: number; spent: number } | null {
  if (!w.todo) return null;
  const known = (id: number) => { const l = took[nameOf(map, { id, route: w.route, times: w.times })]; return l?.length ? middle(l) : null; };
  const paces: number[] = [];
  for (const id of Object.keys(size).map(Number)) {
    const run = w.rooms.find((r) => r.id === id && r.to !== null && r.secs >= 20), secs = run ? run.secs : known(id);
    if (secs !== null && size[id]! >= 1) paces.push(secs / size[id]!);
  }
  const takes = (id: number) => known(id) ?? (paces.length >= 2 && size[id] ? middle(paces) * size[id]! : null);
  let left = 0;
  for (const id of new Set([...w.todo, ...(w.going === null ? [] : [w.going])])) {
    if (out.includes(id) || id === w.now) continue;
    const t = takes(id);
    if (t === null) return null;
    left += t + DRIVE;
  }
  if (w.now !== null && !out.includes(w.now)) {
    const t = takes(w.now), r = w.rooms.find((x) => x.id === w.now)!;
    if (t === null) return null;
    left += Math.max(30, t - r.secs);
  }
  return { left: Math.round(left), spent: Math.round(w.rooms.reduce((s, r) => s + r.secs + DRIVE, 0)) };
}

/** What app_get_clean_estimate_info says: the vacuum's own guess, by size alone. Used until the rooms are known. */
export function guessOf(result: unknown): number | null {
  const o = (typeof result === 'object' && result !== null ? (result as Record<string, unknown>)['clean_estimate'] : null) as Record<string, unknown> | null;
  const left = o ? num(o['remaining_time']) : null, all = o ? num(o['total_time']) : null;
  return left !== null && all !== null && all > 0 && left >= 0 && left <= 24 * 3600 ? Math.round(left) : null;
}

/** The battery at which it stops to charge, with some room to spare. */
const KEEP = 18;
/** Will the battery run out before it's done? had: what it was at the start. Only said once enough was used to know how fast it goes. */
export function short(had: number | undefined, battery: number | undefined, spent: number, left: number): boolean {
  if (had === undefined || battery === undefined || had - battery < 8 || spent < 300) return false;
  return battery - ((had - battery) / spent) * left < KEEP;
}
