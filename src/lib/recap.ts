// The annual recap: a year of the household's meal log, summed up. Pure, so
// recap.spec.ts covers it; $lib/server/recap.ts feeds it rows from D1.

import { MEAL_SLOTS, addDaysIso, parseIso, type MealSlot } from '$lib/calendar';

/** One logged meal, with its dish (if any) and how many photos it has. */
export type RecapEntry = {
	mealDate: string;
	slot: MealSlot;
	dishId: string | null;
	dishName: string | null;
	label: string | null;
	plateStyle: string | null;
	plateShape: string | null;
	coverUrl: string | null;
	coverIsCutout: boolean;
	photoCount: number;
};

export type RecapDish = {
	dishId: string;
	name: string;
	label: string | null;
	plateStyle: string | null;
	plateShape: string | null;
	coverUrl: string | null;
	coverIsCutout: boolean;
	count: number;
};

export type RecapMonth = { month: number; label: string; count: number };

export type Recap = {
	year: number;
	availableYears: number[];
	totalMeals: number;
	uniqueDays: number;
	uniqueDishes: number;
	totalPhotos: number;
	topDishes: RecapDish[];
	slotBreakdown: Record<MealSlot, number>;
	monthlyCounts: RecapMonth[];
	busiestMonth: RecapMonth | null;
	topLabels: { label: string; count: number }[];
	longestStreakDays: number;
};

export const MONTH_LABELS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
] as const;

export const RECAP_TOP = 5;
export const MIN_RECAP_YEAR = 2000;
export const MAX_RECAP_YEAR = 2100;

export const isRecapYear = (value: unknown): value is number =>
	typeof value === 'number' &&
	Number.isInteger(value) &&
	value >= MIN_RECAP_YEAR &&
	value <= MAX_RECAP_YEAR;

/** The longest run of consecutive days in a sorted list of distinct dates. */
export function longestStreak(sortedDates: readonly string[]): number {
	let best = 0;
	let run = 0;
	let previous: string | null = null;
	for (const date of sortedDates) {
		run = previous !== null && addDaysIso(previous, 1) === date ? run + 1 : 1;
		best = Math.max(best, run);
		previous = date;
	}
	return best;
}

export function computeRecap(
	year: number,
	entries: readonly RecapEntry[],
	availableYears: readonly number[]
): Recap {
	const inYear = entries.filter((entry) => parseIso(entry.mealDate)?.[0] === year);

	const slotBreakdown = Object.fromEntries(MEAL_SLOTS.map((slot) => [slot, 0])) as Record<
		MealSlot,
		number
	>;
	const monthlyCounts: RecapMonth[] = MONTH_LABELS.map((label, i) => ({
		month: i + 1,
		label,
		count: 0
	}));
	const days = new Set<string>();
	const dishes = new Map<string, RecapDish>();
	const labels = new Map<string, number>();
	let totalPhotos = 0;

	for (const entry of inYear) {
		days.add(entry.mealDate);
		if (entry.slot in slotBreakdown) slotBreakdown[entry.slot]++;
		monthlyCounts[Number(entry.mealDate.slice(5, 7)) - 1].count++;
		totalPhotos += Math.max(0, entry.photoCount || 0);
		if (entry.dishId && entry.dishName !== null) {
			const seen = dishes.get(entry.dishId);
			if (seen) seen.count++;
			else {
				dishes.set(entry.dishId, {
					dishId: entry.dishId,
					name: entry.dishName,
					label: entry.label,
					plateStyle: entry.plateStyle,
					plateShape: entry.plateShape,
					coverUrl: entry.coverUrl,
					coverIsCutout: entry.coverIsCutout,
					count: 1
				});
			}
			const label = entry.label?.trim();
			if (label) labels.set(label, (labels.get(label) ?? 0) + 1);
		}
	}

	const topDishes = [...dishes.values()]
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
		.slice(0, RECAP_TOP);
	const topLabels = [...labels]
		.map(([label, count]) => ({ label, count }))
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
		.slice(0, RECAP_TOP);
	const busiestMonth = monthlyCounts.reduce<RecapMonth | null>(
		(best, month) => (month.count > (best?.count ?? 0) ? month : best),
		null
	);

	return {
		year,
		availableYears: [...new Set([year, ...availableYears])].sort((a, b) => b - a),
		totalMeals: inYear.length,
		uniqueDays: days.size,
		uniqueDishes: dishes.size,
		totalPhotos,
		topDishes,
		slotBreakdown,
		monthlyCounts,
		busiestMonth: busiestMonth ? { ...busiestMonth } : null,
		topLabels,
		longestStreakDays: longestStreak([...days].sort())
	};
}
