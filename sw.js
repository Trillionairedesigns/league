const CACHE_NAME = "league-pwa-v1";

const FILES_TO_CACHE = [
  "/",
  "/index.html",
  "/join.html",
  "/create.html",
  "/league.html",
  "/style.css",
  "/supabase.js",
  "/league.js",
  "/fixtures.js",
  "/joinLeague.js",
  "/createLeague.js",
  "/manifest.json",
  "/gamelogo.jpg"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const url of FILES_TO_CACHE) {
      try {
        // Attempt a network fetch and only cache successful responses
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res || !res.ok) {
          console.warn('SW install: could not fetch', url, res && res.status);
          continue; // skip this entry instead of failing the whole install
        }
        await cache.put(url, res.clone());
      } catch (e) {
        console.warn('SW install: fetch failed for', url, e);
        // skip failing resource
      }
    }
  })());
  self.skipWaiting();
});

// Ensure the new service worker takes control of clients immediately
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

// Serve navigation requests with cached index as a fallback so the app opens as standalone
self.addEventListener("fetch", event => {
  const req = event.request;
  // For navigation requests, try network first then cache fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(response => {
      return response || fetch(req);
    })
  );
});
