const CACHE_NAME = "study-planner-v75-2026-12";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./firebase-config.js",
  "./prefs.js",
  "./hebdate.js",
  "./calendar.js",
  "./examplan.js",
  "./autostudy.js",
  "./voucher.js",
  "./notify.js",
  "./renderer.js",
  "./settings.js",
  "./gender.js",
  "./profile.js",
  "./teams.js",
  "./i18n.js",
  "./forum.js",
  "./chat.js",
  "./screenshare.js",
  "./flashcards.js",
  "./push.js",
  "./msgformat.js",
  "./msg.css",
  "./auth-help.js",
  "./ai.js",
  "./gemini-client.js",
  "./ai-files.js",
  "./music.js",
  "./manifest.json",
  "./icon.png",
  "./icon-192.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      // קובץ אחד שחסר לא יפיל את כל ההתקנה
      .then((cache) =>
        Promise.all(STATIC_ASSETS.map((u) => cache.add(u).catch(() => {}))),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// התראת Push מהשרת (Cloud Functions), גם כשהאפליקציה סגורה
self.addEventListener("push", (event) => {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch (_) {
    p = { data: { body: event.data?.text() || "" } };
  }
  const d = { ...(p.notification || {}), ...(p.data || {}) };
  const title = d.title || "מתכנן לימודים";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((list) => {
        // האפליקציה פתוחה מול העיניים: היא כבר מציגה את זה בעצמה
        if (list.some((c) => c.visibilityState === "visible" && c.focused)) return;
        return self.registration.showNotification(title, {
          body: d.body || "",
          icon: "icon-192.png",
          badge: "icon-192.png",
          dir: "rtl",
          lang: "he",
          tag: d.tag || "push",
          renotify: true,
          data: { url: d.url || "./index.html" },
        });
      }),
  );
});

// לחיצה על התראה: חוזרים ללשונית הפתוחה, או פותחים את האפליקציה
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    event.notification.data?.url || "./index.html",
    self.registration.scope,
  ).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((list) => {
        const scope = self.registration.scope;
        const open = list.find((c) => c.url.startsWith(scope));
        if (open) return open.focus();
        return self.clients.openWindow(target);
      }),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/__/auth")
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const clone = networkResponse.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(event.request, clone));
        }
        return networkResponse;
      })
      .catch(
        () =>
          caches.match(event.request).then((hit) => hit || Response.error()),
      ),
  );
});
