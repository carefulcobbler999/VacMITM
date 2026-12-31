/* Starts the page: loads every screen, connects, and tells the open screen when something changed. */
import './page.css'; import './schedule-history.css'; import './dock-settings.css';
import { TAB, tab, go } from './kit.js';
import { on, connect } from './live.js';
import './map.js'; import './edit.js'; import './schedule.js'; import './history.js'; import './dock.js'; import './settings.js'; import './setup.js';
import { out, ready } from './shell.js';

/* The menu is on the page around this one. Whoever comes here by the address goes there, unless they ask for this page alone. */
if (window.parent === window && !/[?&]alone\b/.test(location.search)) location.replace('/admin#' + (location.hash.slice(1) || 'map'));
else {
  on('vac map own', (_, what) => TAB[tab]?.live?.(what));
  connect(); ready();
  if (!tab) go(location.hash.slice(1) || out?.wants?.() || 'map');
}
