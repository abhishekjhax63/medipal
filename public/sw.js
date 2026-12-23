/* MEDIPAL service worker.
 *
 * Purpose (spec §9, §14): make MEDIPAL installable and fast on a slow mobile
 * network, and give it an honest offline shell. It deliberately does the least
 * that achieves that:
 *
 *   · It never caches API responses. Live healthcare data (facility search,
 *     blood stock, bed availability, health-ID lookups) must always be fetched
 *     fresh — a cached answer could be mistaken for current availability.
 *   · Navigations are network-first. A deploy is picked up immediately; the
 *     cached shell is used only when the network is genuinely unavailable.
 *   · Only immutable, content-hashed build assets and icons are cached.
 *
 * A failed registration is non-fatal: the app runs fully without offline support.
 */

const CACHE = "medipal-static-v1";

/** The minimal app shell. Kept tiny on purpose. */
const SHELL = ["/", "/manifest.webmanifest", "/assets/medipal-icon.svg"];

/** Static, content-hashed asset types that are safe to serve from cache. */
const CACHEABLE_ASSET = /\.(?:js|css|woff2?|ttf|svg|png|jpe?g|webp|ico)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin (fonts, OSM tiles, map providers) is left to the browser.
  if (url.origin !== self.location.origin) return;
  // Live data is never cached.
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: network-first, fall back to the cached shell only when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches
            .open(CACHE)
            .then((cache) => cache.put("/", copy))
            .catch(() => undefined);
          return response;
        })
        .catch(() => caches.match("/").then((cached) => cached ?? caches.match(request))),
    );
    return;
  }

  // Immutable build assets: cache-first, then store a copy of the fresh response.
  if (!CACHEABLE_ASSET.test(url.pathname)) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches
            .open(CACHE)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined);
        }
        return response;
      });
    }),
  );
});
