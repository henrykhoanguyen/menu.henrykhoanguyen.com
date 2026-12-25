import { json, type RequestHandler } from '@sveltejs/kit';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';
import { getHouseholdSyncVersion } from '$lib/server/sync';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const syncVersion = await getHouseholdSyncVersion(db, locals.user.householdId);
	if (syncVersion === null) return unauthorized();
	return json(
		{ syncVersion, serverTime: new Date().toISOString() },
		{ headers: { 'cache-control': 'no-store' } }
	);
};
