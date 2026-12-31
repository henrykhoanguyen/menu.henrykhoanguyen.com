import { describe, expect, it } from 'vitest';
import {
	DISCOVER_POSTS,
	aggregateShoppingList,
	buildSavedEntries,
	formatShoppingListText,
	type DiscoverPostState
} from './discover';
import { MENU_LIMITS, cleanTag } from './menu';
import { isValidPlateShape, isValidPlateStyle } from './plates';

describe('DISCOVER_POSTS', () => {
	it('has distinct ids, and every post can become a dish as it is', () => {
		expect(new Set(DISCOVER_POSTS.map((post) => post.id)).size).toBe(DISCOVER_POSTS.length);
		for (const post of DISCOVER_POSTS) {
			expect(isValidPlateStyle(post.plateStyle), post.id).toBe(true);
			expect(isValidPlateShape(post.plateShape), post.id).toBe(true);
			expect(post.ingredients, post.id).toEqual([...new Set(post.ingredients.map(cleanTag))]);
			for (const item of post.ingredients) expect(item.length).toBeLessThanOrEqual(MENU_LIMITS.tag);
			for (const step of post.steps) expect(step.length).toBeLessThanOrEqual(MENU_LIMITS.step);
		}
	});
});

describe('buildSavedEntries', () => {
	it('puts matches first, then the newest like, and drops unliked or unknown posts', () => {
		const state = (postId: string, likers: string[], day: number): DiscoverPostState => ({
			postId,
			likedBy: likers.map((id) => ({ id, name: id })),
			likedByMe: false,
			promotedDishId: null,
			latestLikedAt: `2026-12-0${day}T00:00:00.000Z`
		});
		const saved = buildSavedEntries(DISCOVER_POSTS, [
			state('shoyu-ramen', ['a'], 3),
			state('salmon-sushi', ['a', 'b'], 1),
			state('street-tacos', ['b'], 4),
			state('noodle-soup', ['a', 'b'], 2),
			state('wok-stir-fry', [], 5),
			state('retired-post', ['a'], 6)
		]);
		expect(saved.map((entry) => [entry.id, entry.isMatch])).toEqual([
			['noodle-soup', true],
			['salmon-sushi', true],
			['street-tacos', false],
			['shoyu-ramen', false]
		]);
	});
});

describe('shopping list', () => {
	const items = aggregateShoppingList(
		[
			{ name: 'Ramen', ingredients: ['Soy  Sauce', 'garlic', 'Garlic'] },
			{ name: 'Stir-Fry', ingredients: ['broccoli', ' soy sauce '] }
		],
		['broccoli', 'not on the list']
	);

	it('lists each ingredient once with its dishes, unchecked first', () => {
		expect(items).toEqual([
			{ key: 'garlic', name: 'garlic', dishes: ['Ramen'], checked: false },
			{ key: 'soy sauce', name: 'Soy Sauce', dishes: ['Ramen', 'Stir-Fry'], checked: false },
			{ key: 'broccoli', name: 'broccoli', dishes: ['Stir-Fry'], checked: true }
		]);
	});

	it('formats as text for the clipboard', () => {
		expect(formatShoppingListText(items)).toBe(
			'[ ] garlic (Ramen)\n[ ] Soy Sauce (Ramen, Stir-Fry)\n[x] broccoli (Stir-Fry)'
		);
	});
});
