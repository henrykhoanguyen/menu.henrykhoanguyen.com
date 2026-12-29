import type { RequestHandler } from '@sveltejs/kit';
import { unauthorized } from '$lib/server/http';
import { handleRecipeSearch } from '$lib/server/recipes';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) return unauthorized();
	return handleRecipeSearch(url.searchParams, locals.user.id);
};
