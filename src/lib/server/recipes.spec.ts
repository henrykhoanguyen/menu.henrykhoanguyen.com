// Recipe lookup: search merging across TheMealDB and Api4Meal, detail
// normalisation to the Menu limits, and the SSRF-safe image proxy.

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
	ingredientNotes,
	ingredientTag,
	isAllowedRecipeImageUrl,
	mergeSummaries,
	popularSuggestions,
	proxyImageUrl,
	resetRecipeState,
	searchRecipes,
	splitInstructions,
	type RecipeSearch,
	type RecipeSummary
} from './recipes';
import { createEvent } from './testing';

const MEALDB_IMG = 'https://www.themealdb.com/images/media/meals/carbonara.jpg';
const API4MEAL_IMG = 'https://api4meal.online/img/b8db526c6cac4b.jpg';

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

const SEARCH_ROUTES = {
	'https://www.themealdb.com/api/json/v1/1/search.php': () => asJson(mealDbSearch),
	'https://api4meal.online/v1/meals?': () => asJson(api4MealSearch)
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
	it('allows https on the default port of the two hosts', () => {
		expect(isAllowedRecipeImageUrl(MEALDB_IMG)?.href).toBe(MEALDB_IMG);
		expect(isAllowedRecipeImageUrl(API4MEAL_IMG)?.hostname).toBe('api4meal.online');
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

	it('ranks popular suggestions by prefix first', () => {
		expect(popularSuggestions('ra')).toEqual(['Ramen', 'Spaghetti Carbonara']);
	});

	it('rejects long queries', async () => {
		const response = await handleRecipeSearch(params({ q: 'a'.repeat(81) }), 'u');
		expect(response.status).toBe(400);
	});

	it('merges both sources, deduping by name and preferring photos', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		const result = await searchRecipes('carbonara', { fetchImpl });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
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

	it('encodes the query in both upstream URLs', async () => {
		const fetchImpl = routes(SEARCH_ROUTES);
		await searchRecipes('mac & cheese', { fetchImpl });
		const urls = fetchImpl.mock.calls.map(([url]) => String(url));
		expect(urls).toContain(
			'https://www.themealdb.com/api/json/v1/1/search.php?s=mac%20%26%20cheese'
		);
		expect(urls).toContain(
			'https://api4meal.online/v1/meals?q=mac%20%26%20cheese&lang=en&limit=20'
		);
		for (const [, init] of fetchImpl.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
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
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		clock += 5 * 60_000;
		await searchRecipes('carbonara', { fetchImpl, now: () => clock });
		expect(fetchImpl).toHaveBeenCalledTimes(4);
	});

	it('does not cache a search where both sources failed', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => {
			throw new TypeError('offline');
		});
		await searchRecipes('carbonara', { fetchImpl });
		await searchRecipes('carbonara', { fetchImpl });
		expect(fetchImpl).toHaveBeenCalledTimes(4);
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
			'api4meal:1 '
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

	it('keeps the notes block within the limit at whole lines', () => {
		const notes = ingredientNotes(Array.from({ length: 30 }, () => 'x'.repeat(400)));
		expect(notes.length).toBeLessThanOrEqual(MENU_LIMITS.notes);
		expect(notes.endsWith('x')).toBe(true);
		expect(ingredientNotes([])).toBe('');
	});
});

describe('image proxy', () => {
	const image = (
		type: string,
		bytes = new Uint8Array([1, 2, 3]),
		headers: Record<string, string> = {}
	) => new Response(bytes, { status: 200, headers: { 'content-type': type, ...headers } });
	const get = (url: string, fetchImpl: typeof fetch) =>
		handleRecipeImage(params({ url }), { fetchImpl });

	it('serves allowlisted JPEG, PNG and WebP images', async () => {
		for (const type of ['image/jpeg', 'image/png', 'image/webp; charset=binary']) {
			const fetchImpl = vi.fn<typeof fetch>(async () => image(type));
			const response = await get(MEALDB_IMG, fetchImpl);
			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe(type.split(';')[0]);
			expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
			expect(response.headers.get('x-content-type-options')).toBe('nosniff');
			expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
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

		const fits = vi.fn<typeof fetch>(async () =>
			image('image/png', new Uint8Array(RECIPE_LIMITS.imageBytes))
		);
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
