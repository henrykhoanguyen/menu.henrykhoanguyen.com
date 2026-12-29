import type { RequestHandler } from '@sveltejs/kit';
import { unauthorized } from '$lib/server/http';
import { handleRecipeDetail } from '$lib/server/recipes';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) return unauthorized();
	return handleRecipeDetail(url.searchParams);
};
