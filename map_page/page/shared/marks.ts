import type { MapZone, ParsedMap } from './map.js';
import { sameZones } from './verification.js';

/*
 * What the vacuum marks on its map by itself, besides the things it recognizes: where it keeps getting stuck, drops, dirty spots, and the
 * carpets a person said are none. The page (web/page/marks.js, edit.js) and the server (server/marks.ts reads them, adapt.py puts the changes
 * into LocalRock Web's repository) both use this. Commands, numbers and shapes are those Roborock's app uses.
 */
export interface StuckSpot { x: number; y: number }
/** photoId: it kept a photo, which comes the same way as those of things on the floor. */
export interface DirtSpot { type: number; zone: MapZone; photoId: string | null }
export interface MapMarks { stuck: StuckSpot[]; drops: MapZone[]; dirt: DirtSpot[]; notRugs: MapZone[] }

export const noMarks = (): MapMarks => ({ stuck: [], drops: [], dirt: [], notRugs: [] });
export const marksOf = (map: Pick<ParsedMap, 'marks'>): MapMarks => map.marks ?? noMarks();

/** The one kind of dirt that's dry, so it gets more suction. Every other kind is wet and gets mopped harder. */
export const DRY = 64;

export const sameSpot = (a: StuckSpot, b: StuckSpot) => a.x === b.x && a.y === b.y;
export const sameDirt = (a: DirtSpot, b: DirtSpot) => a.type === b.type && sameZones([a.zone], [b.zone]);

/** The carpets it found by itself, without those a person drew and those that are none. */
export const foundRugs = (map: Pick<ParsedMap, 'seenRugs' | 'carpetAreas' | 'marks'>): MapZone[] =>
  (map.seenRugs ?? []).filter((r) => ![...map.carpetAreas, ...marksOf(map).notRugs].some((z) => sameZones([z], [r])));

const quad = (z: MapZone) => [z.x0, z.y0, z.x1, z.y1, z.x2, z.y2, z.x3, z.y3];
/** Forget one place where it got stuck. */
export const stuckOff = (spot: StuckSpot, mapIndex: number) => ({ method: 'app_set_ignore_stuck_point', params: { map_index: mapIndex, point_data: [[spot.x, spot.y]] } });
/** This wasn't dirt. */
export const dirtOff = (dirt: DirtSpot, mapIndex: number) => ({ method: 'app_ignore_dirty_objects', params: { map_index: mapIndex, data: [{ type: dirt.type, zone: quad(dirt.zone) }] } });
/** Places that are no carpet. Each time all of them: one that's missing here counts as a carpet again. */
export const rugsOff = (zones: MapZone[], mapIndex: number) => ({ method: 'set_ignore_carpet_zone', params: { map_index: mapIndex, zone_data: zones.map(quad) } });

const span = (z: MapZone) => { const x = [z.x0, z.x1, z.x2, z.x3], y = [z.y0, z.y1, z.y2, z.y3]; return { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) }; };
/** Two of these places mustn't lie on each other. What the vacuum has already is never questioned. */
export function rugsStop(zones: MapZone[], was: MapZone[]): string | null {
  const boxes = zones.map(span), old = zones.map((z) => was.some((w) => sameZones([w], [z])));
  const crossed = boxes.some((a, i) => boxes.some((b, k) => k < i && !(old[i] && old[k]) && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0));
  return crossed ? 'That lies on another place you marked as no carpet.' : null;
}
