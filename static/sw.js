// Menu service worker: installability, an offline fallback and fast repeat loads.
// Only public static files are cached: the shell, Vite's content-hashed bundles
// and the plate art. Pages are per-member (they render behind a session) and
// /api/* and /photos/* are household data, so none of those is ever stored:
// nothing private is left behind on a shared device.
//
// Plate files aren't content-hashed: bump CACHE when their artwork changes.
const CACHE = 'menu-shell-v4';
const SHELL = [
	'/manifest.webmanifest',
	'/favicon.svg',
	'/icons/icon-192.png',
	'/icons/icon-512.png',
	'/icons/icon-maskable.svg',
	'/icons/apple-touch-icon.png'
];

const isShellAsset = (pathname) =>
	pathname === '/manifest.webmanifest' ||
	pathname === '/favicon.svg' ||
	pathname.startsWith('/icons/');

/** Public files that are cached the first time they are used. */
const isStaticAsset = (pathname) =>
	pathname.startsWith('/_app/immutable/') || /^\/plates\/.+\.webp$/.test(pathname);

const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Offline · Menu</title>
<style>
	:root { color-scheme: light dark; }
	body {
		margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 1.5rem;
		background: #fbf7f0; color: #2b241e;
		font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
	}
	@media (prefers-color-scheme: dark) { body { background: #1b1815; color: #f2ece4; } }
	main { max-width: 28ch; }
	h1 {
		font-family: 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif;
		font-weight: 400; font-size: 1.875rem; line-height: 1.25; margin: 0 0 0.5rem;
	}
	p { margin: 0; line-height: 1.6; opacity: 0.8; }
</style>
</head>
<body>
<main>
	<h1>You're offline</h1>
	<p>Menu needs a connection to fetch your household's menu. It will be here when you're back online.</p>
</main>
</body>
</html>`;

const offlineResponse = () =>
	new Response(OFFLINE_PAGE, {
		status: 503,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
	});

/** Cache first, then network. A cache that can't be read or written never blocks the file. */
async function cacheFirst(event) {
	const { request } = event;
	const cache = await caches.open(CACHE).catch(() => null);
	const hit = await cache?.match(request).catch(() => undefined);
	if (hit) return hit;
	const res = await fetch(request);
	if (cache && res.ok && res.type === 'basic') {
		event.waitUntil(cache.put(request, res.clone()).catch(() => {}));
	}
	return res;
}

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(SHELL))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	// Dropping old caches also clears any HTML that earlier versions stored.
	// The food cutout's verified model (menu-cutout-*) is kept: it is a public,
	// pinned download, and refetching it would cost every member 4.6 MB.
	const keep = (key) => key === CACHE || key.startsWith('menu-cutout-');
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => !keep(k)).map((k) => caches.delete(k))))
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

	if (request.mode === 'navigate') {
		// Network only; never read or write the cache for pages. The request is
		// passed through untouched: Chromium rejects rebuilding a navigate-mode
		// Request, and its manual redirect mode lets the browser follow 303s.
		event.respondWith(fetch(request).catch(offlineResponse));
		return;
	}

	if (isShellAsset(url.pathname)) {
		event.respondWith(
			caches
				.match(request)
				.then((hit) => hit || fetch(request))
				.catch(() => Response.error())
		);
		return;
	}

	if (isStaticAsset(url.pathname)) event.respondWith(cacheFirst(event));
});
