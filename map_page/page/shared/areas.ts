import { distanceToSegmentMm, zoneContains, type MapZone, type ParsedMap } from './map.js';
import { sameZones } from './verification.js';

/*
 * Two more kinds of areas the vacuum keeps with its map. The page (web/page/edit.js) and the server (adapt.py puts saveAreas into LocalRock Web's
 * repository) both use this.
 *   gone: "Remove" in Roborock's app. Not part of the home, like what the laser saw through a window. The map hides it and the vacuum stays out.
 *   low:  "Under Furniture". The vacuum lowers the tower on its top there to get under it.
 * Commands, numbers and limits are those Roborock's app uses. Each save sends all areas of one kind.
 */
export type AreaKind = 'gone' | 'low';
/** bit: what a vacuum that knows it has in newFeatureSet. */
export const AREA = {
  gone: { bit: 71, method: 'app_set_beautify_blocks', list: 'data' },
  low: { bit: 116, method: 'app_set_low_space_zones', list: 'zone_data' },
} as const;
/** LocalRock Web's name for these areas. Both kinds have it, they are in lists of their own: eraserZones and lowZones. */
export const AREA_ZONE = 'ERASER';
/** How many of each a person can draw */
export const MOST_AREAS = 10;
/** Closer than this to the dock or to the vacuum an area isn't allowed, in mm. */
export const NEAR_DOCK = 500, NEAR_VACUUM = 250;

/** The number in front of each area, kept in MapZone.flags: drawn by a person, found by the vacuum, or found but told to leave it alone (only low). */
export const DRAWN = 0, FOUND = 1, IGNORED = 2;
export const markOf = (z: MapZone) => z.flags ?? DRAWN;

export const areasOf = (map: ParsedMap, kind: AreaKind): MapZone[] => (kind === 'gone' ? map.eraserZones : map.lowZones) ?? [];

/** Both lists have the same areas with the same marks, in any order. */
export function sameAreas(a: MapZone[], b: MapZone[]): boolean {
  const marks = new Set([...a, ...b].map(markOf));
  return [...marks].every((m) => sameZones(a.filter((z) => markOf(z) === m), b.filter((z) => markOf(z) === m)));
}

/** What the command takes. A low area the vacuum found stays without being sent, only the ignored ones have to be named each time. */
export function areaParams(kind: AreaKind, areas: MapZone[], mapIndex: number) {
  const list = kind === 'low' ? areas.filter((z) => markOf(z) !== FOUND) : areas;
  return { map_index: mapIndex, [AREA[kind].list]: list.map((z) => [markOf(z), z.x0, z.y0, z.x1, z.y1, z.x2, z.y2, z.x3, z.y3]) };
}

/** Does the vacuum's new map show what was sent? It may have found another low area by itself in the meantime. */
export function areasSaved(kind: AreaKind, sent: MapZone[], now: MapZone[]): boolean {
  if (kind === 'gone') return sameZones(sent, now);
  const of = (list: MapZone[], mark: number) => list.filter((z) => markOf(z) === mark);
  return sameZones(of(sent, DRAWN), of(now, DRAWN)) && !of(sent, IGNORED).some((z) => of(now, FOUND).some((f) => sameZones([z], [f])));
}

/** Is this place in the area or closer than `mm` to it? */
export const touches = (z: MapZone, at: { x: number; y: number } | null, mm: number): boolean => at !== null && (zoneContains(z, at.x, at.y)
  || ([[z.x0, z.y0, z.x1, z.y1], [z.x1, z.y1, z.x2, z.y2], [z.x2, z.y2, z.x3, z.y3], [z.x3, z.y3, z.x0, z.y0]] as const).some((s) => distanceToSegmentMm(at.x, at.y, ...s) < mm));

/** Why these areas can't take the place of what the vacuum has, or null. What it has already is never questioned. */
export function areaStop(kind: AreaKind, areas: MapZone[], map: ParsedMap): string | null {
  const was = areasOf(map, kind), fresh = areas.filter((z) => !was.some((w) => sameZones([w], [z])));
  // Everything is replaced at once, so a mark nobody knows must not go back as something else.
  if (kind === 'low' && was.some((z) => markOf(z) > IGNORED)) return "The robot has an area of a kind this app doesn't know, so nothing was changed.";
  if (areas.filter((z) => markOf(z) === DRAWN).length > Math.max(MOST_AREAS, was.filter((z) => markOf(z) === DRAWN).length)) return `The robot can't keep more than ${MOST_AREAS} of these areas.`;
  if (fresh.some((z) => touches(z, map.chargerMm, NEAR_DOCK))) return 'That area is too close to the dock.';
  if (fresh.some((z) => touches(z, map.robotMm, NEAR_VACUUM))) return 'The robot stands in that area.';
  return null;
}
