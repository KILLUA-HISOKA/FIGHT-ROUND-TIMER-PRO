/* FIGHT ROUND TIMER PRO - isolated preview worker */
const CACHE_NAME = "frtp-preview-v5.9.11";
const PREVIEW_CACHE_PREFIX = "frtp-preview-";
const CORE_ASSETS = [
  "./", "./index.html", "./style.css", "./app.js",
  "./manifest.json", "./manifest.webmanifest",
  "../icon.svg", "../icon-192.png", "../icon-512.png", "../apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((key) => key.startsWith(PREVIEW_CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const previewRoot = new URL("./", self.location.href);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(previewRoot.pathname)) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request, { cache: "no-store" });
      if (response && response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(request)) || Response.error();
    }
  })());
});
