import { DISCOVER_POSTS } from '$lib/discover';
import { getDiscoverState, type DiscoverState } from '$lib/server/discover';
import { listDishes, listLabels } from '$lib/server/dishes';
import { getDb } from '$lib/server/http';
import type { PageServerLoad } from './$types';

const NO_LIKES: DiscoverState = {
	posts: DISCOVER_POSTS,
	saved: [],
	matches: [],
	shopChecks: [],
	memberCount: 0
};

// The discovery feed with the household's likes, and the whole menu with its
// labels and tags; the picker filters and draws on the device. Empty when D1
// isn't reachable, so the page still renders.
export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db || !locals.user) {
		return { available: db !== null, dishes: [], labels: [], tags: [], discover: NO_LIKES };
	}
	const householdId = locals.user.householdId;
	const [dishes, { labels, tags }, discover] = await Promise.all([
		listDishes(db, householdId, { sort: 'name' }),
		listLabels(db, householdId),
		getDiscoverState(db, locals.user)
	]);
	return { available: true, dishes, labels, tags, discover };
};
