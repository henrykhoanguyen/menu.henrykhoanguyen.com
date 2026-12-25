import { getHousehold } from '$lib/server/auth';
import { listDishes, listLabels } from '$lib/server/dishes';
import { getDb } from '$lib/server/http';
import type { PageServerLoad } from './$types';

// The unfiltered menu and the household's labels. The root layout reruns this
// (invalidateAll) whenever another member's change moves the sync version.
export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db || !locals.user) return { dishes: [], labels: [], tags: [], householdName: '' };
	const householdId = locals.user.householdId;
	const [dishes, { labels, tags }, household] = await Promise.all([
		listDishes(db, householdId),
		listLabels(db, householdId),
		getHousehold(db, householdId)
	]);
	return { dishes, labels, tags, householdName: household?.name ?? '' };
};
