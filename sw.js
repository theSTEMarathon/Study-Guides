/* Study Guide: service worker. Shows reminders, including when the app is closed. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => e.waitUntil((async () => {
  let items = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    const r = await fetch('api/push/pending', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub && sub.endpoint }) });
    if (r.ok) items = (await r.json()).items;
  } catch { /* offline: fall through to the general message */ }
  // Browsers require every push to show something.
  if (!items.length && !(await self.registration.getNotifications()).length) items = [{ key: 'open', title: 'Study Guide', body: 'You have a new study reminder.' }];
  await Promise.all(items.map(n => self.registration.showNotification(n.title, { body: n.body, tag: n.key, icon: 'icon.png', badge: 'icon.png', data: { session: n.session || '' } })));
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.session;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.length) { await open[0].focus(); return open[0].postMessage({ session: id }); }
    return self.clients.openWindow('./#' + (id ? 'session/' + id : 'dashboard'));
  })());
});
