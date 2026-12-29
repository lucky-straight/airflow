// Keeps the app at hand without a connection, and shows a notice when the relay says that something arrived.
const CACHE = 'airflow-__BUILD__', SHELL = [/*__FILES__*/]
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname === '/frame.html') return
  // The page comes from the network when there is one, so that a new version is seen at once. Files carry their version in the name.
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('/')))
  else e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request)))
})
// The notice is empty on purpose: the services that carry it must not learn who wrote, or what.
const WORDS = { it: 'Hai un messaggio nuovo', es: 'Tienes un mensaje nuevo', fr: 'Tu as un nouveau message', de: 'Du hast eine neue Nachricht' }
self.addEventListener('push', (e) => e.waitUntil(self.registration.showNotification('Airflow', { body: WORDS[navigator.language.slice(0, 2)] || 'You have a new message', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'airflow' })))
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => { const c = all[0], to = e.notification.data; if (!c) return self.clients.openWindow(to ? `/#show/${to.space}/${to.channel}` : '/'); if (to) c.postMessage({ show: to }); return c.focus() }))
})
