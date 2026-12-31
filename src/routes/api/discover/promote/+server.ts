import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { promoteDiscoverPost } from '$lib/server/discover';
import { dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const { postId } = await readJsonBody(request);
	return respond(await promoteDiscoverPost(db, locals.user, postId), (result) =>
		json(result, { status: result.alreadyPromoted ? 200 : 201 })
	);
};
