import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { apiError, dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';
import { createMeal, listMeals, parseMealQuery } from '$lib/server/meals';

export const GET: RequestHandler = async ({ platform, locals, url }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const query = parseMealQuery(url.searchParams);
	if (!query.ok) return apiError(query.status, query.message);
	return json(await listMeals(db, locals.user.householdId, query.value));
};

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(await createMeal(db, locals.user, await readJsonBody(request)), (meal) =>
		json(meal, { status: 201 })
	);
};
