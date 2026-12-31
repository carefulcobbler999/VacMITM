/* Opening maps from the server: a whole one, or only what changed since the last one (server/steps.ts). */
import { legacyGrid } from '../../shared/map.ts';
import { marksOf } from '../../shared/marks.ts';
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export function openMap(dto) {
  const originalGrid = dto.originalGrid ? bytes(dto.originalGrid) : null;
  return { ...dto, originalGrid, grid: originalGrid ? legacyGrid(originalGrid) : bytes(dto.grid), pathMm: dto.pathMm.map(([x, y]) => ({ x, y, angle: 0 })), carpetMask: dto.carpetMask ? bytes(dto.carpetMask) : null,
    obstacles: dto.obstacles ?? [], pathFlags: dto.pathFlags ?? [], eraserZones: dto.eraserZones ?? [], lowZones: dto.lowZones ?? [], zoneLines: dto.zoneLines ?? [], furnitureBlocks: dto.furnitureBlocks ?? [], patrolPoints: dto.patrolPoints ?? [], thresholds: dto.thresholds ?? [], seenRugs: dto.seenRugs ?? [], marks: marksOf(dto) };
}
export function applyStep(map, m) {
  const next = { ...map, ...m.set, version: m.version, pathMm: map.pathMm.slice(0, m.keep).concat(m.add.map(([x, y]) => ({ x, y, angle: 0 }))) };
  if ('carpetMask' in m.set) next.carpetMask = m.set.carpetMask ? bytes(m.set.carpetMask) : null;
  if (m.cells.length) {
    const raw = (map.originalGrid || map.grid).slice(); for (let i = 0; i < m.cells.length; i += 2) raw[m.cells[i]] = m.cells[i + 1];
    if (map.originalGrid) { next.originalGrid = raw; next.grid = legacyGrid(raw); } else next.grid = raw;
  }
  return next;
}
