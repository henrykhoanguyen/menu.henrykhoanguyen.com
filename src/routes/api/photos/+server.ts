import { json, type RequestHandler } from '@sveltejs/kit';
import {
	apiError,
	dbUnavailable,
	getBucket,
	getDb,
	respond,
	storageUnavailable,
	unauthorized
} from '$lib/server/http';
import { parseUpload, savePhoto } from '$lib/server/photos';

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const bucket = getBucket(platform);
	if (!bucket) return storageUnavailable();
	const upload = await parseUpload(request);
	if (!upload.ok) return apiError(upload.status, upload.message);
	return respond(await savePhoto(db, bucket, locals.user, upload.value), (photo) =>
		json(photo, { status: 201 })
	);
};
