/* Car Care — offline app-shell service worker (zero dependencies). */

const CACHE_NAME = 'car-care-shell-v3';

const APP_SHELL_ROUTES = [
  '/',
  '/garage',
  '/maintenance',
  '/service',
  '/fuel',
  '/renewals',
  '/parts',
  '/shops',
  '/forecast',
  '/settings',
];

const PRECACHE_URLS = [
  ...APP_SHELL_ROUTES,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];

const STATIC_PREFIXES = ['/_next/static/', '/icons/'];

function isCacheableStaticAsset(pathname) {
  return (
    pathname === '/manifest.webmanifest' ||
    STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function isDevStreamingPath(pathname) {
  return (
    pathname.startsWith('/_next/webpack-hmr') ||
    pathname.startsWith('/_next/turbopack-hmr') ||
    pathname.includes('__nextjs_original-stack-frames') ||
    pathname.includes('__nextjs_launch-editor')
  );
}

function offlineFallbackResponse() {
  return new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const response = await fetch(request);
    if (response && response.ok && !response.redirected) {
      cache.put(request, response.clone()).catch(() => {});
    }
    if (response && response.status >= 500) {
      const cachedPage = await cache.match(request);
      if (cachedPage) return cachedPage;
      const cachedRoot = await cache.match('/');
      if (cachedRoot) return cachedRoot;
    }
    return response;
  } catch {
    const cachedPage = await cache.match(request);
    if (cachedPage) return cachedPage;
    const cachedRoot = await cache.match('/');
    if (cachedRoot) return cachedRoot;
    return offlineFallbackResponse();
  }
}

async function handleStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const networkUpdate = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    // Stale-while-revalidate: serve instantly, refresh in the background.
    networkUpdate.catch(() => {});
    return cached;
  }

  const fresh = await networkUpdate;
  if (fresh) return fresh;
  return offlineFallbackResponse();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isDevStreamingPath(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isCacheableStaticAsset(url.pathname)) {
    event.respondWith(handleStaticAsset(request));
  }
});
