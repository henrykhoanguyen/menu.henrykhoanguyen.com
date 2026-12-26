// The "What to cook" picker: a gentle weighted draw from the household's
// menu. Dishes never cooked, or not cooked for a while, are a little more
// likely to come up; recent favourites keep a fair chance. Pure, so
// picker.spec.ts can drive it with a seeded random source.

import { isValidMealDate, todayIso } from '$lib/calendar';

/** The parts of a dish the picker reads. */
export type PickableDish = {
	id: string;
	label: string | null;
	tags: string[];
	lastCookedDate: string | null;
};

export type PickFilter = { label?: string | null; tag?: string | null };

export type PickOptions = PickFilter & {
	/** The dish on screen now; skipped whenever another candidate exists. */
	excludeId?: string | null;
	/** 'YYYY-MM-DD'; defaults to the device's today. */
	today?: string;
	/** Returns [0, 1); defaults to Math.random. */
	rng?: () => number;
};

/** Weight of a dish that has never been cooked: the most likely to come up. */
export const NEVER_COOKED_WEIGHT = 6;
/** Every dish keeps at least this weight, so last night's dinner can still win. */
export const MIN_WEIGHT = 1;
/** Days for the weight to climb from the floor to just under "never cooked". */
export const WEIGHT_RAMP_DAYS = 60;

/** Dishes matching the label and ingredient tag (either may be empty). */
export function filterCandidates<T extends PickableDish>(
	dishes: readonly T[],
	filter: PickFilter = {}
): T[] {
	const label = filter.label?.trim();
	const tag = filter.tag?.trim().toLowerCase();
	return dishes.filter(
		(dish) => (!label || dish.label === label) && (!tag || dish.tags.includes(tag))
	);
}

/** Whole days from `from` to `to` (both 'YYYY-MM-DD'); negative when `from` is later. */
function daysBetween(from: string, to: string): number {
	const a = Date.parse(`${from}T00:00:00Z`);
	const b = Date.parse(`${to}T00:00:00Z`);
	return Math.round((b - a) / 86_400_000);
}

/**
 * How strongly to favour a dish: `NEVER_COOKED_WEIGHT` if never cooked,
 * otherwise rising from `MIN_WEIGHT` with the days since it was last cooked
 * and levelling off just below the never-cooked weight.
 */
export function dishWeight(dish: Pick<PickableDish, 'lastCookedDate'>, today: string): number {
	if (!dish.lastCookedDate || !isValidMealDate(dish.lastCookedDate)) return NEVER_COOKED_WEIGHT;
	const days = Math.max(0, daysBetween(dish.lastCookedDate, today));
	const ramp = Math.min(days, WEIGHT_RAMP_DAYS) / WEIGHT_RAMP_DAYS;
	return MIN_WEIGHT + ramp * (NEVER_COOKED_WEIGHT - MIN_WEIGHT - 0.5);
}

/**
 * A weighted random dish from those matching the filter, or null when none
 * match. `excludeId` is skipped unless it is the only candidate.
 */
export function pickRandomDish<T extends PickableDish>(
	dishes: readonly T[],
	options: PickOptions = {}
): T | null {
	let candidates = filterCandidates(dishes, options);
	if (candidates.length > 1 && options.excludeId) {
		candidates = candidates.filter((dish) => dish.id !== options.excludeId);
	}
	if (candidates.length === 0) return null;
	if (candidates.length === 1) return candidates[0];

	const today = options.today ?? todayIso();
	const rng = options.rng ?? Math.random;
	const weights = candidates.map((dish) => dishWeight(dish, today));
	const total = weights.reduce((sum, w) => sum + w, 0);
	let roll = Math.min(Math.max(rng(), 0), 0.999_999_999) * total;
	for (let i = 0; i < candidates.length; i++) {
		roll -= weights[i];
		if (roll < 0) return candidates[i];
	}
	return candidates[candidates.length - 1];
}

/** A small seeded random source (mulberry32), for tests and repeatable picks. */
export function seededRng(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
