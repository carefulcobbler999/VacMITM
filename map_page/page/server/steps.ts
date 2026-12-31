import type { MapDto } from '../shared/api.js';

/*
 * Maps for our own page while the vacuum drives. A whole map is some hundred KB and most of it is the same as two seconds ago, which is too much for a
 * phone away from home. So after the first one only what changed is sent. LocalRock Web's own screens still get whole maps.
 */

/** keep, add: how much of the path so far stays, and the points after it. cells: [place, value, place, value, …] in the grid. set: other fields that changed. */
export interface MapStep { t: 'step'; duid: string; version: number; keep: number; add: Array<[number, number]>; cells: number[]; set: Partial<MapDto> }

/** With more new squares than this the whole map is hardly bigger. */
const MOST_CELLS = 4_000;
const OWN_WAY = new Set<string>(['version', 'pathMm', 'grid', 'originalGrid']);

/** What changed from one map to the next, or null when the whole map has to be sent. */
export function stepOf(duid: string, was: MapDto, now: MapDto): MapStep | null {
  if (was.width !== now.width || was.height !== now.height || was.pixelOffsetLeft !== now.pixelOffsetLeft || was.pixelOffsetTop !== now.pixelOffsetTop || (was.originalGrid === null) !== (now.originalGrid === null)) return null;
  const a = was.originalGrid ?? was.grid, b = now.originalGrid ?? now.grid, cells: number[] = [];
  if (a !== b) {
    const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64');
    if (x.length !== y.length) return null;
    for (let i = 0; i < y.length; i++) if (x[i] !== y[i]) cells.push(i, y[i]!);
    if (cells.length > MOST_CELLS * 2) return null;
  }
  let keep = 0;
  const most = Math.min(was.pathMm.length, now.pathMm.length);
  while (keep < most && was.pathMm[keep]![0] === now.pathMm[keep]![0] && was.pathMm[keep]![1] === now.pathMm[keep]![1]) keep++;
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(now)) if (!OWN_WAY.has(k) && JSON.stringify(v) !== JSON.stringify(was[k as keyof MapDto])) set[k] = v;
  return { t: 'step', duid, version: now.version, keep, add: now.pathMm.slice(keep), cells, set: set as Partial<MapDto> };
}

/** One per open page: remembers the last map it got. */
export class Steps {
  private readonly last = new Map<string, MapDto>();

  /** The message to send for this map: the whole of it, or only what changed. fresh: the page starts anew and has nothing yet. */
  next(duid: string, map: MapDto | null, fresh = false): MapStep | { t: 'map'; duid: string; map: MapDto | null } {
    const was = fresh ? undefined : this.last.get(duid);
    if (map) this.last.set(duid, map); else this.last.delete(duid);
    return (was && map && stepOf(duid, was, map)) || { t: 'map', duid, map };
  }
}
