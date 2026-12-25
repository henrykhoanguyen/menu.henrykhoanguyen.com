import { checkInvite } from '$lib/server/auth';
import { getDb } from '$lib/server/http';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform, params }) => {
	const db = getDb(platform);
	if (!db) {
		return { invite: null, problem: "Mynu can't reach its database right now. Try again soon." };
	}
	const result = await checkInvite(db, params.code);
	return result.ok
		? { invite: result.value, problem: null }
		: { invite: null, problem: result.message };
};
