import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody, registerWithInvite, setSessionCookie } from '$lib/server/auth';
import { dbUnavailable, getDb, respond } from '$lib/server/http';
import { checkAccountRate, tooManyRequests } from '$lib/server/throttle';

export const POST: RequestHandler = async (event) => {
	const { platform, request, cookies, url } = event;
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	const rate = checkAccountRate(event);
	if (!rate.allowed) return tooManyRequests(rate.retryAfterSeconds);
	const result = await registerWithInvite(db, await readJsonBody(request));
	return respond(result, ({ user, session }) => {
		setSessionCookie(cookies, url, session);
		return json({ user }, { status: 201 });
	});
};
