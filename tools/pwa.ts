export function serviceWorkerSource(version: string, shell: string[]): string {
  return `
const CACHE = ${JSON.stringify(`gym-bro-shell-${version}`)};
const RUNTIME_CACHE = "gym-bro-runtime-v2";
const SHELL = ${JSON.stringify(shell)};
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(SHELL.map(path => new Request(path, { cache: "reload" })))
  ));
});
self.addEventListener("message", event => {
  if (event.data?.kind === "activate-update") self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("gym-bro-shell-") && key !== CACHE)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (event.request.destination === "script" &&
      ["https://esm.run", "https://cdn.jsdelivr.net"].includes(url.origin)) {
    event.respondWith(caches.open(RUNTIME_CACHE).then(async cache => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    // Public shell assets do not vary with a module request's Origin header.
    const cached = await cache.match(event.request, { ignoreVary: true });
    if (cached) return cached;
    try { return await fetch(event.request); }
    catch (error) {
      if (event.request.mode === "navigate") {
        const fallback = await cache.match("./index.html", { ignoreVary: true });
        if (fallback) return fallback;
      }
      throw error;
    }
  }));
});
`;
}
