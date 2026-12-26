import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { createDish, listDishes, parseDishQuery } from '$lib/server/dishes';
import { apiError, dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals, url }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const query = parseDishQuery(url.searchParams);
	if (!query.ok) return apiError(query.status, query.message);
	return json({ dishes: await listDishes(db, locals.user.householdId, query.value) });
};

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(await createDish(db, locals.user, await readJsonBody(request)), (dish) =>
		json(dish, { status: 201 })
	);
};
