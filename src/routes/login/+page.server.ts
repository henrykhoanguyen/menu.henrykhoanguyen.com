import { needsSetup } from '$lib/server/auth';
import { getDb } from '$lib/server/http';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform }) => {
	const db = getDb(platform);
	return {
		available: db !== null,
		needsSetup: db ? await needsSetup(db) : false
	};
};
