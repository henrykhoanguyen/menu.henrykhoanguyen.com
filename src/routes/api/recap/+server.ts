import { json, type RequestHandler } from '@sveltejs/kit';
import { apiError, dbUnavailable, getDb, unauthorized } from '$lib/server/http';
import { getRecap, parseRecapYear } from '$lib/server/recap';

export const GET: RequestHandler = async ({ platform, locals, url }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const year = parseRecapYear(url.searchParams.get('year'));
	if (!year.ok) return apiError(year.status, year.message);
	return json(await getRecap(db, locals.user.householdId, year.value));
};
