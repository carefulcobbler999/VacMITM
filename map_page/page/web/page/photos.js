/* The vacuum's camera: its switches, turning them on or off, and getting the photos it takes of things it steers around. */
import { ask, bare, toast } from './kit.js';
import { call, live, name } from './live.js';

/* eyes: { see, careful, light, photos, petPhotos }, each true, false, or null when this vacuum doesn't have it. Null as a whole: it hasn't said yet. See server/vacmitm.ts. */
let eyes = null, busy = null, of = null, line = Promise.resolve();
const ears = [], tell = () => ears.forEach(f => f()), got = {};     // got: photo id => address of the picture, null while it's on its way
export const onPhotos = f => ears.push(f);
/** Asks the vacuum once. Without an answer it's asked again the next time. */
export function askPhotos() {
  const id = live.duid; if (!id || of === id || !live.snap || bare.on) return; of = id; eyes = null;
  call('camera').then(r => { if (of === id) { eyes = r; tell(); } }, () => { if (of === id) of = null; });
}
/** What is known about one switch: true, false or null */
export const eye = key => bare.on ? false : busy?.key === key ? busy.on : of === live.duid ? eyes?.[key] ?? null : null;
/** The photos of things on the map: are they on, and are they being turned on or off right now? */
export const photosAre = () => of === live.duid ? eyes?.photos ?? null : null, photosSoon = () => busy?.key === 'photos';
/* What someone should know before: [question, text, button] */
const ASK = {
  photos: n => ['Turn on photos?', `${n} then takes a photo of things it steers around while it cleans. This page gets them from it through your own server. Everyone who can sign in here can see them.`, 'Turn on'],
  petPhotos: n => ['Turn on photos of pets?', `${n} then takes a photo when it meets your pet. They stay on it until something asks for them.`, 'Turn on'],
  see: n => ['Turn this off?', `${n} then bumps into small things and drives over cables. Its photos stop too.`, 'Turn off']
};
export async function setEye(key, on) {
  if (busy) return; const id = live.duid, n = name();
  if (on === (key !== 'see') && ASK[key] && !await ask(...ASK[key](n))) return;
  busy = { key, on }; tell();
  try { const r = await call('camera', { key, on }, id); if (of === id) eyes = r; const kept = r?.[key] === on; toast(kept ? 'Saved' : `${n} didn't keep that setting`, !kept); } catch (e) { toast(e.message, true); }
  busy = null; tell();
}
export const setPhotos = on => setEye('photos', on);
/** The address of a photo, or '' while there's none. They come one after the other, because the vacuum sends one at a time. */
export function photoOf(id) {
  if (!id) return ''; const key = live.duid + ' ' + id, duid = live.duid; if (key in got) return got[key] || ''; got[key] = null;
  line = line.then(() => call('fetchObstaclePhoto', { photoId: id }, duid)).then(async pic => { got[key] = URL.createObjectURL(await (await fetch(pic.dataUrl)).blob()); tell(); }).catch(() => {}); return '';
}
