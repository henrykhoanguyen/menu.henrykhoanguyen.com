// Pick discovery: the curated recipe videos and the pure helpers around them.
// Likes and shopping checkoffs are stored by post id and ingredient, so ids are
// forever: add posts, never rename one. Shared by the server and the Pick
// screen, so keep this file free of DOM and server imports.

import { cleanTag } from './menu';
import type { PlateShape } from './plates';
import { collapse } from './text';

export const DISCOVER_CUISINES = [
	'Japanese',
	'Chinese',
	'Vietnamese',
	'Korean',
	'Mexican',
	'American',
	'Indian'
] as const;
export type DiscoverCuisine = (typeof DISCOVER_CUISINES)[number];

export type DiscoverPost = {
	id: string;
	name: string;
	cuisine: DiscoverCuisine;
	prepMinutes: number;
	tagline: string;
	/** Grocery-list items; they become the dish's tags when promoted. */
	ingredients: readonly string[];
	steps: readonly string[];
	videoUrl: string;
	posterUrl: string;
	/** The Mixkit clip the media proxy streams for this post. */
	mixkitId: number;
	plateStyle: string;
	plateShape: PlateShape;
};

const CATALOG: readonly Omit<DiscoverPost, 'videoUrl' | 'posterUrl'>[] = [
	{
		id: 'shoyu-ramen',
		name: 'Shoyu Ramen',
		cuisine: 'Japanese',
		prepMinutes: 30,
		tagline: 'Springy noodles, soy-dark broth and a jammy egg.',
		ingredients: [
			'ramen noodles',
			'chicken broth',
			'soy sauce',
			'eggs',
			'garlic',
			'ginger',
			'scallions',
			'nori'
		],
		steps: [
			'Boil the eggs for 6½ minutes, cool them in ice water and peel.',
			'Sizzle sliced garlic and ginger in a little oil until fragrant.',
			'Add the broth and soy sauce and simmer for 15 minutes.',
			'Cook the noodles until just springy, then drain well.',
			'Ladle the broth over the noodles and top with halved eggs, scallions and nori.'
		],
		mixkitId: 3084,
		plateStyle: 'indigo-tokusa',
		plateShape: 'bowl'
	},
	{
		id: 'salmon-sushi',
		name: 'Salmon Sushi',
		cuisine: 'Japanese',
		prepMinutes: 25,
		tagline: 'Silky salmon over warm, vinegared rice.',
		ingredients: [
			'sushi-grade salmon',
			'sushi rice',
			'rice vinegar',
			'sugar',
			'nori',
			'soy sauce',
			'wasabi'
		],
		steps: [
			'Rinse the rice until the water runs clear, then cook it.',
			'Fold in rice vinegar, sugar and a pinch of salt, then fan until just warm.',
			'Slice the chilled salmon across the grain into thin pieces.',
			'With damp hands, shape the rice into small ovals and drape salmon over each.',
			'Wrap with a strip of nori and serve with soy sauce and wasabi.'
		],
		mixkitId: 32518,
		plateStyle: 'charcoal-tile',
		plateShape: 'soft-square'
	},
	{
		id: 'steamed-dumplings',
		name: 'Steamed Dumplings',
		cuisine: 'Chinese',
		prepMinutes: 35,
		tagline: 'Juicy pork parcels, made for folding together.',
		ingredients: [
			'dumpling wrappers',
			'ground pork',
			'napa cabbage',
			'scallions',
			'ginger',
			'soy sauce',
			'sesame oil'
		],
		steps: [
			'Finely chop the cabbage, salt it for 5 minutes and squeeze it dry.',
			'Mix the pork, cabbage, scallions, ginger, soy sauce and sesame oil until sticky.',
			'Spoon a little filling onto each wrapper, wet the edge and pleat it shut.',
			'Steam in a lined steamer for 10 minutes, until the pork is cooked through.',
			'Serve hot with soy sauce for dipping.'
		],
		mixkitId: 48802,
		plateStyle: 'celadon-oval',
		plateShape: 'oval'
	},
	{
		id: 'wok-stir-fry',
		name: 'Wok Stir-Fry',
		cuisine: 'Chinese',
		prepMinutes: 20,
		tagline: 'High heat, crisp vegetables, dinner in minutes.',
		ingredients: [
			'chicken thighs',
			'bell peppers',
			'broccoli',
			'garlic',
			'ginger',
			'soy sauce',
			'cornstarch',
			'jasmine rice'
		],
		steps: [
			'Start the rice, then toss sliced chicken with soy sauce and cornstarch.',
			'Heat oil in a very hot wok, sear the chicken until cooked through and set aside.',
			'Stir-fry the broccoli and peppers for 3 minutes, keeping them crisp.',
			'Add the garlic and ginger for 30 seconds, then return the chicken.',
			'Splash in soy sauce, toss until glossy and serve over the rice.'
		],
		mixkitId: 9286,
		plateStyle: 'emerald-drip',
		plateShape: 'coupe'
	},
	{
		id: 'noodle-soup',
		name: 'Beef Pho',
		cuisine: 'Vietnamese',
		prepMinutes: 40,
		tagline: 'Star anise broth, rice noodles and a heap of herbs.',
		ingredients: [
			'rice noodles',
			'beef sirloin',
			'beef broth',
			'star anise',
			'ginger',
			'fish sauce',
			'thai basil',
			'limes'
		],
		steps: [
			'Char thick slices of ginger in a dry pot, then toast the star anise.',
			'Pour in the broth and fish sauce and simmer gently for 25 minutes.',
			'Soak or boil the rice noodles until tender, then divide between bowls.',
			'Slice the beef as thinly as you can and lay it over the noodles.',
			'Strain the boiling broth over the beef so it cooks in the bowl.',
			'Finish with Thai basil and a squeeze of lime.'
		],
		mixkitId: 45172,
		plateStyle: 'ash-bowl',
		plateShape: 'bowl'
	},
	{
		id: 'street-tacos',
		name: 'Street Tacos',
		cuisine: 'Mexican',
		prepMinutes: 25,
		tagline: 'Charred steak, warm corn tortillas, plenty of lime.',
		ingredients: [
			'corn tortillas',
			'skirt steak',
			'white onion',
			'cilantro',
			'limes',
			'garlic',
			'cumin'
		],
		steps: [
			'Rub the steak with lime juice, crushed garlic, cumin and salt.',
			'Sear over high heat for 3 minutes a side, then rest for 5 minutes.',
			'Warm the tortillas in a dry pan until they blister.',
			'Chop the steak small and pile it onto the tortillas.',
			'Top with diced onion, cilantro and a squeeze of lime.'
		],
		mixkitId: 3087,
		plateStyle: 'clay-platter',
		plateShape: 'oval'
	},
	{
		id: 'garlic-butter-steak',
		name: 'Garlic Butter Steak',
		cuisine: 'American',
		prepMinutes: 20,
		tagline: 'A deep crust, basted in garlic and thyme.',
		ingredients: ['ribeye steaks', 'butter', 'garlic', 'thyme', 'black pepper', 'olive oil'],
		steps: [
			'Pat the steaks dry and season well with salt and pepper.',
			'Heat the oil in a heavy pan until it shimmers, then sear for 3 minutes a side.',
			'Lower the heat and add the butter, crushed garlic and thyme.',
			'Tilt the pan and baste for 1 to 2 minutes, until done to your liking.',
			'Rest for 5 minutes, then slice and spoon over the pan butter.'
		],
		mixkitId: 45724,
		plateStyle: 'kiln-ink',
		plateShape: 'round'
	},
	{
		id: 'crispy-chicken-burger',
		name: 'Crispy Chicken Burger',
		cuisine: 'American',
		prepMinutes: 25,
		tagline: 'Shatter-crisp chicken, cool slaw, soft bun.',
		ingredients: [
			'chicken thighs',
			'burger buns',
			'buttermilk',
			'flour',
			'paprika',
			'green cabbage',
			'mayonnaise',
			'pickles'
		],
		steps: [
			'Coat the chicken in buttermilk, then press it into flour seasoned with paprika and salt.',
			'Shallow-fry for 5 minutes a side, until deep golden and cooked through.',
			'Toss shredded cabbage with mayonnaise and a pinch of salt.',
			'Toast the buns, cut side down, until golden.',
			'Stack the chicken, slaw and pickles in the buns.'
		],
		mixkitId: 3537,
		plateStyle: 'cherry-dot',
		plateShape: 'round'
	},
	{
		id: 'korean-bbq-grill',
		name: 'Gochujang Beef Bulgogi',
		cuisine: 'Korean',
		prepMinutes: 30,
		tagline: 'Sweet, smoky beef to wrap in crisp lettuce.',
		ingredients: [
			'beef sirloin',
			'gochujang',
			'soy sauce',
			'pears',
			'garlic',
			'sesame oil',
			'lettuce',
			'jasmine rice'
		],
		steps: [
			'Grate the pear and garlic and mix with gochujang, soy sauce and sesame oil.',
			'Slice the beef thinly and marinate for 15 minutes while the rice cooks.',
			'Get a grill or heavy pan very hot.',
			'Grill the beef in batches for 1 to 2 minutes a side, until charred at the edges.',
			'Serve with the rice and lettuce leaves for wrapping.'
		],
		mixkitId: 45723,
		plateStyle: 'raw-terracotta',
		plateShape: 'round'
	},
	{
		id: 'spiced-stew-curry',
		name: 'Butter Chicken',
		cuisine: 'Indian',
		prepMinutes: 35,
		tagline: 'Velvety tomato, warm spice, rice to catch it all.',
		ingredients: [
			'chicken thighs',
			'yogurt',
			'garam masala',
			'crushed tomatoes',
			'butter',
			'heavy cream',
			'garlic',
			'basmati rice'
		],
		steps: [
			'Mix bite-size chicken with yogurt, half the garam masala and salt.',
			'Start the rice, then brown the chicken in half the butter and set aside.',
			'Cook the garlic and remaining garam masala in the rest of the butter for 1 minute.',
			'Add the tomatoes and simmer for 10 minutes, until thick.',
			'Stir in the cream and chicken, simmer until cooked through and serve over the rice.'
		],
		mixkitId: 22022,
		plateStyle: 'honey-bowl',
		plateShape: 'bowl'
	}
];

export const DISCOVER_POSTS: readonly DiscoverPost[] = CATALOG.map((post) => ({
	...post,
	videoUrl: `/api/discover/media/${post.id}`,
	posterUrl: `/api/discover/media/${post.id}?kind=poster`
}));

const BY_ID = new Map<unknown, DiscoverPost>(DISCOVER_POSTS.map((post) => [post.id, post]));

/** The catalog post with this id, or null for anything else. */
export function getDiscoverPost(id: unknown): DiscoverPost | null {
	return BY_ID.get(id) ?? null;
}

export type DiscoverFilters = { cuisine?: DiscoverCuisine | null; maxMinutes?: number | null };

/** The posts matching every filter that is set. */
export function filterDiscoverPosts<T extends Pick<DiscoverPost, 'cuisine' | 'prepMinutes'>>(
	posts: readonly T[],
	{ cuisine, maxMinutes }: DiscoverFilters
): T[] {
	return posts.filter(
		(post) =>
			(!cuisine || post.cuisine === cuisine) && (!maxMinutes || post.prepMinutes <= maxMinutes)
	);
}

// --- Saved posts ------------------------------------------------------------

export type DiscoverLiker = { id: string; name: string };

/** The household's likes for one post. */
export type DiscoverPostState = {
	postId: string;
	likedBy: DiscoverLiker[];
	likedByMe: boolean;
	promotedDishId: string | null;
	latestLikedAt: string;
};

export type SavedEntry = DiscoverPost & Omit<DiscoverPostState, 'postId'> & { isMatch: boolean };

/** A post is a match once two members of the household like it. */
export const MATCH_LIKES = 2;

/** The liked posts, matches first, then by newest like. */
export function buildSavedEntries(
	posts: readonly DiscoverPost[],
	state: readonly DiscoverPostState[]
): SavedEntry[] {
	const byPost = new Map(state.map(({ postId, ...likes }) => [postId, likes]));
	return posts
		.flatMap((post) => {
			const likes = byPost.get(post.id);
			if (!likes?.likedBy.length) return [];
			return [{ ...post, ...likes, isMatch: likes.likedBy.length >= MATCH_LIKES }];
		})
		.sort(
			(a, b) =>
				Number(b.isMatch) - Number(a.isMatch) || b.latestLikedAt.localeCompare(a.latestLikedAt)
		);
}

/** "you and Robin": who likes a post, this member first. */
export function likerNames(likedBy: readonly DiscoverLiker[], meId: string | null): string {
	const others = likedBy.filter((liker) => liker.id !== meId).map((liker) => liker.name);
	const names = others.length < likedBy.length ? ['you', ...others] : others;
	return new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
}

// --- Shopping list ----------------------------------------------------------

export type ShoppingItem = {
	/** The ingredient as cleanTag() stores it; what a checkoff is saved under. */
	key: string;
	name: string;
	/** The dishes that need it. */
	dishes: string[];
	checked: boolean;
};

/** Every ingredient of the saved posts once: unchecked first, then alphabetical. */
export function aggregateShoppingList(
	savedPosts: readonly Pick<DiscoverPost, 'name' | 'ingredients'>[],
	checkedKeys: Iterable<string>
): ShoppingItem[] {
	const checked = new Set(checkedKeys);
	const items = new Map<string, ShoppingItem>();
	for (const post of savedPosts) {
		for (const ingredient of post.ingredients) {
			const key = cleanTag(ingredient);
			if (!key) continue;
			const item = items.get(key);
			if (!item) {
				items.set(key, {
					key,
					name: collapse(ingredient),
					dishes: [post.name],
					checked: checked.has(key)
				});
			} else if (!item.dishes.includes(post.name)) item.dishes.push(post.name);
		}
	}
	return [...items.values()].sort(
		(a, b) => Number(a.checked) - Number(b.checked) || a.key.localeCompare(b.key)
	);
}

/** The list as plain text for the clipboard, one "[ ] garlic (Shoyu Ramen)" per line. */
export function formatShoppingListText(items: readonly ShoppingItem[]): string {
	return items
		.map(({ name, dishes, checked }) => `[${checked ? 'x' : ' '}] ${name} (${dishes.join(', ')})`)
		.join('\n');
}
