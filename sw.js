// ============================================================================
// TIKO - TU ASISTENCIA, EN ORDEN
// Archivo: sw.js (Caché v7 con soporte offline para parámetros URL)
// ============================================================================

const CACHE_NAME = 'tiko-pwa-v7';

const RECURSOS_ESTATICOS = [
    './',
    './index.html',
    './registro.html',
    './manifest.json',
    './js/config.js',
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

    // No interceptar peticiones a Supabase ni métodos distintos de GET
    if (url.hostname.includes('supabase.co') || event.request.method !== 'GET') {
        return;
    }

    // Páginas HTML: priorizar red para recibir mejoras al instante; si no hay señal, usar caché ignorando ?geo_ref=
    if (event.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
        event.respondWith(
            fetch(event.request)
                .then(res => {
                    if (res && res.status === 200) {
                        const clone = res.clone();
                        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
                    }
                    return res;
                })
                .catch(async () => {
                    const coincidencia = await caches.match(event.request, { ignoreSearch: true });
                    return coincidencia || caches.match('./index.html');
                })
        );
        return;
    }

    // Recursos estáticos locales (imágenes, manifest, config.js): respuesta rápida con actualización en segundo plano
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