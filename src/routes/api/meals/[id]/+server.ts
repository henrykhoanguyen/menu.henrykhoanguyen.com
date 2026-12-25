import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { apiError, dbUnavailable, getBucket, getDb, respond, unauthorized } from '$lib/server/http';
import { deleteMeal, getMeal, updateMeal } from '$lib/server/meals';

export const GET: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const meal = await getMeal(db, locals.user.householdId, params.id ?? '');
	return meal ? json(meal) : apiError(404, 'That meal is not in your calendar.');
};

export const PATCH: RequestHandler = async ({ platform, locals, params, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const body = await readJsonBody(request);
	return respond(await updateMeal(db, locals.user.householdId, params.id ?? '', body), (meal) =>
		json(meal)
	);
};

export const DELETE: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(
		await deleteMeal(db, getBucket(platform), locals.user.householdId, params.id ?? ''),
		(result) => json(result)
	);
};
