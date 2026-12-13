// ShipCrop Admin service worker: sirf push notification ke liye.
// Kuch cache nahi karta — admin hamesha fresh live data dikhayega.
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) {}
  const title = data.title || 'ShipCrop — Naya Message';
  const options = {
    body: data.body || 'Admin panel mein naya message aaya hai.',
    icon: '/assets/admin-icon-192.png',
    badge: '/assets/admin-icon-192.png',
    tag: data.tag || 'shipcrop-admin',
    renotify: true,
    data: { url: data.url || '/admin.html' }
  };
  e.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/admin.html';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('admin.html') && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
