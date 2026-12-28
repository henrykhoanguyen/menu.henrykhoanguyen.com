import { redirect, type Handle } from '@sveltejs/kit';
import { serializeCsp } from '$lib/csp.js';
import { SESSION_COOKIE, getSessionUser } from '$lib/server/auth';
import { isApi, isAppPage, isPublicApi } from '$lib/server/guard';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

const NO_STORE = 'private, no-store';

/** Sets headers on `response`, or on a copy when its headers are immutable (e.g. a proxied fetch). */
function withHeaders(response: Response, edit: (headers: Headers) => void): Response {
	try {
		edit(response.headers);
		return response;
	} catch {
		const copy = new Response(response.body, response);
		edit(copy.headers);
		return copy;
	}
}

/**
 * Pages render per member and redirects depend on the session, so neither may
 * be kept by a browser, proxy or CDN: a cached /login (or a cached hop back to
 * it) strands someone on the sign-in form after they sign in. Responses that
 * already chose a policy keep it.
 */
export function noStore(response: Response): Response {
	if (response.headers.has('cache-control')) return response;
	const isRedirect = response.status >= 300 && response.status < 400;
	const isHtml = response.headers.get('content-type')?.startsWith('text/html') ?? false;
	if (!isRedirect && !isHtml) return response;
	return withHeaders(response, (headers) => headers.set('cache-control', NO_STORE));
}

/** The policy for responses SvelteKit didn't render (its pages carry kit.csp, with a nonce). */
const FALLBACK_CSP = serializeCsp();

export const SECURITY_HEADERS: Record<string, string> = {
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
};

/**
 * Hardening headers for every response: no sniffing, framing or stray
 * referrers, no powerful features, HSTS over HTTPS, and a CSP where the
 * response has none of its own.
 */
export function secure(response: Response, url: URL): Response {
	return withHeaders(response, (headers) => {
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
		if (url.protocol === 'https:') {
			headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
		}
		if (!headers.has('content-security-policy'))
			headers.set('content-security-policy', FALLBACK_CSP);
	});
}

export const handle: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	const db = getDb(event.platform);

	event.locals.user = db ? await getSessionUser(db, event.cookies.get(SESSION_COOKIE)) : null;

	if (isApi(pathname)) {
		if (!db) return secure(dbUnavailable(), event.url);
		if (!event.locals.user && !isPublicApi(event.request.method, pathname)) {
			return secure(unauthorized(), event.url);
		}
		return secure(await resolve(event), event.url);
	}

	// Without a D1 binding (plain `vite preview`) pages stay renderable so the
	// shell can be smoke-tested; with one, the app is members-only. SvelteKit
	// sends these thrown 303s bare (no body, so nothing to sniff or frame), and
	// a 303 is never cached without explicit freshness headers.
	if (db) {
		if (!event.locals.user && isAppPage(pathname)) redirect(303, '/login');
		if (event.locals.user && pathname === '/login') redirect(303, '/');
	}

	return secure(noStore(await resolve(event)), event.url);
};
