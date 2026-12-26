import { getDb } from '$lib/server/http';
import { getHouseholdWithMembers, type HouseholdWithMembers } from '$lib/server/household';
import type { PageServerLoad } from './$types';

// The household's name, week start and members. Null without D1, so the
// theme switcher still works on a bare preview.
export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = getDb(platform);
	const household: HouseholdWithMembers | null =
		db && locals.user ? await getHouseholdWithMembers(db, locals.user.householdId) : null;
	return { household };
};
