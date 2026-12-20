const CACHE = "gym-bro-shell-v10";
const RUNTIME_CACHE = "gym-bro-runtime-v2";
const SHELL = ["./", "./index.html", "./styles.css", "./app.js", "./store.js", "./persistence.js", "./detector.js", "./audio.js", "./coach.js", "./catalog.js", "./model-worker.js", "./manifest.webmanifest", "./icon.svg", "./icon-192.png", "./icon-512.png", "./icon-maskable.png"];
self.addEventListener("install", event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new Request(path, { cache: "reload" }))))); });
self.addEventListener("message", event => { if (event.data?.kind === "activate-update") self.skipWaiting(); });
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("gym-bro-shell-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method === "GET" && event.request.destination === "script"
    && ["https://esm.run", "https://cdn.jsdelivr.net"].includes(url.origin)) {
    event.respondWith(caches.open(RUNTIME_CACHE).then(async cache => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
    return;
  }
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request)).then(cached => cached || fetch(event.request)));
});
