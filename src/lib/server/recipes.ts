// Recipe lookup for the add-dish form, from two free, keyless JSON APIs:
// TheMealDB and Api4Meal (recipes from Wikibooks and other wikis). Results are
// normalised to the Menu limits, and their photos are only ever served through
// an allowlisted, same-origin image proxy, so the client never loads (and the
// server never fetches) an arbitrary URL.

import { json } from '@sveltejs/kit';
import { MENU_LIMITS, cleanTag } from '$lib/menu';
import { fail, ok, type Result } from './auth';
import { cleanHttpUrl } from './dishes';
import { apiError } from './http';
import { cleanSteps } from './infer';
import { createRateLimiter, createTtlCache, tooManyRequests } from './throttle';

export type RecipeSource = 'mealdb' | 'api4meal';

export type RecipeSummary = {
	id: string;
	source: RecipeSource;
	name: string;
	category: string;
	cuisine: string;
	proxyImageUrl: string | null;
};

export type RecipeSearch = { query: string; items: RecipeSummary[]; suggestions: string[] };

export type RecipeDetail = {
	id: string;
	source: RecipeSource;
	name: string;
	label: string;
	ingredients: string[];
	ingredientLines: string[];
	notes: string;
	steps: string[];
	links: Array<{ url: string; label: string }>;
	proxyImageUrl: string | null;
};

export type RecipeDeps = { fetchImpl?: typeof fetch; now?: () => number };

export const RECIPE_LIMITS = {
	query: 80,
	minQuery: 2,
	items: 16,
	suggestions: 8,
	searchTimeoutMs: 6000,
	detailTimeoutMs: 8000,
	imageTimeoutMs: 8000,
	imageBytes: 5 * 1024 * 1024,
	searchRequests: 60,
	searchWindowMs: 60_000
} as const;

export const POPULAR_DISHES = [
	'Pho',
	'Spaghetti Carbonara',
	'Chicken Adobo',
	'Ramen',
	'Tacos',
	'Fried Rice',
	'Pad Thai',
	'Butter Chicken',
	'Bibimbap',
	'Banh Mi',
	'Caesar Salad',
	'Lasagna',
	'Miso Soup',
	'Beef Stew',
	'Pancakes',
	'Iced Matcha Latte'
] as const;

const MEALDB = 'https://www.themealdb.com/api/json/v1/1';
const API4MEAL = 'https://api4meal.online/v1';
const IMAGE_HOSTS = new Set(['www.themealdb.com', 'api4meal.online']);
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const RECIPE_ID = /^(mealdb|api4meal):([0-9]{1,12})$/;
// Redirects are never followed: a 3xx comes back as is and fails the `ok`
// check. (Workers rejects `redirect: 'error'` without a compatibility flag.)
const NO_REDIRECT = 'manual';

const searchLimiter = createRateLimiter({
	limit: RECIPE_LIMITS.searchRequests,
	windowMs: RECIPE_LIMITS.searchWindowMs
});
const searchCache = createTtlCache<RecipeSearch>({ ttlMs: 5 * 60_000, maxEntries: 100 });
const detailCache = createTtlCache<RecipeDetail>({ ttlMs: 15 * 60_000, maxEntries: 100 });

/** Clears the rate limit and caches; for tests. */
export function resetRecipeState(): void {
	searchLimiter.reset();
	searchCache.clear();
	detailCache.clear();
}

// --- Small helpers ----------------------------------------------------------

const collapse = (value: string) => value.trim().replace(/\s+/g, ' ');

function text(value: unknown, max: number): string {
	return typeof value === 'string' ? collapse(value).slice(0, max).trim() : '';
}

/** A dish name reduced to lowercase letters and digits, for de-duplication. */
export const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The image URL when it is https on the default port of an allowlisted host, else null. */
export function isAllowedRecipeImageUrl(raw: string): URL | null {
	if (typeof raw !== 'string' || !raw || raw.length > MENU_LIMITS.url) return null;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:') return null;
	if (url.username || url.password || url.port) return null;
	if (!IMAGE_HOSTS.has(url.hostname)) return null;
	return url;
}

export function proxyImageUrl(raw: unknown): string | null {
	const url = typeof raw === 'string' ? isAllowedRecipeImageUrl(raw.trim()) : null;
	return url ? `/api/recipes/image?url=${encodeURIComponent(url.href)}` : null;
}

async function fetchJson(
	fetchImpl: typeof fetch,
	url: string,
	timeoutMs: number
): Promise<{ status: number; data: unknown }> {
	const response = await fetchImpl(url, {
		headers: { accept: 'application/json' },
		redirect: NO_REDIRECT,
		signal: AbortSignal.timeout(timeoutMs)
	});
	if (!response.ok) return { status: response.status, data: null };
	return { status: response.status, data: await response.json() };
}

// --- Search -----------------------------------------------------------------

/** Popular dishes containing `query` (all of them, up to 8, when it is empty). */
export function popularSuggestions(query: string): string[] {
	const q = query.trim().toLowerCase();
	return POPULAR_DISHES.filter((dish) => dish.toLowerCase().includes(q))
		.sort((a, b) => matchRank(a, q) - matchRank(b, q))
		.slice(0, RECIPE_LIMITS.suggestions);
}

/** 0 exact, 1 prefix, 2 word prefix, 3 substring, 4 anything else. */
function matchRank(name: string, query: string): number {
	const n = name.toLowerCase();
	if (!query) return 4;
	if (n === query) return 0;
	if (n.startsWith(query)) return 1;
	if (n.split(/[^a-z0-9]+/).some((word) => word.startsWith(query))) return 2;
	if (n.includes(query)) return 3;
	return 4;
}

function mealDbSummaries(data: unknown): RecipeSummary[] {
	const meals = (data as { meals?: unknown } | null)?.meals;
	if (!Array.isArray(meals)) return [];
	const out: RecipeSummary[] = [];
	for (const meal of meals as Array<Record<string, unknown>>) {
		const id = String(meal?.idMeal ?? '');
		const name = text(meal?.strMeal, MENU_LIMITS.name);
		if (!/^[0-9]{1,12}$/.test(id) || !name) continue;
		out.push({
			id: `mealdb:${id}`,
			source: 'mealdb',
			name,
			category: text(meal.strCategory, MENU_LIMITS.label),
			cuisine: text(meal.strArea, MENU_LIMITS.label),
			proxyImageUrl: proxyImageUrl(meal.strMealThumb)
		});
	}
	return out;
}

function api4MealSummaries(data: unknown): RecipeSummary[] {
	const meals = (data as { meals?: unknown } | null)?.meals;
	if (!Array.isArray(meals)) return [];
	const out: RecipeSummary[] = [];
	for (const meal of meals as Array<Record<string, unknown>>) {
		const id = String(meal?.id ?? '');
		const name = text(meal?.name, MENU_LIMITS.name);
		if (!/^[0-9]{1,12}$/.test(id) || !name) continue;
		out.push({
			id: `api4meal:${id}`,
			source: 'api4meal',
			name,
			category: text(meal.category, MENU_LIMITS.label),
			cuisine: text(meal.country, MENU_LIMITS.label),
			proxyImageUrl: proxyImageUrl(meal.image)
		});
	}
	return out;
}

/**
 * Both sources' results as one list: interleaved, de-duplicated by name
 * (keeping the copy with a photo), closest matches first, at most 16.
 */
export function mergeSummaries(
	query: string,
	lists: ReadonlyArray<readonly RecipeSummary[]>
): RecipeSummary[] {
	const q = query.trim().toLowerCase();
	const interleaved: RecipeSummary[] = [];
	const longest = Math.max(0, ...lists.map((list) => list.length));
	for (let i = 0; i < longest; i++) {
		for (const list of lists) if (list[i]) interleaved.push(list[i]);
	}

	const byName = new Map<string, { item: RecipeSummary; order: number }>();
	interleaved.forEach((item, order) => {
		const key = normalizeName(item.name);
		if (!key) return;
		const seen = byName.get(key);
		if (!seen) byName.set(key, { item, order });
		else if (!seen.item.proxyImageUrl && item.proxyImageUrl)
			byName.set(key, { item, order: seen.order });
	});

	return [...byName.values()]
		.sort(
			(a, b) =>
				matchRank(a.item.name, q) - matchRank(b.item.name, q) ||
				Number(!a.item.proxyImageUrl) - Number(!b.item.proxyImageUrl) ||
				a.order - b.order
		)
		.slice(0, RECIPE_LIMITS.items)
		.map(({ item }) => item);
}

function buildSuggestions(query: string, items: readonly RecipeSummary[]): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const q = query.trim().toLowerCase();
	const add = (name: string) => {
		const key = normalizeName(name);
		if (!key || seen.has(key) || out.length >= RECIPE_LIMITS.suggestions) return;
		seen.add(key);
		out.push(name);
	};
	for (const item of items) if (matchRank(item.name, q) <= 3) add(item.name);
	for (const dish of popularSuggestions(query)) add(dish);
	return out;
}

/** Searches both sources at once; either may fail or time out without failing the search. */
export async function searchRecipes(query: string, deps: RecipeDeps = {}): Promise<RecipeSearch> {
	const fetchImpl = deps.fetchImpl ?? fetch;
	const now = (deps.now ?? Date.now)();
	const key = query.toLowerCase();
	const cached = searchCache.get(key, now);
	if (cached) return { ...cached, query };

	const encoded = encodeURIComponent(query);
	const [mealDb, api4Meal] = await Promise.allSettled([
		fetchJson(fetchImpl, `${MEALDB}/search.php?s=${encoded}`, RECIPE_LIMITS.searchTimeoutMs),
		fetchJson(
			fetchImpl,
			`${API4MEAL}/meals?q=${encoded}&lang=en&limit=20`,
			RECIPE_LIMITS.searchTimeoutMs
		)
	]);
	const lists = [
		mealDb.status === 'fulfilled' ? mealDbSummaries(mealDb.value.data) : [],
		api4Meal.status === 'fulfilled' ? api4MealSummaries(api4Meal.value.data) : []
	];
	const items = mergeSummaries(query, lists);
	const result: RecipeSearch = { query, items, suggestions: buildSuggestions(query, items) };
	// A search where both sources failed isn't cached, so the next try asks again.
	if (mealDb.status === 'fulfilled' || api4Meal.status === 'fulfilled') {
		searchCache.set(key, result, now);
	}
	return result;
}

/** GET /api/recipes/search?q= for a signed-in member. */
export async function handleRecipeSearch(
	params: URLSearchParams,
	userId: string,
	deps: RecipeDeps = {}
): Promise<Response> {
	const query = collapse(params.get('q') ?? '');
	if (query.length > RECIPE_LIMITS.query) {
		return apiError(400, `Keep the search to ${RECIPE_LIMITS.query} characters or fewer.`);
	}
	if (query.length < RECIPE_LIMITS.minQuery) {
		return json({ query, items: [], suggestions: popularSuggestions(query) });
	}
	const rate = searchLimiter.check(userId, (deps.now ?? Date.now)());
	if (!rate.allowed) {
		return tooManyRequests(rate.retryAfterSeconds, 'That’s a lot of searches. Try again shortly.');
	}
	return json(await searchRecipes(query, deps));
}

// --- Detail -----------------------------------------------------------------

const UNITS = [
	'kg',
	'g',
	'gr',
	'grams?',
	'mg',
	'l',
	'ml',
	'cl',
	'dl',
	'litres?',
	'liters?',
	'oz',
	'ounces?',
	'lbs?',
	'pounds?',
	'cups?',
	'tbsps?',
	'tsps?',
	'tablespoons?',
	'teaspoons?',
	'tbs',
	'el',
	'tl',
	'pinch(?:es)?',
	'dash(?:es)?',
	'cloves?',
	'slices?',
	'pieces?',
	'pcs?',
	'cans?',
	'tins?',
	'packets?',
	'packs?',
	'bunch(?:es)?',
	'handfuls?',
	'sprigs?',
	'sticks?',
	'stalks?',
	'heads?',
	'drops?',
	'large',
	'medium',
	'small'
].join('|');
const QUANTITY = /^(?:about\s+|approx\.?\s+|ca\.?\s+)?[\d½¼¾⅓⅔⅛.,/\s-]+(?:x\s+)?/i;
const UNIT = new RegExp(`^(?:${UNITS})\\.?(?=\\s|$)\\s*`, 'i');

/**
 * The ingredient name from a measured line: "250 g of flour" is "flour",
 * "2 onions (chopped), peeled" is "onions". Empty when nothing is left.
 */
export function ingredientTag(line: string): string {
	let name = collapse(line.replace(/\([^)]*\)/g, ' '));
	name = name.split(/[,;]/)[0] ?? '';
	name = name.replace(QUANTITY, '');
	for (let i = 0; i < 2; i++) name = name.replace(UNIT, '');
	name = name.replace(/^of\s+/i, '');
	const tag = cleanTag(name).replace(/[.:]+$/, '');
	return tag.length <= MENU_LIMITS.tag ? tag : '';
}

function uniqueTags(names: readonly string[]): string[] {
	const tags: string[] = [];
	for (const name of names) {
		const tag = cleanTag(name);
		if (tag && tag.length <= MENU_LIMITS.tag && !tags.includes(tag)) tags.push(tag);
		if (tags.length === MENU_LIMITS.tags) break;
	}
	return tags;
}

function limitedLines(lines: readonly string[]): string[] {
	return lines
		.map((line) => collapse(line).slice(0, MENU_LIMITS.step).trim())
		.filter(Boolean)
		.slice(0, MENU_LIMITS.tags);
}

/** The "Ingredients:" notes block, cut at a whole line to fit the notes limit. */
export function ingredientNotes(lines: readonly string[]): string {
	if (!lines.length) return '';
	let notes = 'Ingredients:';
	for (const line of lines) {
		const next = `${notes}\n- ${line}`;
		if (next.length > MENU_LIMITS.notes) break;
		notes = next;
	}
	return notes === 'Ingredients:' ? '' : notes;
}

/**
 * TheMealDB's free-text method as steps: one per line, dropping bare
 * "STEP 3" headings; a single long paragraph is split at sentences.
 */
export function splitInstructions(raw: string): string[] {
	let parts = raw
		.split(/\r?\n+/)
		.map(collapse)
		.filter((line) => line && !/^step\s*\d+[.:]?$/i.test(line) && !/^\d+[.)]?$/.test(line));
	if (parts.length === 1 && parts[0].length > 300) {
		const sentences = parts[0].match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? parts;
		parts = [];
		let current = '';
		for (const sentence of sentences.map(collapse)) {
			if (current && current.length + sentence.length + 1 > 240) {
				parts.push(current);
				current = sentence;
			} else current = current ? `${current} ${sentence}` : sentence;
		}
		if (current) parts.push(current);
	}
	return cleanSteps(parts);
}

function link(url: unknown, label: string): { url: string; label: string } | null {
	const href = cleanHttpUrl(url);
	if (!href) return null;
	return { url: href, label: label.slice(0, MENU_LIMITS.linkLabel).trim() };
}

function mealDbDetail(id: string, data: unknown): RecipeDetail | null {
	const meal = (data as { meals?: unknown } | null)?.meals;
	const raw = Array.isArray(meal) ? (meal[0] as Record<string, unknown> | undefined) : undefined;
	const name = text(raw?.strMeal, MENU_LIMITS.name);
	if (!raw || !name) return null;

	const names: string[] = [];
	const lines: string[] = [];
	for (let i = 1; i <= 20; i++) {
		const ingredient = text(raw[`strIngredient${i}`], MENU_LIMITS.step);
		if (!ingredient) continue;
		const measure = text(raw[`strMeasure${i}`], MENU_LIMITS.step);
		names.push(ingredient);
		lines.push(measure ? `${measure} ${ingredient}` : ingredient);
	}
	const ingredientLines = limitedLines(lines);
	const links = [
		link(raw.strSource, 'Original recipe'),
		link(raw.strYoutube, 'Video'),
		link(`https://www.themealdb.com/meal/${id}`, 'TheMealDB')
	].filter((item) => item !== null);
	return {
		id: `mealdb:${id}`,
		source: 'mealdb',
		name,
		label: text(raw.strArea, MENU_LIMITS.label) || text(raw.strCategory, MENU_LIMITS.label),
		ingredients: uniqueTags(names),
		ingredientLines,
		notes: ingredientNotes(ingredientLines),
		steps: splitInstructions(typeof raw.strInstructions === 'string' ? raw.strInstructions : ''),
		links: links.slice(0, MENU_LIMITS.links),
		proxyImageUrl: proxyImageUrl(raw.strMealThumb)
	};
}

function api4MealDetail(id: string, data: unknown): RecipeDetail | null {
	const raw = data as Record<string, unknown> | null;
	const name = text(raw?.name, MENU_LIMITS.name);
	if (!raw || !name) return null;

	const lines = Array.isArray(raw.ingredients)
		? raw.ingredients.filter((item): item is string => typeof item === 'string')
		: [];
	const ingredientLines = limitedLines(lines);
	const steps = Array.isArray(raw.steps)
		? raw.steps.filter((item): item is string => typeof item === 'string')
		: [];
	const source = (raw.source ?? {}) as { url?: unknown; license?: unknown };
	const license = text(source.license, MENU_LIMITS.linkLabel);
	const attribution = link(source.url, license ? `Source: ${license}` : 'Wikibooks (CC BY-SA 4.0)');
	const country = text(raw.country, MENU_LIMITS.label);
	return {
		id: `api4meal:${id}`,
		source: 'api4meal',
		name,
		label:
			(country && country !== 'International' ? country : '') ||
			text(raw.category, MENU_LIMITS.label),
		ingredients: uniqueTags(lines.map(ingredientTag)),
		ingredientLines,
		notes: ingredientNotes(ingredientLines),
		steps: cleanSteps(steps),
		links: attribution ? [attribution] : [],
		proxyImageUrl: proxyImageUrl(raw.image)
	};
}

/** One recipe by its `source:id`, normalised to the Menu limits. */
export async function getRecipeDetail(
	rawId: string,
	deps: RecipeDeps = {}
): Promise<Result<RecipeDetail>> {
	const match = RECIPE_ID.exec(rawId);
	if (!match) return fail(400, 'That recipe id isn’t valid.');
	const [, source, id] = match;
	const fetchImpl = deps.fetchImpl ?? fetch;
	const now = (deps.now ?? Date.now)();
	const cached = detailCache.get(rawId, now);
	if (cached) return ok(cached);

	const url =
		source === 'mealdb' ? `${MEALDB}/lookup.php?i=${id}` : `${API4MEAL}/meals/${id}?lang=en`;
	let result: { status: number; data: unknown };
	try {
		result = await fetchJson(fetchImpl, url, RECIPE_LIMITS.detailTimeoutMs);
	} catch {
		return fail(502, 'Couldn’t load that recipe right now.');
	}
	if (result.status === 404) return fail(404, 'That recipe wasn’t found.');
	if (result.status < 200 || result.status >= 300) {
		return fail(502, 'Couldn’t load that recipe right now.');
	}
	const detail =
		source === 'mealdb' ? mealDbDetail(id, result.data) : api4MealDetail(id, result.data);
	if (!detail) return fail(404, 'That recipe wasn’t found.');
	detailCache.set(rawId, detail, now);
	return ok(detail);
}

/** GET /api/recipes/detail?id= for a signed-in member. */
export async function handleRecipeDetail(
	params: URLSearchParams,
	deps: RecipeDeps = {}
): Promise<Response> {
	const detail = await getRecipeDetail(params.get('id') ?? '', deps);
	return detail.ok ? json(detail.value) : apiError(detail.status, detail.message);
}

// --- Image proxy ------------------------------------------------------------

/** Reads at most `limit` bytes of `body`, or null once it goes over. */
async function readCapped(
	body: ReadableStream<Uint8Array>,
	limit: number
): Promise<Uint8Array<ArrayBuffer> | null> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limit) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(new ArrayBuffer(total));
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** GET /api/recipes/image?url= : an allowlisted recipe photo, JPEG, PNG or WebP only. */
export async function handleRecipeImage(
	params: URLSearchParams,
	deps: RecipeDeps = {}
): Promise<Response> {
	const url = isAllowedRecipeImageUrl(params.get('url') ?? '');
	if (!url) return apiError(400, 'That image address isn’t allowed.');
	const fetchImpl = deps.fetchImpl ?? fetch;

	let response: Response;
	try {
		response = await fetchImpl(url.href, {
			headers: { accept: IMAGE_TYPES.join(', ') },
			redirect: NO_REDIRECT,
			signal: AbortSignal.timeout(RECIPE_LIMITS.imageTimeoutMs)
		});
	} catch {
		return apiError(502, 'Couldn’t load that image.');
	}
	if (!response.ok || !response.body) {
		await response.body?.cancel().catch(() => {});
		return apiError(502, 'Couldn’t load that image.');
	}

	const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
	if (!IMAGE_TYPES.includes(type)) {
		await response.body.cancel().catch(() => {});
		return apiError(415, 'That image type isn’t supported.');
	}
	const declared = Number(response.headers.get('content-length') ?? 0);
	if (declared > RECIPE_LIMITS.imageBytes) {
		await response.body.cancel().catch(() => {});
		return apiError(413, 'That image is too large.');
	}
	let bytes: Uint8Array<ArrayBuffer> | null;
	try {
		bytes = await readCapped(response.body, RECIPE_LIMITS.imageBytes);
	} catch {
		return apiError(502, 'Couldn’t load that image.');
	}
	if (!bytes) return apiError(413, 'That image is too large.');

	return new Response(bytes, {
		headers: {
			'content-type': type,
			'content-length': String(bytes.byteLength),
			'cache-control': 'private, max-age=86400',
			'x-content-type-options': 'nosniff'
		}
	});
}
