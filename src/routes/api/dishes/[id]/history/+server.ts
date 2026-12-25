import { json, type RequestHandler } from '@sveltejs/kit';
import { dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';
import { getDishHistory } from '$lib/server/meals';

export const GET: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(await getDishHistory(db, locals.user.householdId, params.id ?? ''), (history) =>
		json(history)
	);
};
