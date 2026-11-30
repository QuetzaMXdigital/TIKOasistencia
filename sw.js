// ============================================================================
// TIKO - TU ASISTENCIA, EN ORDEN
// Archivo: sw.js
// Descripción: Caché offline de activos estáticos de la PWA
// ============================================================================

const CACHE_NAME = 'tiko-pwa-v1';

const RECURSOS_ESTATICOS = [
    './',
    './index.html',
    './registro.html',
    './manifest.json',
    './js/config.js',
    './js/crypto-auth.js',
    './js/geo-engine.js',
    './js/offline-queue.js',
    './js/worker-ui.js',
    './assets/tiko-mascota.png',
    './assets/tiko-logo-completo.png'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => cache.addAll(RECURSOS_ESTATICOS))
    );
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            )
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);

    // Las peticiones hacia Supabase o CDNs externos van directo a red
    if (url.hostname.includes('supabase.co') || event.request.method !== 'GET') {
        return;
    }

    event.respondWith(
        caches.match(event.request).then(cached => {
            const fetchPromise = fetch(event.request)
                .then(networkResponse => {
                    if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin) {
                        const clone = networkResponse.clone();
                        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
                    }
                    return networkResponse;
                })
                .catch(() => cached);

            return cached || fetchPromise;
        })
    );
});