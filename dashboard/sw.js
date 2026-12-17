self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'LPG Guard', body: event.data ? event.data.text() : 'Ada update dari LPG Guard.' };
  }
  const danger = data.level === 'danger';
  const title = data.title || 'LPG Guard';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || 'Ada update dari perangkat LPG Guard.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      requireInteraction: danger,
      vibrate: danger ? [300, 120, 300, 120, 600] : [150],
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of wins) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus();
          if (typeof client.navigate === 'function') {
            try {
              await client.navigate(target);
            } catch {
              // biarkan fokus tetap di jendela yang sudah terbuka
            }
          }
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
