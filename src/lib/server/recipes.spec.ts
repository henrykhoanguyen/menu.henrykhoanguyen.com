// Recipe lookup: search merging across TheMealDB, Api4Meal, Forkue and
// TextualChef, detail normalisation to the Menu limits, the Wikipedia photo
// fallback, and the SSRF-safe image proxy.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MENU_LIMITS } from '$lib/menu';
import * as detailRoute from '../../routes/api/recipes/detail/+server';
import * as imageRoute from '../../routes/api/recipes/image/+server';
import * as searchRoute from '../../routes/api/recipes/search/+server';
import {
	RECIPE_LIMITS,
	getRecipeDetail,
	handleRecipeDetail,
	handleRecipeImage,
	handleRecipeSearch,
	ingredientTag,
	isAllowedRecipeImageUrl,
	mergeSummaries,
	proxyImageUrl,
	resetRecipeState,
	searchRecipes,
	splitInstructions,
	wikipediaPhoto,
	type RecipeSearch,
	type RecipeSummary
} from './recipes';
import { createEvent } from './testing';

const MEALDB_IMG = 'https://www.themealdb.com/images/media/meals/carbonara.jpg';
const API4MEAL_IMG = 'https://api4meal.online/img/b8db526c6cac4b.jpg';
const FORKUE_IMG = 'https://forkue.com/photos/butter-chicken-1600.webp?v=1b56d3a00e55';
const FORKUE_THUMB = 'https://forkue.com/photos/butter-chicken-480.webp?v=6b1b9a71f449';
const WIKI_IMG =
	'https://upload.wikimedia.org/wikipedia/commons/0/0c/B%C3%A1nh_m%C3%AC.png?utm_source=en.wikipedia.org';
const WIKI_THUMB =
	'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/30/Plato_de_birria.jpg/960px-Plato_de_birria.jpg';
const proxied = (url: string) => `/api/recipes/image?url=${encodeURIComponent(url)}`;
const USER_AGENT = 'MenuApp/1.0 (https://menu.henrykhoanguyen.com)';

const asJson = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const mealDbSearch = {
	meals: [
		{
			idMeal: '52982',
			strMeal: 'Spaghetti alla Carbonara',
			strCategory: 'Pasta',
			strArea: 'Italian',
			strMealThumb: MEALDB_IMG
		},
		{
			idMeal: '1',
			strMeal: 'Carbonara',
			strCategory: 'Pasta',
			strArea: 'Italian',
			strMealThumb: null
		}
	]
};
const api4MealSearch = {
	meals: [
		{ id: 77, name: 'Carbonara', image: API4MEAL_IMG, category: 'Pasta', country: 'Italy' },
		{ id: 78, name: 'Creamy carbonara bake', image: 'https://evil.test/x.jpg', category: 'Pasta' },
		{ id: 'bad', name: 'Ignored' }
	]
};

/** A fetch that answers by URL prefix. */
function routes(table: Record<string, () => Response | Promise<Response>>) {
	return vi.fn<typeof fetch>(async (input) => {
		const url = String(input);
		for (const [prefix, answer] of Object.entries(table)) {
			if (url.startsWith(prefix)) return answer();
		}
		throw new Error(`unexpected fetch ${url}`);
	});
}

const forkueSearch = {
	answer: '2 recipes fit.',
	total: 2,
	page: 1,
	recipes: [
		{
			name: 'Butter Chicken',
			url: 'https://forkue.com/recipe/butter-chicken/',
			minutes: 80,
			cuisine: 'Indian',
			course: 'Dinner',
			json: 'https://forkue.com/open/v1/recipes/butter-chicken.json',
			id: 'butter-chicken'
		},
		{ name: 'Sneaky', cuisine: 'X', id: '../etc/passwd' }
	],
	source: 'Forkue, CC BY 4.0'
};

const chefRecipe = (id: string, name: string, cuisine: string, extra = {}) => ({
	id,
	name,
	url: `https://textualchef.com/recipes/${id}/`,
	text: `https://textualchef.com/recipes/${id}/recipe.md`,
	description: 'A long description that the trimmed index drops.',
	cuisine,
	course: 'Dinner',
	mainIngredient: 'Pork',
	tags: ['quick'],
	...extra
});
const chefIndex = {
	title: 'Textual Chef recipes',
	recipeCount: 5,
	recipes: [
		chefRecipe('banh-mi', 'Banh Mi', 'Vietnamese', { course: 'Lunch' }),
		chefRecipe('banh-mi-thit-nuong', 'Banh Mi Thit Nuong', 'Vietnamese'),
		chefRecipe('bulgogi', 'Bulgogi', 'Korean', { mainIngredient: 'Beef' }),
		chefRecipe('Bad/Slug', 'Ignored', 'Korean'),
		chefRecipe('butter-chicken', 'Butter Chicken', 'Indian', { mainIngredient: 'Chicken' })
	]
};

const SEARCH_ROUTES = {
	'https://www.themealdb.com/api/json/v1/1/search.php': () => asJson(mealDbSearch),
	'https://api4meal.online/v1/meals?': () => asJson(api4MealSearch),
	'https://forkue.com/api/v1/recipes?': () => asJson({ ...forkueSearch, total: 0, recipes: [] }),
	'https://textualchef.com/recipes.json': () => asJson(chefIndex)
};
// TheMealDB and Api4Meal finding nothing, to look at the other two alone.
const QUIET_ROUTES = {
	...SEARCH_ROUTES,
	'https://www.themealdb.com/api/json/v1/1/search.php': () => asJson({ meals: null }),
	'https://api4meal.online/v1/meals?': () => asJson({ meals: [] })
};

const params = (entries: Record<string, string>) => new URLSearchParams(entries);
const USER = {
	id: 'user-1',
	householdId: 'house-1',
	name: 'Ana',
	email: 'ana@example.com',
	role: 'owner' as const
};

beforeEach(() => resetRecipeState());

describe('isAllowedRecipeImageUrl', () => {
	it('allows https on the default port of the five hosts', () => {
		expect(isAllowedRecipeImageUrl(MEALDB_IMG)?.href).toBe(MEALDB_IMG);
		expect(isAllowedRecipeImageUrl(API4MEAL_IMG)?.hostname).toBe('api4meal.online');
		expect(isAllowedRecipeImageUrl(FORKUE_IMG)?.hostname).toBe('forkue.com');
		expect(isAllowedRecipeImageUrl(WIKI_IMG)?.hostname).toBe('upload.wikimedia.org');
		expect(isAllowedRecipeImageUrl(WIKI_THUMB)?.hostname).toBe('thumb.wikimedia.org');
		expect(isAllowedRecipeImageUrl('https://www.themealdb.com:443/a.jpg')).not.toBeNull();
	});

	it.each([
		'',
		'not a url',
		'http://www.themealdb.com/a.jpg',
		'https://themealdb.com/a.jpg',
		'https://www.themealdb.com.evil.test/a.jpg',
		'https://evil.test/?h=www.themealdb.com',
		'https://user:pw@www.themealdb.com/a.jpg',
		'https://user@api4meal.online/a.jpg',
		'https://www.themealdb.com:8443/a.jpg',
		'https://forkue.com.evil.test/photos/a.webp',
		'https://evil.forkue.com/photos/a.webp',
		'https://user@forkue.com/photos/a.webp',
		'http://upload.wikimedia.org/a.jpg',
		'https://thumb.wikimedia.org:444/a.jpg',
		'https://commons.wikimedia.org/wiki/File:A.jpg',
		'https://en.wikipedia.org/a.jpg',
		'https://wikimedia.org/a.jpg',
		'https://textualchef.com/a.jpg',
		'https://127.0.0.1/a.jpg',
		'https://[::1]/a.jpg',
		'file:///etc/passwd',
		'javascript:alert(1)',
		`https://api4meal.online/${'a'.repeat(3000)}`
	])('rejects %s', (url) => {
		expect(isAllowedRecipeImageUrl(url)).toBeNull();
	});

	it('only proxies allowlisted images', () => {
		expect(proxyImageUrl(MEALDB_IMG)).toBe(
			`/api/recipes/image?url=${encodeURIComponent(MEALDB_IMG)}`
		);
		expect(proxyImageUrl('https://evil.test/x.jpg')).toBeNull();
		expect(proxyImageUrl(null)).toBeNull();
	});
});

describe('search', () => {
	it('suggests popular dishes for short queries without fetching', async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		const empty = await handleRecipeSearch(params({ q: '' }), 'u', { fetchImpl });
		const body = (await empty.json()) as RecipeSearch;
		expect(body).toMatchObject({ query: '', items: [] });
		expect(body.suggestions).toHaveLength(8);
		const one = (await (
			await handleRecipeSearch(params({ q: 'p' }), 'u', { fetchImpl })
		).json()) as RecipeSearch;
		expect(one.suggestions[0]).toBe('Pho');
		expect(one.suggestions.every((s) => s.toLowerCase().includes('p'))).toBe(true);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('rejects long queries', async () => {
		const response = await handleRecipeSearch(params({ q: 'a'.repeat(81) }), 'u');
		expect(response.status).toBe(400);
	});

	it('merges every source, deduping by name and preferring photos', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		const result = await searchRecipes('carbonara', { fetchImpl });
		expect(fetchImpl).toHaveBeenCalledTimes(4);
		expect(result.items.map((item) => item.id)).toEqual([
			'api4meal:77',
			'mealdb:52982',
			'api4meal:78'
		]);
		expect(result.items[0]).toEqual({
			id: 'api4meal:77',
			source: 'api4meal',
			name: 'Carbonara',
			category: 'Pasta',
			cuisine: 'Italy',
			proxyImageUrl: `/api/recipes/image?url=${encodeURIComponent(API4MEAL_IMG)}`
		});
		expect(result.items[2].proxyImageUrl).toBeNull();
		expect(result.suggestions).toEqual([
			'Carbonara',
			'Spaghetti alla Carbonara',
			'Creamy carbonara bake',
			'Spaghetti Carbonara'
		]);
	});

	it('treats accented and plain names from different sources as one dish', () => {
		const make = (id: string, name: string, image: string | null): RecipeSummary => ({
			id,
			source: 'mealdb',
			name,
			category: '',
			cuisine: '',
			proxyImageUrl: image
		});
		const merged = mergeSummaries('creme brulee', [
			[make('mealdb:1', 'Creme Brulee', null)],
			[make('api4meal:2', 'Crème brûlée', '/photo')],
			[make('forkue:3', 'Cre\u0300me bru\u0302le\u0301e', null)]
		]);
		expect(merged.map((item) => item.id)).toEqual(['api4meal:2']);
	});

	it('drops a source whose JSON runs over the byte cap, without reading it all', async () => {
		const chunk = new TextEncoder().encode(' '.repeat(256 * 1024));
		let sent = 0;
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += chunk.byteLength;
				controller.enqueue(chunk);
			}
		});
		const fetchImpl = routes({
			...SEARCH_ROUTES,
			'https://www.themealdb.com/api/json/v1/1/search.php': () => new Response(endless)
		});
		const result = await searchRecipes('carbonara', { fetchImpl });
		expect(result.items.map((item) => item.source)).toEqual(['api4meal', 'api4meal']);
		expect(sent).toBeLessThanOrEqual(RECIPE_LIMITS.jsonBytes + 3 * chunk.byteLength);
	});

	it('encodes the query in every upstream URL', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		await searchRecipes('mac & cheese', { fetchImpl });
		const urls = fetchImpl.mock.calls.map(([url]) => String(url));
		expect(urls).toContain(
			'https://www.themealdb.com/api/json/v1/1/search.php?s=mac%20%26%20cheese'
		);
		expect(urls).toContain(
			'https://api4meal.online/v1/meals?q=mac%20%26%20cheese&lang=en&limit=20'
		);
		expect(urls).toContain('https://forkue.com/api/v1/recipes?q=mac%20%26%20cheese&limit=16');
		for (const [, init] of fetchImpl.mock.calls) {
			expect(init?.signal).toBeInstanceOf(AbortSignal);
			expect(init?.redirect).toBe('manual');
			expect(new Headers(init?.headers).get('user-agent')).toBe(USER_AGENT);
		}
	});

	it('survives one source failing or returning junk', async () => {
		const fetchImpl = routes({
			'https://www.themealdb.com': () => {
				throw new DOMException('timed out', 'TimeoutError');
			},
			'https://api4meal.online': () => asJson(api4MealSearch)
		});
		const result = await searchRecipes('carbonara', { fetchImpl });
		expect(result.items.map((item) => item.source)).toEqual(['api4meal', 'api4meal']);

		resetRecipeState();
		const junk = routes({
			'https://www.themealdb.com': () => asJson({ meals: null }),
			'https://api4meal.online': () => new Response('oops', { status: 500 })
		});
		expect((await searchRecipes('carbonara', { fetchImpl: junk })).items).toEqual([]);
	});

	it('caches results for five minutes', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		let clock = 0;
		await searchRecipes('Carbonara', { fetchImpl, now: () => clock });
		await searchRecipes('carbonara', { fetchImpl, now: () => clock });
		expect(fetchImpl).toHaveBeenCalledTimes(4);
		clock += 5 * 60_000;
		await searchRecipes('carbonara', { fetchImpl, now: () => clock });
		// The TextualChef index is still fresh, so only the three live searches repeat.
		expect(fetchImpl).toHaveBeenCalledTimes(7);
	});

	it('does not cache a search where every source failed', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => {
			throw new TypeError('offline');
		});
		await searchRecipes('carbonara', { fetchImpl });
		await searchRecipes('carbonara', { fetchImpl });
		// The live searches are asked again; the failed TextualChef index waits a minute.
		expect(fetchImpl).toHaveBeenCalledTimes(7);
	});

	it('limits each member to 60 searches a minute', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		const deps = { fetchImpl, now: () => 5_000 };
		for (let i = 0; i < RECIPE_LIMITS.searchRequests; i++) {
			expect((await handleRecipeSearch(params({ q: `dish ${i}` }), 'a', deps)).status).toBe(200);
		}
		const limited = await handleRecipeSearch(params({ q: 'more' }), 'a', deps);
		expect(limited.status).toBe(429);
		expect(limited.headers.get('retry-after')).toBe('60');
		expect((await handleRecipeSearch(params({ q: 'more' }), 'b', deps)).status).toBe(200);
		// Short queries never count or hit the limit.
		expect((await handleRecipeSearch(params({ q: 'p' }), 'a', deps)).status).toBe(200);
	});

	it('caps the merged list at 16, exact and prefix matches first', () => {
		const make = (source: 'mealdb' | 'api4meal', name: string, i: number): RecipeSummary => ({
			id: `${source}:${i}`,
			source,
			name,
			category: '',
			cuisine: '',
			proxyImageUrl: null
		});
		const a = Array.from({ length: 12 }, (_, i) => make('mealdb', `Spicy ramen ${i}`, i));
		const b = [
			...Array.from({ length: 12 }, (_, i) => make('api4meal', `Miso ramen ${i}`, i)),
			make('api4meal', 'Ramen', 99)
		];
		const merged = mergeSummaries('ramen', [a, b]);
		expect(merged).toHaveLength(16);
		expect(merged[0].name).toBe('Ramen');
	});
});

describe('detail', () => {
	const mealDbMeal = {
		idMeal: '52982',
		strMeal: 'Spaghetti alla Carbonara',
		strCategory: 'Pasta',
		strArea: 'Italian',
		strInstructions:
			'STEP 1\r\nPut a large saucepan of water on to boil.\r\n\r\nSTEP 2\r\n2. Finely chop the pancetta.\r\n\r\n3\r\nServe.',
		strMealThumb: MEALDB_IMG,
		strSource: 'https://www.bbcgoodfood.com/recipes/carbonara',
		strYoutube: 'javascript:alert(1)',
		strIngredient1: 'Spaghetti',
		strMeasure1: '320g',
		strIngredient2: 'Egg Yolks',
		strMeasure2: ' ',
		strIngredient3: 'spaghetti',
		strMeasure3: '1 pinch',
		strIngredient4: '',
		strMeasure4: ' '
	};
	const api4MealMeal = {
		id: 4697200,
		name: 'Almond pasta',
		image: API4MEAL_IMG,
		category: 'Pasta',
		country: 'International',
		ingredients: [
			'250 g of flour',
			'150 g of soft butter',
			'50 g ground almonds',
			'1 egg',
			'1 pinch of salt',
			'2 onions (chopped), peeled'
		],
		steps: ['1. Knead the butter and sugar.', 'Step 2: Chill overnight.', '  '],
		source: {
			url: 'https://en.wikibooks.org/wiki/Cookbook:Almond_Pasta',
			license: 'CC BY-SA 4.0 — Wikibooks'
		}
	};

	it('normalises a TheMealDB recipe', async () => {
		const fetchImpl = routes({
			'https://www.themealdb.com/api/json/v1/1/lookup.php?i=52982': () =>
				asJson({ meals: [mealDbMeal] })
		});
		const result = await getRecipeDetail('mealdb:52982', { fetchImpl });
		expect(result).toEqual({
			ok: true,
			value: {
				id: 'mealdb:52982',
				source: 'mealdb',
				name: 'Spaghetti alla Carbonara',
				label: 'Italian',
				ingredients: ['spaghetti', 'egg yolks'],
				ingredientLines: ['320g Spaghetti', 'Egg Yolks', '1 pinch spaghetti'],
				notes: 'Ingredients:\n- 320g Spaghetti\n- Egg Yolks\n- 1 pinch spaghetti',
				steps: ['Put a large saucepan of water on to boil.', 'Finely chop the pancetta.', 'Serve.'],
				links: [
					{ url: 'https://www.bbcgoodfood.com/recipes/carbonara', label: 'Original recipe' },
					{ url: 'https://www.themealdb.com/meal/52982', label: 'TheMealDB' }
				],
				proxyImageUrl: `/api/recipes/image?url=${encodeURIComponent(MEALDB_IMG)}`
			}
		});
	});

	it('normalises an Api4Meal recipe with its attribution', async () => {
		const fetchImpl = routes({
			'https://api4meal.online/v1/meals/4697200?lang=en': () => asJson(api4MealMeal)
		});
		const result = await getRecipeDetail('api4meal:4697200', { fetchImpl });
		if (!result.ok) throw new Error('expected a recipe');
		expect(result.value).toMatchObject({
			id: 'api4meal:4697200',
			source: 'api4meal',
			name: 'Almond pasta',
			label: 'Pasta',
			ingredients: ['flour', 'soft butter', 'ground almonds', 'egg', 'salt', 'onions'],
			steps: ['Knead the butter and sugar.', 'Chill overnight.'],
			links: [
				{
					url: 'https://en.wikibooks.org/wiki/Cookbook:Almond_Pasta',
					label: 'Source: CC BY-SA 4.0 — Wikibooks'
				}
			]
		});
		expect(result.value.ingredientLines[0]).toBe('250 g of flour');
		expect(result.value.notes.startsWith('Ingredients:\n- 250 g of flour')).toBe(true);
	});

	it('clamps a huge recipe to the Menu limits', async () => {
		const huge = {
			...api4MealMeal,
			name: 'n'.repeat(400),
			category: 'c'.repeat(100),
			ingredients: Array.from({ length: 80 }, (_, i) => `${i} g of ${'x'.repeat(150)} ${i}`),
			steps: Array.from({ length: 80 }, () => 's'.repeat(900)),
			source: { url: 'ftp://example.com/x', license: 'x' }
		};
		const fetchImpl = routes({ 'https://api4meal.online': () => asJson(huge) });
		const result = await getRecipeDetail('api4meal:1', { fetchImpl });
		if (!result.ok) throw new Error('expected a recipe');
		const detail = result.value;
		expect(detail.name).toHaveLength(MENU_LIMITS.name);
		expect(detail.label).toHaveLength(MENU_LIMITS.label);
		expect(detail.ingredients).toEqual([]);
		expect(detail.ingredientLines.length).toBeLessThanOrEqual(MENU_LIMITS.tags);
		expect(detail.notes.length).toBeLessThanOrEqual(MENU_LIMITS.notes);
		expect(detail.steps).toHaveLength(MENU_LIMITS.steps);
		expect(detail.steps.every((step) => step.length <= MENU_LIMITS.step)).toBe(true);
		expect(detail.links).toEqual([]);
	});

	it('validates the id strictly', async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		for (const id of [
			'',
			'mealdb:',
			'mealdb:abc',
			'other:1',
			'mealdb:1/../x',
			'mealdb:1234567890123',
			'api4meal:1 ',
			'mealdb:abc-def',
			'forkue:',
			'forkue:../x',
			'forkue:a/b',
			'forkue:a.json',
			'forkue:Butter-Chicken',
			'forkue:-leading',
			`forkue:${'a'.repeat(122)}`,
			'textualchef:..',
			'textualchef:a%2F..%2Fb',
			'textualchef:a\\b',
			'textualchef:banh mi',
			'textualchef:banh-mi?x=1',
			'wikipedia:1'
		]) {
			const response = await handleRecipeDetail(params({ id }), { fetchImpl });
			expect(response.status).toBe(400);
		}
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('maps missing recipes to 404 and upstream failures to 502', async () => {
		const missing = routes({ 'https://www.themealdb.com': () => asJson({ meals: null }) });
		expect(
			(await handleRecipeDetail(params({ id: 'mealdb:1' }), { fetchImpl: missing })).status
		).toBe(404);
		const gone = routes({ 'https://api4meal.online': () => asJson({ error: 'not_found' }, 404) });
		expect(
			(await handleRecipeDetail(params({ id: 'api4meal:1' }), { fetchImpl: gone })).status
		).toBe(404);
		const broken = routes({ 'https://api4meal.online': () => new Response('x', { status: 500 }) });
		expect(
			(await handleRecipeDetail(params({ id: 'api4meal:2' }), { fetchImpl: broken })).status
		).toBe(502);
		const down = vi.fn<typeof fetch>(async () => {
			throw new TypeError('offline');
		});
		expect(
			(await handleRecipeDetail(params({ id: 'api4meal:3' }), { fetchImpl: down })).status
		).toBe(502);
		const moved = vi.fn<typeof fetch>(
			async () => new Response(null, { status: 301, headers: { location: 'https://evil.test/' } })
		);
		expect(
			(await handleRecipeDetail(params({ id: 'api4meal:4' }), { fetchImpl: moved })).status
		).toBe(502);
		expect(moved.mock.calls[0][1]?.redirect).toBe('manual');
	});

	it('caches details for fifteen minutes', async () => {
		const fetchImpl = routes({ 'https://api4meal.online': () => asJson(api4MealMeal) });
		let clock = 0;
		await getRecipeDetail('api4meal:4697200', { fetchImpl, now: () => clock });
		clock += 14 * 60_000;
		await getRecipeDetail('api4meal:4697200', { fetchImpl, now: () => clock });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		clock += 60_000;
		await getRecipeDetail('api4meal:4697200', { fetchImpl, now: () => clock });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	it('extracts ingredient tags from measured lines', () => {
		expect(ingredientTag('250 g of flour')).toBe('flour');
		expect(ingredientTag('2 tbsp. olive oil')).toBe('olive oil');
		expect(ingredientTag('½ cup milk')).toBe('milk');
		expect(ingredientTag('1-2 large cloves garlic, minced')).toBe('garlic');
		expect(ingredientTag('Salt (to taste)')).toBe('salt');
		expect(ingredientTag('3')).toBe('');
	});

	it('splits a single long paragraph of instructions at sentences', () => {
		const paragraph = Array.from(
			{ length: 12 },
			(_, i) => `Do step number ${i} carefully now.`
		).join(' ');
		const steps = splitInstructions(paragraph);
		expect(steps.length).toBeGreaterThan(1);
		expect(steps.join(' ')).toBe(paragraph);
	});

	it('stays linear on long text without sentence breaks', () => {
		const start = performance.now();
		splitInstructions('a'.repeat(200_000));
		splitInstructions('.'.repeat(200_000) + 'a');
		expect(performance.now() - start).toBeLessThan(500);
	});
});

const forkueCard = {
	$schema: 'https://forkue.com/open/v1/schema/recipe-card.json',
	id: 'butter-chicken',
	name: 'Butter Chicken',
	url: 'https://forkue.com/recipe/butter-chicken/',
	cuisine: 'Indian',
	course: 'Dinner',
	minutes: { prep: 15, cook: 35, rest: 30, total: 80 },
	servings: 4,
	tags: ['comfort-food'],
	ingredients: [
		'1½ lb chicken thighs, boneless, skinless, cut into 1 1/2-inch pieces',
		'½ cup plain yogurt, whole-milk',
		'4 cloves garlic, minced, divided'
	],
	image: {
		url: FORKUE_IMG,
		thumb: FORKUE_THUMB,
		credit: 'stu_spivack, CC BY-SA 2.0, via Wikimedia Commons (cropped and enhanced)',
		creditUrl: 'https://commons.wikimedia.org/wiki/File:Chicken_makhani.jpg',
		license: 'See credit (Wikimedia Commons licence)'
	},
	license: 'CC-BY-4.0',
	attribution: 'Butter Chicken by Forkue, https://forkue.com/recipe/butter-chicken/',
	measures: [
		{ a: 1.5, u: 'lb', n: 'chicken thighs', p: 'boneless, skinless' },
		{ a: 0.5, u: 'cup', n: 'plain yogurt', p: 'whole-milk' },
		{ a: 4, u: 'cloves', n: 'garlic', p: 'minced, divided' }
	],
	source: 'Forkue'
};

const forkueMarkdown = `# Butter Chicken

Source: https://forkue.com/recipe/butter-chicken/ (please link to this page when you use the recipe)
Cuisine: Indian · Course: Dinner · Serves: 4

## Before you start
- Chicken, thermometer: 165°F (74°C)

## Ingredients
- 1½ lb chicken thighs, boneless, skinless, cut into 1 1/2-inch pieces
- ½ cup plain yogurt, whole-milk

## Method
1. Combine the yogurt and **half** the garlic. Coat the chicken.
2. Sear in two batches for 4 minutes per batch.
3. Simmer for 10 minutes until the chicken reaches 165°F (74°C).

## Tips
- Use plain tomato puree.
`;

const chefMarkdown = `# Banh Mi

Crusty baguette with pork, pickles and herbs.

- Cuisine: Vietnamese
- Course: Lunch
- Method: Stovetop
- Serves: 4 (520 cal/serving)

## Ingredients

- 1 lb pork shoulder, thinly sliced
- 2 tbsp fish sauce

### For the pickles

- 1 carrot, julienned
- 1/2 cup rice vinegar

## Method

1. Marinate the pork in the fish sauce for 30 minutes.
2. Toss the carrot with the [rice vinegar](https://example.com/vinegar) and set aside.
3. Sear the pork, then build the sandwiches.

## Questions

**Can I make Banh Mi ahead?**
- Not a step.

---

Source: https://textualchef.com/recipes/banh-mi/
`;

/** A Wikipedia pageimages answer (formatversion=2) with the given pages. */
const wikiPages = (pages: unknown[]) => asJson({ batchcomplete: true, query: { pages } });

const isFetchTo = (prefix: string) => (call: Parameters<typeof fetch>) =>
	String(call[0]).startsWith(prefix);

describe('Forkue', () => {
	it('maps search results, skipping bad slugs and keeping the first of a duplicate name', async () => {
		const fetchImpl = routes({
			...QUIET_ROUTES,
			'https://forkue.com/api/v1/recipes?': () => asJson(forkueSearch)
		});
		const result = await searchRecipes('butter chicken', { fetchImpl });
		// TextualChef's Butter Chicken has the same name, so only Forkue's is listed.
		expect(result.items).toEqual([
			{
				id: 'forkue:butter-chicken',
				source: 'forkue',
				name: 'Butter Chicken',
				category: 'Dinner',
				cuisine: 'Indian',
				proxyImageUrl: null
			}
		]);
	});

	it('builds the detail from the recipe card and the method from its markdown page', async () => {
		const fetchImpl = routes({
			'https://forkue.com/open/v1/recipes/butter-chicken.json': () => asJson(forkueCard),
			'https://forkue.com/recipe/butter-chicken/index.md': () =>
				new Response(forkueMarkdown, { headers: { 'content-type': 'text/markdown' } })
		});
		const result = await getRecipeDetail('forkue:butter-chicken', { fetchImpl });
		expect(result).toEqual({
			ok: true,
			value: {
				id: 'forkue:butter-chicken',
				source: 'forkue',
				name: 'Butter Chicken',
				label: 'Indian',
				ingredients: ['chicken thighs', 'plain yogurt', 'garlic'],
				ingredientLines: forkueCard.ingredients,
				notes: `Ingredients:\n- ${forkueCard.ingredients.join('\n- ')}`,
				steps: [
					'Combine the yogurt and half the garlic. Coat the chicken.',
					'Sear in two batches for 4 minutes per batch.',
					'Simmer for 10 minutes until the chicken reaches 165°F (74°C).'
				],
				links: [
					{ url: 'https://forkue.com/recipe/butter-chicken/', label: 'Forkue (CC BY 4.0)' },
					{
						url: 'https://commons.wikimedia.org/wiki/File:Chicken_makhani.jpg',
						label: `Photo: ${forkueCard.image.credit}`.slice(0, MENU_LIMITS.linkLabel).trim()
					}
				],
				proxyImageUrl: proxied(FORKUE_IMG)
			}
		});
		// It has a photo, so Wikipedia is never asked.
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		for (const [, init] of fetchImpl.mock.calls) {
			expect(init?.redirect).toBe('manual');
			expect(new Headers(init?.headers).get('user-agent')).toBe(USER_AGENT);
		}
	});

	it('falls back to the thumb, and keeps the recipe when the markdown page fails', async () => {
		const card = { ...forkueCard, image: { url: 'https://evil.test/x.webp', thumb: FORKUE_THUMB } };
		const fetchImpl = routes({
			'https://forkue.com/open/v1/': () => asJson(card),
			'https://forkue.com/recipe/': () => new Response('down', { status: 503 })
		});
		const result = await getRecipeDetail('forkue:butter-chicken', { fetchImpl });
		if (!result.ok) throw new Error('expected a recipe');
		expect(result.value.proxyImageUrl).toBe(proxied(FORKUE_THUMB));
		expect(result.value.steps).toEqual([]);
		expect(result.value.links).toEqual([
			{ url: 'https://forkue.com/recipe/butter-chicken/', label: 'Forkue (CC BY 4.0)' }
		]);
	});

	it('maps a missing card to 404 and a redirect to 502', async () => {
		const missing = routes({
			'https://forkue.com/open/v1/': () => new Response('<!doctype html>', { status: 404 }),
			'https://forkue.com/recipe/': () => new Response('<!doctype html>', { status: 404 })
		});
		expect((await getRecipeDetail('forkue:nope', { fetchImpl: missing })).ok).toBe(false);
		expect(
			(await handleRecipeDetail(params({ id: 'forkue:nope-2' }), { fetchImpl: missing })).status
		).toBe(404);
		const moved = vi.fn<typeof fetch>(
			async () => new Response(null, { status: 301, headers: { location: 'https://evil.test/' } })
		);
		expect(
			(await handleRecipeDetail(params({ id: 'forkue:moved' }), { fetchImpl: moved })).status
		).toBe(502);
	});
});

describe('TextualChef', () => {
	const indexCalls = (fetchImpl: ReturnType<typeof routes>) =>
		fetchImpl.mock.calls.filter(isFetchTo('https://textualchef.com/recipes.json')).length;

	it('searches a trimmed index by name, cuisine and main ingredient, ignoring accents', async () => {
		const fetchImpl = routes(QUIET_ROUTES);
		const banhMi = await searchRecipes('bánh mì', { fetchImpl });
		expect(banhMi.items).toEqual([
			{
				id: 'textualchef:banh-mi',
				source: 'textualchef',
				name: 'Banh Mi',
				category: 'Lunch',
				cuisine: 'Vietnamese',
				proxyImageUrl: null
			},
			{
				id: 'textualchef:banh-mi-thit-nuong',
				source: 'textualchef',
				name: 'Banh Mi Thit Nuong',
				category: 'Dinner',
				cuisine: 'Vietnamese',
				proxyImageUrl: null
			}
		]);
		const korean = await searchRecipes('korean', { fetchImpl });
		expect(korean.items.map((item) => item.id)).toEqual(['textualchef:bulgogi']);
		const beef = await searchRecipes('Beef', { fetchImpl });
		expect(beef.items.map((item) => item.id)).toEqual(['textualchef:bulgogi']);
		// The bad slug never makes it into the index.
		expect((await searchRecipes('ignored', { fetchImpl })).items).toEqual([]);
		expect(indexCalls(fetchImpl)).toBe(1);
	});

	it('downloads the index once for concurrent searches', async () => {
		let release: (response: Response) => void = () => {};
		const fetchImpl = routes({
			...QUIET_ROUTES,
			'https://textualchef.com/recipes.json': () =>
				new Promise<Response>((resolve) => (release = resolve))
		});
		const first = searchRecipes('banh mi', { fetchImpl });
		const second = searchRecipes('bulgogi', { fetchImpl });
		await vi.waitFor(() => expect(indexCalls(fetchImpl)).toBe(1));
		release(asJson(chefIndex));
		const [a, b] = await Promise.all([first, second]);
		expect(a.items.map((item) => item.id)).toContain('textualchef:banh-mi');
		expect(b.items.map((item) => item.id)).toEqual(['textualchef:bulgogi']);
		expect(indexCalls(fetchImpl)).toBe(1);
	});

	it('keeps the index for six hours, and forgets it on reset', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		let clock = 0;
		await searchRecipes('banh mi', { fetchImpl, now: () => clock });
		clock = RECIPE_LIMITS.indexTtlMs - 1;
		await searchRecipes('bulgogi', { fetchImpl, now: () => clock });
		expect(indexCalls(fetchImpl)).toBe(1);
		clock = RECIPE_LIMITS.indexTtlMs;
		await searchRecipes('korean', { fetchImpl, now: () => clock });
		expect(indexCalls(fetchImpl)).toBe(2);
		resetRecipeState();
		await searchRecipes('korean', { fetchImpl, now: () => clock });
		expect(indexCalls(fetchImpl)).toBe(3);
	});

	it('waits a minute before asking again after a failed download', async () => {
		let down = true;
		const fetchImpl = routes({
			...QUIET_ROUTES,
			'https://textualchef.com/recipes.json': () =>
				down ? new Response('busy', { status: 503 }) : asJson(chefIndex)
		});
		let clock = 0;
		const first = await searchRecipes('bulgogi', { fetchImpl, now: () => clock });
		expect(first.items).toEqual([]);
		await searchRecipes('korean', { fetchImpl, now: () => clock });
		expect(indexCalls(fetchImpl)).toBe(1);
		down = false;
		clock = RECIPE_LIMITS.indexRetryMs;
		const later = await searchRecipes('beef', { fetchImpl, now: () => clock });
		expect(later.items.map((item) => item.id)).toEqual(['textualchef:bulgogi']);
		expect(indexCalls(fetchImpl)).toBe(2);
	});

	it('answers with the other sources when the index is slow', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const fetchImpl = routes({
				...SEARCH_ROUTES,
				'https://textualchef.com/recipes.json': () => new Promise<Response>(() => {})
			});
			const pending = searchRecipes('carbonara', { fetchImpl });
			await vi.advanceTimersByTimeAsync(RECIPE_LIMITS.searchTimeoutMs);
			const result = await pending;
			expect(result.items.map((item) => item.id)).toEqual([
				'api4meal:77',
				'mealdb:52982',
				'api4meal:78'
			]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('parses the markdown recipe and borrows a Wikipedia photo', async () => {
		const fetchImpl = routes({
			'https://textualchef.com/recipes/banh-mi/recipe.md': () =>
				new Response(chefMarkdown, { headers: { 'content-type': 'text/markdown; charset=utf-8' } }),
			'https://en.wikipedia.org/w/api.php?': () =>
				wikiPages([{ pageid: 857888, title: 'Bánh mì', index: 1, thumbnail: { source: WIKI_IMG } }])
		});
		const result = await getRecipeDetail('textualchef:banh-mi', { fetchImpl });
		const lines = [
			'1 lb pork shoulder, thinly sliced',
			'2 tbsp fish sauce',
			'1 carrot, julienned',
			'1/2 cup rice vinegar'
		];
		expect(result).toEqual({
			ok: true,
			value: {
				id: 'textualchef:banh-mi',
				source: 'textualchef',
				name: 'Banh Mi',
				label: 'Vietnamese',
				ingredients: ['pork shoulder', 'fish sauce', 'carrot', 'rice vinegar'],
				ingredientLines: lines,
				notes: `Ingredients:\n- ${lines.join('\n- ')}`,
				steps: [
					'Marinate the pork in the fish sauce for 30 minutes.',
					'Toss the carrot with the rice vinegar and set aside.',
					'Sear the pork, then build the sandwiches.'
				],
				links: [
					{ url: 'https://textualchef.com/recipes/banh-mi/', label: 'TextualChef' },
					{ url: 'https://en.wikipedia.org/?curid=857888', label: 'Photo: Wikipedia' }
				],
				proxyImageUrl: proxied(WIKI_IMG)
			}
		});
		const wiki = fetchImpl.mock.calls.find(isFetchTo('https://en.wikipedia.org/'));
		expect(String(wiki?.[0])).toContain('gsrsearch=Banh%20Mi');
		expect(String(wiki?.[0])).toContain('prop=pageimages');
		expect(wiki?.[1]?.redirect).toBe('manual');
		expect(new Headers(wiki?.[1]?.headers).get('user-agent')).toBe(USER_AGENT);
	});

	it('maps a missing or non-recipe page to 404', async () => {
		const missing = routes({
			'https://textualchef.com/': () => new Response('not found', { status: 404 })
		});
		expect(
			(await handleRecipeDetail(params({ id: 'textualchef:nope' }), { fetchImpl: missing })).status
		).toBe(404);
		const html = routes({
			'https://textualchef.com/': () =>
				new Response('<!doctype html><p>hello</p>', { headers: { 'content-type': 'text/html' } })
		});
		expect(
			(await handleRecipeDetail(params({ id: 'textualchef:html' }), { fetchImpl: html })).status
		).toBe(404);
		const moved = routes({
			'https://textualchef.com/': () =>
				new Response(null, { status: 302, headers: { location: 'https://evil.test/' } })
		});
		expect(
			(await handleRecipeDetail(params({ id: 'textualchef:moved' }), { fetchImpl: moved })).status
		).toBe(502);
	});
});

describe('Wikipedia photo fallback', () => {
	it('takes the best-ranked article that shares a word with the dish', async () => {
		const fetchImpl = routes({
			'https://en.wikipedia.org/': () =>
				wikiPages([
					{ pageid: 1, title: 'Taco', index: 3, thumbnail: { source: WIKI_THUMB } },
					{ pageid: 2, title: 'Birria', index: 2, thumbnail: { source: WIKI_THUMB } },
					{ pageid: 3, title: 'Quesabirria', index: 1, thumbnail: { source: WIKI_IMG } },
					{
						pageid: 4,
						title: 'Birria tacos',
						index: 0,
						thumbnail: { source: 'https://evil.test/a.jpg' }
					},
					{ pageid: 5, title: 'Birria stew', index: 0 }
				])
		});
		expect(await wikipediaPhoto('Birria Tacos', fetchImpl)).toEqual({
			proxyImageUrl: proxied(WIKI_THUMB),
			page: 'https://en.wikipedia.org/?curid=2'
		});
	});

	it.each([
		['throws', () => Promise.reject(new TypeError('offline'))],
		['times out', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
		['fails', () => Promise.resolve(new Response('x', { status: 500 }))],
		[
			'redirects',
			() =>
				Promise.resolve(
					new Response(null, { status: 302, headers: { location: 'https://evil.test/' } })
				)
		],
		['sends junk', () => Promise.resolve(new Response('not json'))],
		['has no image', () => Promise.resolve(wikiPages([{ pageid: 9, title: 'Banh Mi', index: 1 }]))]
	])('keeps the recipe without a photo when Wikipedia %s', async (_, answer) => {
		const fetchImpl = routes({
			'https://textualchef.com/recipes/banh-mi/recipe.md': () => new Response(chefMarkdown),
			'https://en.wikipedia.org/': answer
		});
		const result = await getRecipeDetail('textualchef:banh-mi', { fetchImpl });
		if (!result.ok) throw new Error('expected a recipe');
		expect(result.value.proxyImageUrl).toBeNull();
		expect(result.value.links).toEqual([
			{ url: 'https://textualchef.com/recipes/banh-mi/', label: 'TextualChef' }
		]);
		expect(result.value.steps).toHaveLength(3);
	});
});

describe('image proxy', () => {
	const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
	const image = (type: string, bytes = JPEG, headers: Record<string, string> = {}) =>
		new Response(bytes, { status: 200, headers: { 'content-type': type, ...headers } });
	const get = (url: string, fetchImpl: typeof fetch) =>
		handleRecipeImage(params({ url }), { fetchImpl });

	it('serves allowlisted images as the type their bytes say', async () => {
		for (const type of ['image/jpeg', 'image/png', 'image/webp; charset=binary']) {
			const fetchImpl = vi.fn<typeof fetch>(async () => image(type));
			const response = await get(MEALDB_IMG, fetchImpl);
			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe('image/jpeg');
			expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
			expect(response.headers.get('x-content-type-options')).toBe('nosniff');
			expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
		}
	});

	it('never fetches a disallowed URL', async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		for (const url of [
			'',
			'https://evil.test/a.jpg',
			'http://www.themealdb.com/a.jpg',
			'https://www.themealdb.com:81/a.jpg'
		]) {
			expect((await get(url, fetchImpl)).status).toBe(400);
		}
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('fetches every allowlisted host with a descriptive User-Agent', async () => {
		for (const url of [MEALDB_IMG, API4MEAL_IMG, FORKUE_IMG, WIKI_IMG, WIKI_THUMB]) {
			const fetchImpl = vi.fn<typeof fetch>(async () => image('image/webp'));
			expect((await get(url, fetchImpl)).status).toBe(200);
			const [target, init] = fetchImpl.mock.calls[0];
			expect(target).toBe(new URL(url).href);
			expect(new Headers(init?.headers).get('user-agent')).toBe(USER_AGENT);
			expect(init?.redirect).toBe('manual');
		}
	});

	it('cancels the body it refuses', async () => {
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({ cancel });
		const fetchImpl = vi.fn<typeof fetch>(
			async () => new Response(body, { headers: { 'content-type': 'text/html' } })
		);
		expect((await get(WIKI_THUMB, fetchImpl)).status).toBe(415);
		expect(cancel).toHaveBeenCalled();
	});

	it('refuses redirects', async () => {
		const fetchImpl = vi.fn<typeof fetch>(
			async () =>
				new Response(null, {
					status: 302,
					headers: { location: 'http://169.254.169.254/', 'content-type': 'image/jpeg' }
				})
		);
		expect((await get(API4MEAL_IMG, fetchImpl)).status).toBe(502);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(fetchImpl.mock.calls[0][1]?.redirect).toBe('manual');
	});

	it('rejects failed responses and other content types', async () => {
		expect(
			(
				await get(
					MEALDB_IMG,
					vi.fn<typeof fetch>(async () => new Response('x', { status: 404 }))
				)
			).status
		).toBe(502);
		for (const type of ['image/svg+xml', 'text/html', 'image/gif', '']) {
			const response = await get(
				MEALDB_IMG,
				vi.fn<typeof fetch>(async () => image(type))
			);
			expect(response.status).toBe(415);
		}
		const svg = new TextEncoder().encode('<svg onload="alert(1)"/>');
		const disguised = vi.fn<typeof fetch>(async () => image('image/png', svg));
		expect((await get(MEALDB_IMG, disguised)).status).toBe(415);
	});

	it('rejects images over 5 MiB by header or while reading', async () => {
		const declared = vi.fn<typeof fetch>(async () =>
			image('image/jpeg', new Uint8Array(3), { 'content-length': String(6 * 1024 * 1024) })
		);
		expect((await get(MEALDB_IMG, declared)).status).toBe(413);

		const chunk = new Uint8Array(1024 * 1024);
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(chunk);
			}
		});
		const endless = vi.fn<typeof fetch>(
			async () => new Response(stream, { headers: { 'content-type': 'image/png' } })
		);
		expect((await get(MEALDB_IMG, endless)).status).toBe(413);

		const largest = new Uint8Array(RECIPE_LIMITS.imageBytes);
		largest.set(JPEG);
		const fits = vi.fn<typeof fetch>(async () => image('image/jpeg', largest));
		expect((await get(MEALDB_IMG, fits)).status).toBe(200);
	});
});

describe('routes', () => {
	it('require a signed-in member', async () => {
		expect((await searchRoute.GET(createEvent('/api/recipes/search?q=pho'))).status).toBe(401);
		expect((await detailRoute.GET(createEvent('/api/recipes/detail?id=mealdb:1'))).status).toBe(
			401
		);
		expect((await imageRoute.GET(createEvent(`/api/recipes/image?url=${MEALDB_IMG}`))).status).toBe(
			401
		);
	});

	it('answer signed-in members', async () => {
		const search = await searchRoute.GET(createEvent('/api/recipes/search?q=p', { user: USER }));
		expect(search.status).toBe(200);
		const detail = await detailRoute.GET(
			createEvent('/api/recipes/detail?id=nope', { user: USER })
		);
		expect(detail.status).toBe(400);
		const proxied = await imageRoute.GET(
			createEvent('/api/recipes/image?url=https://evil.test/', { user: USER })
		);
		expect(proxied.status).toBe(400);
	});
});
