import { json, type RequestHandler } from '@sveltejs/kit';
import { listLabels } from '$lib/server/dishes';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return json(await listLabels(db, locals.user.householdId));
};
