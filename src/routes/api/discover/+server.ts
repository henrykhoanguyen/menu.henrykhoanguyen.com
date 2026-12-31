import { json, type RequestHandler } from '@sveltejs/kit';
import { getDiscoverState } from '$lib/server/discover';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return json(await getDiscoverState(db, locals.user));
};
