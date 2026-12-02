// ShotLab service worker. The build (vite.config.ts) fills in the precache list (index.html + hashed assets) and a version.
const VERSION = '__VERSION__'
const CACHE = 'shotlab-shell-' + VERSION
const PRECACHE = __PRECACHE__
const ROOT = new URL('./', self.location).href
// The AI model lives in its own cache ('shotlab-models-v1', lab/ai/denoise-worker.ts): never touched here.

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((p) => new URL(p, ROOT).href))))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shotlab-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting()
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(ROOT)))
    return
  }
  // Hashed assets never change: cache-first, and stored on first fetch (this is how the ~28 MB ort-wasm gets cached).
  // Other same-origin GETs (manifest, icons) go to the network and fall back to the cache.
  const hashed = url.pathname.includes('/assets/')
  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit && hashed) return hit
      return fetch(req)
        .then((res) => {
          if (res.status === 200 && (hashed || PRECACHE.some((p) => new URL(p, ROOT).href === url.href))) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy))
          }
          return res
        })
        .catch((err) => hit || Promise.reject(err))
    })
  )
})
