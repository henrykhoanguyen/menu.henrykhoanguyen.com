import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody, registerWithInvite, setSessionCookie } from '$lib/server/auth';
import { dbUnavailable, getDb, respond } from '$lib/server/http';

export const POST: RequestHandler = async ({ platform, request, cookies, url }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	const result = await registerWithInvite(db, await readJsonBody(request));
	return respond(result, ({ user, session }) => {
		setSessionCookie(cookies, url, session);
		return json({ user }, { status: 201 });
	});
};
