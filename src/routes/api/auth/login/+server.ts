import { json, type RequestHandler } from '@sveltejs/kit';
import { cleanIdentifier, login, readJsonBody, setSessionCookie } from '$lib/server/auth';
import { dbUnavailable, getDb, respond } from '$lib/server/http';
import { checkLoginRate, tooManyRequests } from '$lib/server/throttle';

export const POST: RequestHandler = async (event) => {
	const { platform, request, cookies, url } = event;
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	const input = await readJsonBody(request);
	const rate = checkLoginRate(event, cleanIdentifier(input));
	if (!rate.allowed) return tooManyRequests(rate.retryAfterSeconds);
	const result = await login(db, input);
	return respond(result, ({ user, session }) => {
		setSessionCookie(cookies, url, session);
		return json({ user });
	});
};
