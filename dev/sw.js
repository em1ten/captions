// Lets CMChat open and work with no internet after the first visit.
// The app's own files: try the internet first (so updates arrive), fall back to the saved copy.
// The speech library from the CDN and the letters font: saved the first time, then used from the device.
// The voice models themselves are saved by the speech library in its own store, so they are not copied here.
const APP = "cmchat-app-v1", LIB = "cmchat-lib-v1";
const SHELL = ["./", "index.html", "manifest.json", "icon-192.png", "apple-touch-icon.png", "worker.js?v=10"];
let offlineTest = false; // set only by a test, to prove everything works with the network cut off

self.addEventListener("install", e => { e.waitUntil(caches.open(APP).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("cmchat-") && k !== APP && k !== LIB).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("message", e => { if (e.data && e.data.type === "offline-test") offlineTest = !!e.data.on; });

function net(req) { return offlineTest ? Promise.reject(new Error("offline test")) : fetch(req); }

async function appFirstNetwork(req) {
  const c = await caches.open(APP);
  try {
    const r = await Promise.race([net(req), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 4000))]);
    if (r && r.ok) c.put(req, r.clone());
    return r;
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: req.mode === "navigate" }) || (req.mode === "navigate" ? await c.match("index.html") : null);
    if (hit) return hit;
    throw err;
  }
}
async function libFirstCache(req) {
  const c = await caches.open(LIB);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await net(req);
  if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone());
  return r;
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.includes("/test")) return;
    e.respondWith(appFirstNetwork(req));
  } else if (u.hostname === "cdn.jsdelivr.net" || u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com") {
    e.respondWith(libFirstCache(req));
  } else if (offlineTest) {
    // Models: the library checks its own store first; anything it still asks the internet for fails here, as it would offline.
    e.respondWith(Promise.reject(new Error("offline test")).catch(() => Response.error()));
  }
});
