import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';
import { getHouseholdWithMembers, updateHousehold } from '$lib/server/household';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const household = await getHouseholdWithMembers(db, locals.user.householdId);
	return household ? json(household) : unauthorized();
};

export const PATCH: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(await updateHousehold(db, locals.user, await readJsonBody(request)), (household) =>
		json(household)
	);
};
