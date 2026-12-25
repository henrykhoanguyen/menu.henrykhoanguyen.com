import { json, type RequestHandler } from '@sveltejs/kit';
import { createInvite, listInvites } from '$lib/server/auth';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return json({ invites: await listInvites(db, locals.user.householdId) });
};

export const POST: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return json(await createInvite(db, locals.user), { status: 201 });
};
