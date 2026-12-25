import { computeRecap, type Recap } from '$lib/recap';
import { getDb } from '$lib/server/http';
import { getRecap, parseRecapYear } from '$lib/server/recap';
import type { PageServerLoad } from './$types';

// The year comes from ?year so the year pills are plain links and a sync
// refresh (invalidateAll) reloads the same year. A bad year falls back to
// this one rather than erroring.
export const load: PageServerLoad = async ({ platform, locals, url }) => {
	const parsed = parseRecapYear(url.searchParams.get('year'));
	const year = parsed.ok ? parsed.value : new Date().getFullYear();
	const db = getDb(platform);
	const recap: Recap =
		db && locals.user
			? await getRecap(db, locals.user.householdId, year)
			: computeRecap(year, [], []);
	return { available: db !== null, recap };
};
