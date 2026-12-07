const CACHE_VERSION = "study-planner-v1.0.0";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./renderer.js",
  "./manifest.json",
  "./icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey)),
        ),
      ),
  );
  self.clients.claim();
});

// אסטרטגיית Network-First: מושכת מיד גרסה מעודכנת כשיש אינטרנט, ומשתמשת בזיכרון כשאין חיבור
self.addEventListener("fetch", (event) => {
  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        const copy = networkResponse.clone();
        caches
          .open(CACHE_VERSION)
          .then((cache) => cache.put(event.request, copy));
        return networkResponse;
      })
      .catch(() => caches.match(event.request)),
  );
});
