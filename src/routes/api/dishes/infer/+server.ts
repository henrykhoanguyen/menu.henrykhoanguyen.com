import type { RequestHandler } from '@sveltejs/kit';
import { apiError, unauthorized } from '$lib/server/http';
import { handleInferRequest } from '$lib/server/infer';

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	if (!locals.user) return unauthorized();
	const apiKey = platform?.env?.GEMINI_API_KEY?.trim();
	if (!apiKey) return apiError(503, 'Photo inference is not configured right now.');
	return handleInferRequest(request, locals.user.id, apiKey);
};
