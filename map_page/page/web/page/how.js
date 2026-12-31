/* How it cleans: what this vacuum offers, and how to say it in words.
   A "how" is { type: 'both'|'vac'|'mop', first, suction, water, route, times }, see server/vacmitm.ts. The levels and their numbers are in shared/levels.ts. */
import { FanPower as F, WaterBoxMode as W, MopRoute as R, isVacuumThenMopSupported, isVacuumThenMopRepeatSupported, isCleanEfficiencySupported, isSmartModeSet, isCustomizeModeSet, newFeatureBit } from '../../shared/codes.ts';
import { MAX_PLUS, fastOf, maxPlusOf, wetOf, waterOf, wordOf, stepOf, levelOf, routeOf, routesOf } from '../../shared/levels.ts';
import { live, name } from './live.js';

export const TYPE = { both: 'Vacuum and mop', vac: 'Vacuum', mop: 'Mop' };
const SUCTION = [['quiet', 'Quiet'], ['standard', 'Standard'], ['strong', 'Strong'], ['max', 'Max'], ['max+', 'Max+']];
const WATER = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['extreme', 'Extreme']];
const ROUTE = { fast: 'Fast', standard: 'Standard', deep: 'Deep', 'deep+': 'Deep+' };
export const HOW = { type: 'both', first: false, suction: 'standard', water: 'medium', route: 'standard', times: 1 };
const FAN = { quiet: F.QUIET, standard: F.BALANCED, strong: F.TURBO, max: F.MAX, 'max+': MAX_PLUS }, WAY = { fast: R.FAST, standard: R.STANDARD, deep: R.DEEP, 'deep+': R.DEEP_PLUS };
const back = (table, code) => Object.keys(table).find(k => table[k] === code);

/** What this vacuum can do. Only what it reports counts, and for Max+ its model. */
export function can(snap = live.snap) {
  const s = snap?.status || {}, bits = snap?.newFeatureSet, mop = s.waterBoxCustomMode !== undefined;
  return { skip: newFeatureBit(bits, 25), area: newFeatureBit(bits, 26), mop, route: mop && snap.mopMode !== null, first: mop && isVacuumThenMopSupported(bits), firstTwice: isVacuumThenMopRepeatSupported(bits), efficiency: isCleanEfficiencySupported(bits), fast: fastOf(snap),
    maxPlus: maxPlusOf(snap?.model), wet: wetOf(bits, !!snap?.supportsWaterSlide), roomTimes: newFeatureBit(bits, 51), smart: !!snap && (snap.supportsSmartPlan || isSmartModeSet(s.fanPower, s.waterBoxCustomMode, snap.mopMode)) };
}
/* What there is to choose from: [[value, name], …]. Water is a slider where the vacuum has fine steps, see picks.js */
export const suctions = (h, c = can()) => c.maxPlus === 'all' || c.maxPlus === 'vac' && h.type === 'vac' ? SUCTION : SUCTION.slice(0, 4);
export const waters = (c = can()) => c.wet.extreme ? WATER : WATER.slice(0, 3);
export const routes = (h, c = can()) => routesOf(h, c).map(k => [k, ROUTE[k]]);
/** "Medium", also for a step near it */
export const waterName = (w, c = can()) => { const k = c.wet.slide ? wordOf(w) : levelOf(w, c.wet); return k[0].toUpperCase() + k.slice(1); };
export const suctionName = k => SUCTION.find(([x]) => x === k)[1];

/** Makes a choice fit this vacuum, so the page never offers or sends something it can't do. */
export function fit(h, c = can()) {
  const o = { ...HOW, ...h }; if (!c.mop) o.type = 'vac'; if (o.type !== 'both' || !c.first) o.first = false;
  if (o.first && !c.firstTwice) o.times = 1; if (!suctions(o, c).some(([v]) => v === o.suction)) o.suction = 'max'; if (!c.wet.slide) o.water = levelOf(o.water, c.wet); o.route = routeOf(o.route, o, c); return o;
}
const typeOf = (fan, water) => fan === F.OFF ? 'mop' : water === undefined || water === W.OFF ? 'vac' : 'both';
/** What it is set to right now, or null when it uses its own plan or one per room. */
export function howNow(snap = live.snap) {
  const s = snap.status, fan = s.fanPower, water = s.waterBoxCustomMode; if (isSmartModeSet(fan, water, snap.mopMode) || isCustomizeModeSet(fan, water, snap.mopMode)) return null;
  return { ...HOW, type: typeOf(fan, water), first: s.cleanSequenceType === 1, suction: back(FAN, fan) || 'standard', water: waterOf(water) || 'medium', route: back(WAY, snap.mopMode) || 'standard' };
}
/** It works by its own plan: it picks the settings itself. */
export const smartNow = (snap = live.snap) => isSmartModeSet(snap?.status.fanPower, snap?.status.waterBoxCustomMode, snap?.mopMode);
/** What it's cleaning with right now, in words. here: { id, name } of the room it's in. A number this page doesn't know is left out, never guessed. */
export function sayNow(here = null, snap = live.snap) {
  const s = snap.status, c = can(snap); if (smartNow(snap)) return name() + ' decides for each room';
  const set = howNow(snap), own = !set && here ? howOfRoom(here.id, snap) : null; if (!set && !own) return 'Each room its own settings';
  const h = set || own, a = [TYPE[h.type]]; if (h.type !== 'mop' && (own || back(FAN, s.fanPower))) a.push(suctionWords(h)); if (h.type !== 'vac' && (own || waterOf(s.waterBoxCustomMode))) a.push(waterWords(h, c));
  if (c.route && h.route !== 'standard') a.push(routeWords(h)); return (own ? here.name + ': ' : '') + a.join(', ');
}
/** One room's own settings, as the vacuum has them stored. */
export function howOfRoom(id, snap = live.snap) {
  const m = snap?.roomCleanModes.find(x => x.segment === id); if (!m) return null; const type = typeOf(m.fanPower, m.waterBoxMode);
  return { ...HOW, type, first: type === 'both' && m.seqType === 1, times: m.repeat === 2 ? 2 : 1, suction: back(FAN, m.fanPower) || 'standard', water: waterOf(m.waterBoxMode) || 'medium', route: back(WAY, m.mopMode) || 'standard' };
}
export const suctionWords = h => (h.suction === 'max+' ? 'Max+' : h.suction) + ' suction', waterWords = (h, c = can()) => waterName(h.water, c).toLowerCase() + ' water', routeWords = h => (h.route === 'deep+' ? 'Deep+' : h.route) + ' route';
const plainOne = h => !h.first && h.suction === 'standard' && stepOf(h.water) === 15 && h.route === 'standard' && h.times === 1;
/** In words: "Vacuum and mop, quiet suction, twice" */
export function sayHow(h, plan = 'same') {
  if (plan === 'smart') return name() + ' decides for each room'; if (plan === 'rooms') return 'Room by room';
  if (plainOne(h)) return TYPE[h.type] + ', standard settings';
  const a = [h.type === 'both' && h.first ? 'Vacuum first, then mop' : TYPE[h.type]];
  if (h.type !== 'mop') a.push(suctionWords(h)); if (h.type !== 'vac') a.push(waterWords(h)); if (h.route !== 'standard' && can().route) a.push(routeWords(h)); if (h.times > 1) a.push(h.times === 2 ? 'twice' : 'three times');
  return a.join(', ');
}
