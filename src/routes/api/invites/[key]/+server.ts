import { json, type RequestHandler } from '@sveltejs/kit';
import { checkInvite, revokeInvite } from '$lib/server/auth';
import { dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';

// One dynamic segment serves both shapes: GET takes the raw invite code
// (public, from the invite link), DELETE takes the invite id (members only).

export const GET: RequestHandler = async ({ platform, params }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	return respond(await checkInvite(db, params.key ?? ''), (check) =>
		json(check, { headers: { 'cache-control': 'no-store' } })
	);
};

export const DELETE: RequestHandler = async ({ platform, params, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	return respond(await revokeInvite(db, locals.user.householdId, params.key ?? ''), () =>
		json({ ok: true })
	);
};
