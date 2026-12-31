import { MopRoute, newFeatureBit } from './codes.js';

/*
 * The levels of suction and water and the ways to drive, and which vacuum has which. The page (web/page/how.js) and our
 * part of the server (server/vacmitm.ts) both use this, so a level can never be offered in one and be unknown to the other.
 */

// ---- Suction --------------------------------------------------------------------------------

export type Suction = 'quiet' | 'standard' | 'strong' | 'max' | 'max+';
/** The number for Max+. FanPower in codes.ts has the others. */
export const MAX_PLUS = 108;

const list = (s: string) => new Set(s.split(' '));
/* The models that have it, by the last part of their name. The vacuum doesn't report this itself. */
const VACUUM_ONLY = list('a20 a21 a26 a27 a46 a47 a50 a51 a52 a62 a64 a65 a66 a68 a69 a70 a74 a75 a86 a87 a94 a95 a96 a97 a100 a101 a103 a104 a116 a117 a120 a121 a122 a123 a134 a135 a136 a143 a144 a146 a147 a155 a156 a157 a158 a159 a167 a168 a169 a170 a179 a182 a184 a185 a186 a187 a196 a197 a198 a199 a205 a209 a210 a216 a217 a219 a220 a224 a225 a226 a231 a232 a236 a243 a244 a245 a246 a249 a250 a278 a279 a287 a288 a293 a294 a295 a296 a297 a298 a306 a307 a308 a311 a312 a325 a326 a327 a328 a358 a359 a373 a374 a375 a376 a388 a389 a390 a391 a404 a405');
const ALWAYS = list('a72 a73 a84 a85 a124 a125 a139 a140');
/** Max+: '' = it doesn't have it, 'vac' = only when it doesn't mop, 'all' = always. */
export function maxPlusOf(model: string | null | undefined): '' | 'vac' | 'all' {
  const m = model?.split('.').pop() ?? '';
  return ALWAYS.has(m) ? 'all' : VACUUM_ONLY.has(m) ? 'vac' : '';
}

// ---- Water ----------------------------------------------------------------------------------

/** Vacuums with a slider have 30 steps. The words are the seven parts of it, in the middle of each. */
export const WATERS = { slight: 1, low: 5, gentle: 10, medium: 15, moderate: 20, high: 25, extreme: 30 } as const;
export type WaterWord = keyof typeof WATERS;
/** A word, or a step from 1 to 30 in between. */
export type Water = WaterWord | number;
export const STEPS = 30;
/** The highest step of each part */
const UP_TO: [WaterWord, number][] = [['slight', 3], ['low', 7], ['gentle', 12], ['medium', 17], ['moderate', 22], ['high', 27], ['extreme', STEPS]];

export const isWater = (v: unknown): v is Water => typeof v === 'string' ? Object.prototype.hasOwnProperty.call(WATERS, v) : typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= STEPS;
export const stepOf = (w: Water): number => (typeof w === 'number' ? w : WATERS[w]);
export const wordOf = (w: Water): WaterWord => (typeof w === 'string' ? w : UP_TO.find(([, top]) => w <= top)?.[0] ?? 'extreme');
/** A step as it is kept: the word where it is exactly the middle of a part. */
export const waterAt = (step: number): Water => { const word = wordOf(step); return WATERS[word] === step ? word : step; };

/** slide: it has the slider. extreme: it has three levels and Extreme on top. */
export interface Wet { slide: boolean; extreme: boolean }
export const wetOf = (newFeatureSet: string | null | undefined, slide: boolean): Wet => ({ slide, extreme: !slide && newFeatureBit(newFeatureSet, 45) });
/** The closest level a vacuum without the slider has. */
export const levelOf = (w: Water, wet: Wet): 'low' | 'medium' | 'high' | 'extreme' => { const n = stepOf(w); return n <= 10 ? 'low' : n <= 20 ? 'medium' : wet.extreme && wordOf(w) === 'extreme' ? 'extreme' : 'high'; };

const LEVELS = { low: 201, medium: 202, high: 203, extreme: 208 } as const;
/** The number the vacuum takes for it */
export const waterCode = (w: Water, wet: Wet): number => (wet.slide ? 220 + stepOf(w) : LEVELS[levelOf(w, wet)]);
/** What a number from the vacuum means, or null when it is no amount of water (off, its own plan, room by room). A vacuum with the slider may tell 201 as 225. */
export function waterOf(code: number | null | undefined): Water | null {
  if (typeof code !== 'number') return null;
  if (code > 220 && code <= 220 + STEPS) return waterAt(code - 220);
  return (Object.keys(LEVELS) as (keyof typeof LEVELS)[]).find((k) => LEVELS[k] === code) ?? null;
}
export const sameWater = (a: number | null | undefined, b: number | null | undefined): boolean => { const x = waterOf(a), y = waterOf(b); return x === null || y === null ? a === b : x === y; };

// ---- The way it drives ----------------------------------------------------------------------

export type Route = 'fast' | 'standard' | 'deep' | 'deep+';
export type Type = 'both' | 'vac' | 'mop';
/**
 * What decides the routes. fast: it has Fast. efficiency: it has Deep+ for every kind of clean, and no Deep.
 */
export interface Ways { fast: boolean; efficiency: boolean }
/** Fast counts when the vacuum reports it, and also when it's set to Fast right now, as a whole or for a room: then it knows it. */
export const fastOf = (s: { newFeatureSet?: string | null; mopMode?: number | null; roomCleanModes?: readonly { mopMode?: number | null }[] } | null | undefined): boolean =>
  newFeatureBit(s?.newFeatureSet, 8) || s?.mopMode === MopRoute.FAST || !!s?.roomCleanModes?.some((m) => m.mopMode === MopRoute.FAST);
/** The routes for one kind of clean. Without `efficiency` the deep ones are only for mopping. */
export const routesOf = (h: { type: Type; first: boolean }, { fast, efficiency }: Ways): Route[] => [...(fast ? ['fast' as const] : []), 'standard', ...(efficiency ? ['deep+' as const] : h.type === 'vac' || h.first ? [] : ['deep' as const, 'deep+' as const])];
/** The same route, or the closest this kind of clean has. */
export const routeOf = (route: Route, h: { type: Type; first: boolean }, ways: Ways): Route => { const all = routesOf(h, ways); return all.includes(route) ? route : route === 'deep' && all.includes('deep+') ? 'deep+' : 'standard'; };
