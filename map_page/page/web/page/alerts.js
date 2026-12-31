/* Alerts on this device, also while the page is closed. The server sends them through the browser maker's push service, see server/push.ts.
   This page sits in a frame of the dashboard. Phones give these rights to the page on the outside, so everything is asked for there. */
import { keep } from './kit.js';
import { call } from './live.js';

const W = (() => { try { return window.top.document ? window.top : window; } catch { return window; } })();
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
/** 'ok', 'denied' (the person said no before), 'iphone' (has to be opened from the home screen), 'https' or 'none' */
export const support = () => !W.isSecureContext ? 'https' : 'serviceWorker' in W.navigator && 'PushManager' in W && 'Notification' in W ? W.Notification.permission === 'denied' ? 'denied' : 'ok' : apple ? 'iphone' : 'none';
/** Is it on for this device? */
export const onHere = () => support() === 'ok' && W.Notification.permission === 'granted' && keep.get('push', false);

const worker = async () => { await W.navigator.serviceWorker.register(new URL('alerts-worker.js', location.href).pathname); const r = await W.navigator.serviceWorker.getRegistration(new URL('./', location.href).pathname); for (let i = 0; !r.active && i < 50; i++) await new Promise(ok => setTimeout(ok, 100)); return r; };
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const same = (a, b) => !!a && new Uint8Array(a).join() === b.join();
/* The address this browser gets its alerts at. A new one is made if there is none, or if the server has a new key. */
async function subscription() {
  const { key } = await call('alertsKey'), mine = bytes(key), { pushManager } = await worker(); let sub = await pushManager.getSubscription();
  if (sub && !same(sub.options?.applicationServerKey, mine)) { await sub.unsubscribe(); sub = null; }
  return sub || pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: mine });
}
/** Turns it on. Has to be called right from a tap, because the browser asks the person first. Resolves to false when they say no. */
export async function turnOn() {
  if (await W.Notification.requestPermission() !== 'granted') return false;
  const sub = (await subscription()).toJSON(); await call('alertsAdd', { device: sub }); keep.set('push', true); await call('alertsTry', { endpoint: sub.endpoint }); return true;
}
export async function turnOff() {
  keep.set('push', false); const r = await W.navigator.serviceWorker.getRegistration(new URL('./', location.href).pathname), sub = await r?.pushManager.getSubscription(); if (!sub) return;
  await call('alertsDrop', { endpoint: sub.endpoint }); await sub.unsubscribe();
}
/** Once per visit: browsers may change the address by themselves, and the server forgets one that stopped working. */
let renewed = false;
export function renew() { if (renewed || !onHere()) return; renewed = true; subscription().then(s => call('alertsAdd', { device: s.toJSON() })).catch(() => { renewed = false; }); }
