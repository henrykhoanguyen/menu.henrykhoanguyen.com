import { redirect, type Handle } from '@sveltejs/kit';
import { SESSION_COOKIE, getSessionUser } from '$lib/server/auth';
import { isApi, isAppPage, isPublicApi } from '$lib/server/guard';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

const NO_STORE = 'private, no-store';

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
	try {
		response.headers.set('cache-control', NO_STORE);
		return response;
	} catch {
		// Headers can be immutable (e.g. a proxied fetch); copy them instead.
		const copy = new Response(response.body, response);
		copy.headers.set('cache-control', NO_STORE);
		return copy;
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	const db = getDb(event.platform);

	event.locals.user = db ? await getSessionUser(db, event.cookies.get(SESSION_COOKIE)) : null;

	if (isApi(pathname)) {
		if (!db) return dbUnavailable();
		if (!event.locals.user && !isPublicApi(event.request.method, pathname)) return unauthorized();
		return resolve(event);
	}

	// Without a D1 binding (plain `vite preview`) pages stay renderable so the
	// shell can be smoke-tested; with one, the app is members-only. SvelteKit
	// sends these thrown 303s bare, and a 303 is never cached without explicit
	// freshness headers.
	if (db) {
		if (!event.locals.user && isAppPage(pathname)) redirect(303, '/login');
		if (event.locals.user && pathname === '/login') redirect(303, '/');
	}

	return noStore(await resolve(event));
};
