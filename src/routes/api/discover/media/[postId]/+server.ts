import type { RequestHandler } from '@sveltejs/kit';
import { serveDiscoverMedia } from '$lib/server/discover';
import { getBucket, respond, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals, params, url, request }) => {
	if (!locals.user) return unauthorized();
	return respond(
		await serveDiscoverMedia(
			getBucket(platform),
			params.postId ?? '',
			url.searchParams.get('kind') === 'poster' ? 'poster' : 'video',
			request.headers.get('range')
		),
		(response) => response
	);
};
