import { json, type RequestHandler } from '@sveltejs/kit';
import {
	dbUnavailable,
	getBucket,
	getDb,
	respond,
	storageUnavailable,
	unauthorized
} from '$lib/server/http';
import { deletePhoto, servePhoto } from '$lib/server/photos';

export const GET: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const bucket = getBucket(platform);
	if (!bucket) return storageUnavailable();
	return respond(
		await servePhoto(db, bucket, locals.user.householdId, params.id ?? ''),
		(response) => response
	);
};

export const DELETE: RequestHandler = async ({ platform, locals, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(
		await deletePhoto(db, getBucket(platform), locals.user.householdId, params.id ?? ''),
		(result) => json(result)
	);
};
