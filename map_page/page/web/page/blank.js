/* Before a vacuum is added, every screen still opens and shows what it has. This stands in for the vacuum then: it has every option, so every row
   appears, but no answers. The screens ask bare.on (kit.js) and leave out each value: no battery, no hours, nothing chosen. Nothing can be pressed. */
import { FEATURE_DEFS } from '../../shared/features.ts';

const replaced = new Set(FEATURE_DEFS.map(d => d.replaces).filter(Boolean));       // older options that a newer one took the place of
const never = { enabled: false, startHour: 0, startMinute: 0, endHour: 0, endMinute: 0 };
export const BLANK = {
  duid: null, name: '', model: null, featureSet: String(2 ** 25), newFeatureSet: 'F'.repeat(48), supportsSmartPlan: false, supportsWaterSlide: false,
  status: { dockType: 3, waterBoxCustomMode: 202 }, mopMode: 300, floorMaps: [], floorMapsLoaded: true, currentFloorFlag: 0, unsavedMap: false, offlineMap: false, lastKnown: null,
  roomCleanModes: [], roomCleanModesLoaded: true, defaultCleanOrder: [], cleanHistory: [], cleanSummary: null, timers: [], roomTags: {},
  consumables: { mainBrushWorkTime: 0, sideBrushWorkTime: 0, filterWorkTime: 0, sensorDirtyTime: 0, cleaningBrushWorkTime: 0, strainerWorkTime: 0 },
  robotSettings: { volume: 0, childLock: false, ledEnabled: false, carpetMode: 0 },
  dockSettings: { washMode: 0, smartWash: { mode: 1, intervalSeconds: 0 }, autoEmptyMode: 0, mopDrying: false, dryTimeSeconds: 7200, washWaterTemperature: 0 },
  dnd: never, valley: never, voice: { enabled: false, languageCode: null, currentSid: null }, voiceInstall: null, furnitureSupport: 'SUPPORTED',
  features: FEATURE_DEFS.filter(d => !replaced.has(d.id)).map(d => ({ id: d.id, value: 0 }))
};
