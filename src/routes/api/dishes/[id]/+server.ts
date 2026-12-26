import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { deleteDish, getDish, updateDish } from '$lib/server/dishes';
import { apiError, dbUnavailable, getBucket, getDb, respond, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const dish = await getDish(db, locals.user.householdId, params.id ?? '');
	return dish ? json(dish) : apiError(404, 'That dish is not on your menu.');
};

export const PATCH: RequestHandler = async ({ platform, locals, params, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const body = await readJsonBody(request);
	return respond(await updateDish(db, locals.user.householdId, params.id ?? '', body), (dish) =>
		json(dish)
	);
};

export const DELETE: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(
		await deleteDish(db, getBucket(platform), locals.user.householdId, params.id ?? ''),
		(result) => json(result)
	);
};
