// Nạp vào service worker của app (vite.config.ts > workbox.importScripts).
// Hiện thông báo chung gửi từ /ghost qua Firebase Cloud Messaging (tính năng F).
// Máy chủ gửi phần "data" gồm title, body, link (api/_lib/pushNotify.ts).
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  const data = payload.data || {};
  const title = data.title || (payload.notification && payload.notification.title);
  if (!title) return;
  const body = data.body || (payload.notification && payload.notification.body) || '';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: { link: data.link || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.link) || '/', self.location.origin);
  // Chỉ mở trang trong fundhub, không theo link sang trang khác.
  const link = target.origin === self.location.origin ? target.href : self.location.origin + '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) return open.focus();
      return self.clients.openWindow(link);
    }),
  );
});
