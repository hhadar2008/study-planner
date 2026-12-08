const CACHE_VERSION = "study-planner-v2.3.0";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./renderer.js",
  "./manifest.json",
  "./icon.png",
  "./icon-192.png",
  "./icon-512.png",
  "./firebase-config.js",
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
// Network-First: גרסה עדכנית כשיש אינטרנט, ומהזיכרון כשאין.
// נשמרים רק קבצי האתר וספריות ה-JS של Firebase (כדי שהאפליקציה תיפתח גם offline).
// בקשות התחברות ו-Firestore עוברות ישירות לרשת.
const FIREBASE_SCRIPTS = "https://www.gstatic.com/firebasejs/";

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  if (!sameOrigin && !req.url.startsWith(FIREBASE_SCRIPTS)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
