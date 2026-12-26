import { json, type RequestHandler } from '@sveltejs/kit';
import { SESSION_COOKIE, clearSessionCookie, deleteSession } from '$lib/server/auth';
import { dbUnavailable, getDb } from '$lib/server/http';

export const POST: RequestHandler = async ({ platform, cookies, url }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	await deleteSession(db, cookies.get(SESSION_COOKIE));
	clearSessionCookie(cookies, url);
	return json({ ok: true });
};
