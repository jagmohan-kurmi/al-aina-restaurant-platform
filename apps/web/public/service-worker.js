const CACHE_NAME = "al-aina-public-shell-v4";
const SHELL_FILES = ["/", "/page.html", "/assets/app.css", "/assets/app.js", "/assets/page.css", "/assets/page.js", "/assets/demo-content.js", "/manifest.webmanifest", "/assets/app-icon.svg"];
const CONTENT_ROUTES = new Set(["/story", "/offers", "/gallery", "/catering", "/contact", "/privacy", "/terms", "/refund-policy", "/delivery-policy", "/faq"]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith("al-aina-public-shell-") && key !== CACHE_NAME)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(fetch(request).then(async (response) => {
      if (response.ok) await (await caches.open(CACHE_NAME)).put("/", response.clone());
      return response;
    }).catch(async () => (await caches.match("/")) || Response.error()));
    return;
  }

  if (request.mode === "navigate" && CONTENT_ROUTES.has(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/page.html")) || Response.error()));
    return;
  }

  if (SHELL_FILES.includes(url.pathname)) {
    event.respondWith(caches.match(request).then(async (cached) => cached || fetch(request).then(async (response) => {
      if (response.ok) await (await caches.open(CACHE_NAME)).put(request, response.clone());
      return response;
    })));
  }
});
