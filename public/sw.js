self.addEventListener('push', (event) => {
  if (!event.data) return;
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, data: { url }, icon: new URL('organizer-icon-192.png', self.registration.scope).href,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.registration.scope);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const window = windows.find((client) => client.url.startsWith(self.registration.scope));
    if (window) {
      await window.navigate(url.href);
      return window.focus();
    }
    return self.clients.openWindow(url.href);
  })());
});
