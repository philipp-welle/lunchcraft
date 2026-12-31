/* LunchCraft Offline-First Service Worker (GitHub Pages subpath-safe) */

const CACHE_NAME = "lunchcraft-pwa-v21";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=9",
  "./manifest.json",
  "./js/engine.js?v=10",
  "./js/sync.js?v=9",
  "./js/app.js?v=9",
  "./data/seed.json",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((u) =>
            fetch(u, { cache: "no-cache" }).then((res) => (res.ok ? cache.put(u, res) : null))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never cache Google Apps Script sync requests!
  if (url.hostname.includes("script.google.com") || url.hostname.includes("googleusercontent.com")) {
    return;
  }

  // Only handle same-origin app assets & dish images
  if (url.origin !== self.location.origin) return;

  // Dish images: cache-first after first view, updated in background
  if (url.pathname.includes("/images/dishes/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const network = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  // App shell & seed.json: network-first (bypassing HTTP cache) with instant offline fallback
  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
