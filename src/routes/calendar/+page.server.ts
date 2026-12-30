// The calendar and food diary read their state from the URL (?view, ?span,
// ?month, ?date, ?dish, ?slot) so a sync-triggered invalidateAll() refetches exactly
// what is on screen.

import {
	TIMELINE_PAGE_SIZE,
	addDaysIso,
	buildMonthGrid,
	gridRange,
	isMealSlot,
	isValidMealDate,
	todayIso,
	type MealSlot,
	type WeekStart
} from '$lib/calendar';
import { getHousehold } from '$lib/server/auth';
import { listDishes } from '$lib/server/dishes';
import { getDb } from '$lib/server/http';
import { listMeals, type DishOption, type MealLog, type MealPage } from '$lib/server/meals';
import type { PageServerLoad } from './$types';

export type CalendarView = 'calendar' | 'diary';
export type CalendarSpan = 'month' | 'week';

function monthOf(param: string | null, fallback: string): { year: number; month: number } {
	const value = param && /^\d{4}-\d{2}$/.test(param) ? param : fallback.slice(0, 7);
	const [year, month] = value.split('-').map(Number);
	return month >= 1 && month <= 12
		? { year, month }
		: { year: Number(fallback.slice(0, 4)), month: Number(fallback.slice(5, 7)) };
}

export const load: PageServerLoad = async ({ platform, locals, url }) => {
	const params = url.searchParams;
	const view: CalendarView = params.get('view') === 'diary' ? 'diary' : 'calendar';
	const span: CalendarSpan = params.get('span') === 'week' ? 'week' : 'month';
	const dateParam = params.get('date');
	const today = todayIso();
	const selectedDate = isValidMealDate(dateParam) ? dateParam : today;
	const month = monthOf(params.get('month'), selectedDate);
	const slotParam = params.get('slot');
	const filters = {
		dishId: params.get('dish') || null,
		slot: isMealSlot(slotParam) ? (slotParam as MealSlot) : null
	};

	const db = getDb(platform);
	const empty = {
		available: db !== null,
		today,
		view,
		span,
		selectedDate,
		month,
		filters,
		weekStart: 'mon' as WeekStart,
		meals: [] as MealLog[],
		dishes: [] as DishOption[],
		timeline: null as MealPage | null
	};
	if (!db || !locals.user) return empty;
	const householdId = locals.user.householdId;

	const household = await getHousehold(db, householdId);
	const weekStart: WeekStart = household?.weekStart ?? 'mon';
	// Six days either side covers the selected day's week whichever day it starts
	// on, so a week spanning two months (or years) always has all its meals.
	const range =
		span === 'week'
			? { from: addDaysIso(selectedDate, -6), to: addDaysIso(selectedDate, 6) }
			: gridRange(buildMonthGrid(month.year, month.month, weekStart));

	const [page, dishes, timeline] = await Promise.all([
		listMeals(db, householdId, { mode: 'range', ...range }),
		listDishes(db, householdId, { sort: 'most_cooked' }),
		view === 'diary'
			? listMeals(db, householdId, {
					mode: 'timeline',
					limit: TIMELINE_PAGE_SIZE,
					dishId: filters.dishId ?? undefined,
					slot: filters.slot ?? undefined
				})
			: Promise.resolve(null)
	]);

	return {
		...empty,
		weekStart,
		meals: page.meals,
		dishes: dishes.map((dish): DishOption => ({
			id: dish.id,
			name: dish.name,
			label: dish.label,
			plateStyle: dish.plateStyle,
			plateShape: dish.plateShape,
			coverUrl: dish.coverUrl,
			coverIsCutout: dish.coverIsCutout,
			cookCount: dish.cookCount
		})),
		timeline
	};
};
