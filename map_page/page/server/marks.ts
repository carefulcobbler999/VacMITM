import type { MapZone, ZoneKind } from '../shared/map.js';
import type { DirtSpot, MapMarks, StuckSpot } from '../shared/marks.js';

/*
 * Reads what the vacuum marked on its map by itself, see shared/marks.ts. LocalRock Web skips these parts of a map. adapt.py hands them over from its parser.
 * Everything is in millimeters, two bytes per number. A part that's shorter than it says is read as far as it goes.
 */
export const NOT_RUGS = 19, STUCK = 29, DROPS = 30, DIRT_OLD = 42, DIRT_OFF = 43, DIRT = 45;
export const MARK_BLOCKS: ReadonlySet<number> = new Set([NOT_RUGS, STUCK, DROPS, DIRT_OLD, DIRT_OFF, DIRT]);
/** data: what's in the part, count: how many entries it says it has. */
export type MarkBlocks = Map<number, { data: Buffer; count: number }>;

const zoneAt = (b: Buffer, p: number, kind: ZoneKind): MapZone => {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = Array.from({ length: 8 }, (_, i) => b.readUInt16LE(p + i * 2)) as [number, number, number, number, number, number, number, number];
  return { x0, y0, x1, y1, x2, y2, x3, y3, kind };
};
/** Each entry of a part, as the place where it begins. */
const entries = <T>(blocks: MarkBlocks, type: number, size: number, read: (b: Buffer, p: number) => T): T[] => {
  const b = blocks.get(type); if (!b) return [];
  return Array.from({ length: Math.min(b.count, Math.floor(b.data.length / size)) }, (_, i) => read(b.data, i * size));
};
/** Dirt: its kind, four corners and, in the newer form, the name of a photo when there is one. */
function dirtOf(blocks: MarkBlocks, type: number): DirtSpot[] {
  const b = blocks.get(type); if (!b?.count) return [];
  const size = type === DIRT ? Math.floor(b.data.length / b.count) : 18; if (size < 18) return [];
  return entries(blocks, type, size, (d, p) => ({ type: d.readUInt16LE(p), zone: zoneAt(d, p + 2, 'CARPET'), photoId: size >= 34 && d[p + 18] !== 0 ? d.toString('ascii', p + 18, p + 34).replace(/\0+$/, '') : null }));
}

export function marksFrom(blocks: MarkBlocks): MapMarks {
  const off = dirtOf(blocks, DIRT_OFF), fresh = dirtOf(blocks, DIRT), same = (a: DirtSpot, b: DirtSpot) => a.type === b.type && JSON.stringify(a.zone) === JSON.stringify(b.zone);
  return {
    stuck: entries<StuckSpot>(blocks, STUCK, 6, (b, p) => ({ x: b.readUInt16LE(p), y: b.readUInt16LE(p + 2) })),
    drops: entries(blocks, DROPS, 16, (b, p) => zoneAt(b, p, 'NO_GO')),
    dirt: (fresh.length ? fresh : dirtOf(blocks, DIRT_OLD)).filter((d) => !off.some((o) => same(o, d))),
    notRugs: entries(blocks, NOT_RUGS, 16, (b, p) => zoneAt(b, p, 'CARPET')),
  };
}
