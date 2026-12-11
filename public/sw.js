self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// A real fetch handler is required for reliable PWA installability in Chrome.
// Keep normal requests network-first; if navigation is offline, reopen the app shell.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(async () => {
      const cached = await caches.match("/");
      return cached || new Response("Ober no está disponible sin conexión. Comprueba tu conexión e inténtalo de nuevo.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }),
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch { payload = { body: event.data ? event.data.text() : "" }; }

  const title = payload.title || "Ober";
  const isIncomingOffer = /offer|ride|delivery|solicitud|viaje|entrega/i.test(String(payload.tag || "") + " " + title);
  const options = {
    body: payload.body || "Tienes una actualización de tu servicio.",
    icon: "/favicon.svg",
    badge: "/favicon.svg",
    tag: payload.tag || "ober-update",
    renotify: true,
    silent: false,
    ...(isIncomingOffer ? { requireInteraction: true, vibrate: [500, 150, 500, 150, 800, 200, 800] } : {}),
    data: { url: payload.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        await client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
