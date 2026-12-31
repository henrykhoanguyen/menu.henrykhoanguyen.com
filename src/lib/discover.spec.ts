import { describe, expect, it } from 'vitest';
import {
	DISCOVER_CUISINES,
	DISCOVER_POSTS,
	aggregateShoppingList,
	buildSavedEntries,
	filterDiscoverPosts,
	formatShoppingListText,
	getDiscoverPost,
	likerNames,
	type DiscoverPostState
} from './discover';
import { MENU_LIMITS, cleanTag } from './menu';
import { isValidPlateShape, isValidPlateStyle } from './plates';

describe('DISCOVER_POSTS', () => {
	it('has 10 posts with distinct ids and clips', () => {
		expect(DISCOVER_POSTS).toHaveLength(10);
		expect(new Set(DISCOVER_POSTS.map((p) => p.id)).size).toBe(10);
		expect(new Set(DISCOVER_POSTS.map((p) => p.mixkitId)).size).toBe(10);
	});

	it.each(DISCOVER_POSTS.map((post) => [post.id, post] as const))(
		'%s can become a dish as it is',
		(id, post) => {
			expect(getDiscoverPost(id)).toBe(post);
			expect(DISCOVER_CUISINES).toContain(post.cuisine);
			expect(isValidPlateStyle(post.plateStyle)).toBe(true);
			expect(isValidPlateShape(post.plateShape)).toBe(true);
			expect(post.videoUrl).toBe(`/api/discover/media/${id}`);
			expect(post.posterUrl).toBe(`/api/discover/media/${id}?kind=poster`);

			expect(post.ingredients.length).toBeGreaterThanOrEqual(5);
			expect(post.ingredients.length).toBeLessThanOrEqual(8);
			expect(new Set(post.ingredients).size).toBe(post.ingredients.length);
			for (const item of post.ingredients) {
				expect(item).toBe(cleanTag(item));
				expect(item.length).toBeLessThanOrEqual(MENU_LIMITS.tag);
			}
			expect(post.steps.length).toBeGreaterThanOrEqual(4);
			expect(post.steps.length).toBeLessThanOrEqual(6);
			for (const step of post.steps) expect(step.length).toBeLessThanOrEqual(MENU_LIMITS.step);
		}
	);

	it('finds nothing for unknown ids', () => {
		expect(getDiscoverPost('__proto__')).toBeNull();
		expect(getDiscoverPost(undefined)).toBeNull();
	});
});

describe('filterDiscoverPosts', () => {
	it('applies the cuisine and time filters together', () => {
		const ids = (filters: Parameters<typeof filterDiscoverPosts>[1]) =>
			filterDiscoverPosts(DISCOVER_POSTS, filters).map((p) => p.id);
		expect(ids({})).toHaveLength(10);
		expect(ids({ cuisine: 'Japanese' })).toEqual(['shoyu-ramen', 'salmon-sushi']);
		expect(ids({ cuisine: 'Japanese', maxMinutes: 25 })).toEqual(['salmon-sushi']);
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

describe('likerNames', () => {
	it('puts this member first', () => {
		const likedBy = [
			{ id: 'a', name: 'Robin' },
			{ id: 'b', name: 'Sam' }
		];
		expect(likerNames(likedBy, 'b')).toBe('you and Robin');
		expect(likerNames(likedBy, null)).toBe('Robin and Sam');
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
		expect(formatShoppingListText([])).toBe('');
	});
});
