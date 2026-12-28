import { describe, expect, it } from 'vitest';
import type { MealSlot } from '$lib/calendar';
import { computeRecap, isRecapYear, longestStreak, type RecapEntry } from './recap';

type Dish = { id: string; name: string; label?: string | null };

const PHO: Dish = { id: 'pho', name: 'Pho', label: 'Soup' };
const CURRY: Dish = { id: 'curry', name: 'Curry', label: 'Weeknight' };
const BAO: Dish = { id: 'bao', name: 'Bao', label: 'Weeknight' };

function entry(
	mealDate: string,
	dish: Dish | null = null,
	slot: MealSlot = 'dinner',
	photoCount = 0
): RecapEntry {
	return {
		mealDate,
		slot,
		dishId: dish?.id ?? null,
		dishName: dish?.name ?? null,
		label: dish?.label ?? null,
		plateStyle: dish ? 'linen-round' : null,
		plateShape: dish ? 'round' : null,
		coverUrl: null,
		coverIsCutout: false,
		photoCount
	};
}

describe('computeRecap', () => {
	const entries = [
		entry('2026-01-05', PHO, 'lunch', 2),
		entry('2026-01-05', CURRY, 'dinner'),
		entry('2026-01-06', CURRY, 'dinner', 1),
		entry('2026-03-10', BAO, 'snack'),
		entry('2026-03-11', BAO, 'breakfast'),
		entry('2026-03-12', null, 'breakfast'),
		entry('2026-03-13', PHO, 'dinner'),
		// Other years are ignored.
		entry('2025-12-31', PHO, 'dinner', 5),
		entry('2027-01-01', PHO, 'dinner')
	];
	const recap = computeRecap(2026, entries, [2025, 2026, 2027]);

	it('counts meals, days, dishes and photos in the year only', () => {
		expect(recap.year).toBe(2026);
		expect(recap.totalMeals).toBe(7);
		expect(recap.uniqueDays).toBe(6);
		expect(recap.uniqueDishes).toBe(3);
		expect(recap.totalPhotos).toBe(3);
	});

	it('ranks top dishes by count, breaking ties by name', () => {
		expect(recap.topDishes.map((d) => [d.name, d.count])).toEqual([
			['Bao', 2],
			['Curry', 2],
			['Pho', 2]
		]);
		expect(recap.topDishes[0]).toMatchObject({
			dishId: 'bao',
			label: 'Weeknight',
			plateStyle: 'linen-round',
			plateShape: 'round',
			coverUrl: null
		});
	});

	it('keeps at most five top dishes', () => {
		const many = Array.from({ length: 8 }, (_, i) =>
			entry(`2026-02-0${i + 1}`, { id: `d${i}`, name: `Dish ${i}` })
		);
		expect(computeRecap(2026, many, []).topDishes).toHaveLength(5);
	});

	it('breaks meals down by slot', () => {
		expect(recap.slotBreakdown).toEqual({ breakfast: 2, lunch: 1, dinner: 3, snack: 1 });
	});

	it('counts each month and finds the busiest', () => {
		expect(recap.monthlyCounts).toHaveLength(12);
		expect(recap.monthlyCounts[0]).toEqual({ month: 1, label: 'Jan', count: 3 });
		expect(recap.monthlyCounts[2]).toEqual({ month: 3, label: 'Mar', count: 4 });
		expect(recap.monthlyCounts[11]).toEqual({ month: 12, label: 'Dec', count: 0 });
		expect(recap.busiestMonth).toEqual({ month: 3, label: 'Mar', count: 4 });
	});

	it('ranks favourite labels', () => {
		expect(recap.topLabels).toEqual([
			{ label: 'Weeknight', count: 4 },
			{ label: 'Soup', count: 2 }
		]);
	});

	it('finds the longest run of consecutive days', () => {
		// Mar 10-13 beats Jan 5-6.
		expect(recap.longestStreakDays).toBe(4);
	});

	it('lists available years newest first, always including the year', () => {
		expect(recap.availableYears).toEqual([2027, 2026, 2025]);
		expect(computeRecap(2030, [], [2024, 2026]).availableYears).toEqual([2030, 2026, 2024]);
	});

	it('handles an empty year', () => {
		const empty = computeRecap(2026, [], []);
		expect(empty).toMatchObject({
			totalMeals: 0,
			uniqueDays: 0,
			uniqueDishes: 0,
			totalPhotos: 0,
			topDishes: [],
			topLabels: [],
			busiestMonth: null,
			longestStreakDays: 0,
			availableYears: [2026]
		});
		expect(empty.slotBreakdown).toEqual({ breakfast: 0, lunch: 0, dinner: 0, snack: 0 });
		expect(empty.monthlyCounts.every((m) => m.count === 0)).toBe(true);
	});
});

describe('longest streak', () => {
	it('runs through Feb 29 in a leap year', () => {
		const recap = computeRecap(
			2028,
			[entry('2028-02-28'), entry('2028-02-29'), entry('2028-03-01'), entry('2028-03-01')],
			[]
		);
		expect(recap.longestStreakDays).toBe(3);
	});

	it('breaks across Feb 28 to Mar 1 gaps in a leap year', () => {
		expect(longestStreak(['2028-02-28', '2028-03-01'])).toBe(1);
		expect(longestStreak(['2026-02-28', '2026-03-01'])).toBe(2);
	});

	it('stops at the year boundary', () => {
		const days = [
			entry('2025-12-29'),
			entry('2025-12-30'),
			entry('2025-12-31'),
			entry('2026-01-01'),
			entry('2026-01-02')
		];
		expect(computeRecap(2026, days, []).longestStreakDays).toBe(2);
		expect(computeRecap(2025, days, []).longestStreakDays).toBe(3);
		expect(longestStreak(['2025-12-31', '2026-01-01'])).toBe(2);
	});

	it('is zero for no days and one for a single day', () => {
		expect(longestStreak([])).toBe(0);
		expect(longestStreak(['2026-05-05'])).toBe(1);
	});
});

describe('isRecapYear', () => {
	it('accepts whole years from 2000 to 2100', () => {
		expect(isRecapYear(2000)).toBe(true);
		expect(isRecapYear(2100)).toBe(true);
		expect(isRecapYear(1999)).toBe(false);
		expect(isRecapYear(2101)).toBe(false);
		expect(isRecapYear(2026.5)).toBe(false);
		expect(isRecapYear('2026')).toBe(false);
	});
});
