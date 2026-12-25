import { json, type RequestHandler } from '@sveltejs/kit';
import { getHousehold } from '$lib/server/auth';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const household = await getHousehold(db, locals.user.householdId);
	if (!household) return unauthorized();
	return json({ user: locals.user, household });
};
