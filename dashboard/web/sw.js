self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  if (!e.data) return;
  const p = e.data.json();
  e.waitUntil(
    self.registration.showNotification(p.title, {
      body: p.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: p.tag,
      data: { url: p.url },
      renotify: true,
      requireInteraction: p.url.startsWith('/riwayat/'),
    }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin);
  if (url.origin !== location.origin) return;
  e.waitUntil(
    (async () => {
      const tabs = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs.find((t) => t.url === url.href);
      if (tab) await tab.focus();
      else await clients.openWindow(url.href);
    })(),
  );
});
