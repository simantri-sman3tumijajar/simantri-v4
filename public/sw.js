// Service Worker for SiMantri PWA Offline & Network Resilience (v4.0.0)
const CACHE_NAME = 'simantri-cache-v4.0.0';
const ASSETS_TO_CACHE = [
  '/manifest.json',
  '/logo-simantri-192.png',
  '/logo-simantri.png',
  '/og-simantri.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = event.request.url;

  // Never intercept or cache API, mobile QR scanner sessions, Auth Bridge, internal control plane, or Google auth requests
  if (
    url.includes('/api/') ||
    url.includes('mode=scanner') ||
    url.includes('mode=mobile-upload') ||
    url.includes('/__') ||
    url.includes('_aistudio') ||
    url.includes('aistudio.google.com') ||
    url.includes('google-analytics') ||
    url.includes('accounts.google.com')
  ) {
    return;
  }

  let parsedPathname = '';
  try {
    parsedPathname = new URL(url).pathname;
  } catch {
    parsedPathname = '';
  }

  const isNavigationOrHtml =
    event.request.mode === 'navigate' ||
    parsedPathname === '/' ||
    parsedPathname.endsWith('.html') ||
    parsedPathname === '/sw.js' ||
    parsedPathname === '/manifest.json';

  if (isNavigationOrHtml) {
    // Network-First for HTML & root SPA entry so fresh Cloudflare Pages deployments load immediately
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Stale-while-revalidate for hashed static assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
