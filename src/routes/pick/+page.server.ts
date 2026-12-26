import { listDishes, listLabels } from '$lib/server/dishes';
import { getDb } from '$lib/server/http';
import type { PageServerLoad } from './$types';

// The whole menu with its labels and tags; the picker filters and draws on
// the device. Empty when D1 isn't reachable, so the page still renders.
export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db || !locals.user) return { available: db !== null, dishes: [], labels: [], tags: [] };
	const householdId = locals.user.householdId;
	const [dishes, { labels, tags }] = await Promise.all([
		listDishes(db, householdId, { sort: 'name' }),
		listLabels(db, householdId)
	]);
	return { available: true, dishes, labels, tags };
};
