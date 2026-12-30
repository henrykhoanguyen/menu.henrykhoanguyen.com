import type { RequestHandler } from '@sveltejs/kit';
import { unauthorized } from '$lib/server/http';
import { handleImportRequest } from '$lib/server/recipe-import';

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	if (!locals.user) return unauthorized();
	const apiKey = platform?.env?.GEMINI_API_KEY?.trim() || null;
	return handleImportRequest(request, locals.user.id, apiKey);
};
