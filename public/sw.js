const CACHE_NAME = "ms-factory-shell-v4";
const APP_SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icons/ms-factory.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith("ms-factory-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Never cache Supabase, authentication, RPC, or other cross-origin responses.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put("/", copy));
          }
          return response;
        })
        .catch(async () => (await caches.match("/")) || (await caches.match("/index.html")) || Response.error()),
    );
    return;
  }

  // Cache only versioned build assets and the explicit public app shell.
  // A missing asset is answered with the SPA fallback (200 text/html); caching
  // that under a .js URL poisons the entry forever and the page module then
  // imports as empty, so HTML is never stored for (or served from) an asset.
  const isAsset = url.pathname.startsWith("/assets/");
  if (isAsset || APP_SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached && !(isAsset && (cached.headers.get("content-type") || "").includes("text/html"))) return cached;
        // "reload" keeps a poisoned HTTP-cache copy from coming back on the
        // retry; a cache miss is rare, so bypassing the browser cache costs little.
        return fetch(request, isAsset ? { cache: "reload" } : {}).then((response) => {
          const html = (response.headers.get("content-type") || "").includes("text/html");
          if (response.ok && !(isAsset && html)) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
  }
});
