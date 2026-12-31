/* Runs in the browser also while VacMITM is closed. It shows the alerts the server sends (see server/push.ts), and opens the map when one is tapped. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let a = {}; try { a = e.data.json(); } catch { /* an empty one still has to be shown, browsers insist on that */ }
  e.waitUntil(self.registration.showNotification(a.title || 'VacMITM', { body: a.body || 'Open VacMITM to see what happened.', tag: a.tag || 'vacmitm', renotify: true, icon: '/admin/icons/192.png' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => { const open = all.find(c => c.frameType !== 'nested' && new URL(c.url).pathname === '/admin'); return open ? open.focus() : self.clients.openWindow('/admin#map'); }));
});
