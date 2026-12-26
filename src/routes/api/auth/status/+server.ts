import { json, type RequestHandler } from '@sveltejs/kit';
import { needsSetup } from '$lib/server/auth';
import { dbUnavailable, getDb } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	return json({ needsSetup: await needsSetup(db), user: locals.user });
};
