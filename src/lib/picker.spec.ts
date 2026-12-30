import { describe, expect, it } from 'vitest';
import { addDaysIso } from '$lib/calendar';
import {
	MIN_WEIGHT,
	dishWeight,
	filterCandidates,
	pickRandomDish,
	type PickableDish
} from './picker';

const TODAY = '2026-12-25';
const ago = (days: number) => addDaysIso(TODAY, -days);

const dish = (id: string, extra: Partial<PickableDish> = {}): PickableDish => ({
	id,
	label: null,
	tags: [],
	lastCookedDate: null,
	...extra
});

/** A small seeded random source (mulberry32). */
function seededRng(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

describe('filterCandidates', () => {
	const menu = [
		dish('a', { label: 'Weeknight', tags: ['garlic', 'rice'] }),
		dish('b', { label: 'Weekend', tags: ['garlic'] }),
		dish('c', { label: 'Weeknight', tags: ['tofu'] })
	];

	it('filters by label and by tag, together', () => {
		expect(filterCandidates(menu, { label: 'Weeknight' }).map((d) => d.id)).toEqual(['a', 'c']);
		expect(filterCandidates(menu, { tag: 'Garlic' }).map((d) => d.id)).toEqual(['a', 'b']);
		expect(filterCandidates(menu, { label: 'Weeknight', tag: 'garlic' }).map((d) => d.id)).toEqual([
			'a'
		]);
		expect(filterCandidates(menu, { label: 'Brunch' })).toEqual([]);
	});
});

describe('dishWeight', () => {
	it('rises with days since last cooked, from a positive floor', () => {
		const today = dishWeight(dish('a', { lastCookedDate: TODAY }), TODAY);
		const week = dishWeight(dish('a', { lastCookedDate: ago(7) }), TODAY);
		const month = dishWeight(dish('a', { lastCookedDate: ago(30) }), TODAY);
		expect(today).toBe(MIN_WEIGHT);
		expect(today).toBeGreaterThan(0);
		expect(week).toBeGreaterThan(today);
		expect(month).toBeGreaterThan(week);
	});

	it('treats a future (planned) date as just cooked', () => {
		expect(dishWeight(dish('a', { lastCookedDate: addDaysIso(TODAY, 3) }), TODAY)).toBe(MIN_WEIGHT);
	});
});

describe('pickRandomDish', () => {
	it('returns null for an empty menu or no matches', () => {
		expect(pickRandomDish([])).toBeNull();
		expect(pickRandomDish([dish('a', { label: 'Soup' })], { label: 'Salad' })).toBeNull();
	});

	it('picks older and never-cooked dishes more often', () => {
		const menu = [
			dish('yesterday', { lastCookedDate: ago(1) }),
			dish('long-ago', { lastCookedDate: ago(120) }),
			dish('never')
		];
		const rng = seededRng(42);
		const counts: Record<string, number> = { yesterday: 0, 'long-ago': 0, never: 0 };
		for (let i = 0; i < 3000; i++) counts[pickRandomDish(menu, { today: TODAY, rng })!.id]++;
		expect(counts.never).toBeGreaterThan(counts['long-ago']);
		expect(counts['long-ago']).toBeGreaterThan(counts.yesterday);
		// The floor keeps recent favourites in play.
		expect(counts.yesterday).toBeGreaterThan(0);
	});

	it('never repeats excludeId while another candidate exists', () => {
		const menu = [dish('a'), dish('b')];
		const rng = seededRng(1);
		for (let i = 0; i < 50; i++) {
			expect(pickRandomDish(menu, { excludeId: 'a', today: TODAY, rng })?.id).toBe('b');
		}
	});

	it('falls back to the only dish even when it is excluded', () => {
		expect(pickRandomDish([dish('a')], { excludeId: 'a' })?.id).toBe('a');
		expect(
			pickRandomDish([dish('a', { label: 'Soup' }), dish('b')], { label: 'Soup', excludeId: 'a' })
				?.id
		).toBe('a');
	});
});
