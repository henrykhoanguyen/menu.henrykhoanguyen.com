import { redirect, type Handle } from '@sveltejs/kit';
import { SESSION_COOKIE, getSessionUser } from '$lib/server/auth';
import { isApi, isAppPage, isPublicApi } from '$lib/server/guard';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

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
	// shell can be smoke-tested; with one, the app is members-only.
	if (db) {
		if (!event.locals.user && isAppPage(pathname)) redirect(303, '/login');
		if (event.locals.user && pathname === '/login') redirect(303, '/');
	}

	return resolve(event);
};
