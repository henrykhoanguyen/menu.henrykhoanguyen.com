// Recipe lookup for the add-dish form, from four free, keyless sources:
// TheMealDB, Api4Meal (recipes from Wikibooks and other wikis), Forkue's open
// recipe cards (CC BY 4.0) and TextualChef's plain-text recipes, searched from
// a cached copy of its index. A recipe without a photo borrows the lead image
// of its Wikipedia article. Results are normalised to the Menu limits, and
// their photos are only ever served through an allowlisted, same-origin image
// proxy, so the client never loads (and the server never fetches) an
// arbitrary URL.

import { json } from '@sveltejs/kit';
import { MENU_LIMITS, cleanTag } from '$lib/menu';
import { fail, ok, type Result } from './auth';
import { cleanHttpUrl } from './dishes';
import { apiError } from './http';
import { cleanSteps } from './infer';
import { createRateLimiter, createTtlCache, tooManyRequests } from './throttle';

export type RecipeSource = 'mealdb' | 'api4meal' | 'forkue' | 'textualchef';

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
	photoTimeoutMs: 3000,
	textBytes: 512 * 1024,
	indexTimeoutMs: 20_000,
	indexBytes: 12 * 1024 * 1024,
	indexTtlMs: 6 * 60 * 60_000,
	indexRetryMs: 60_000,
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
const FORKUE = 'https://forkue.com';
const TEXTUALCHEF = 'https://textualchef.com';
const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php';
// Wikimedia asks every client to name itself; the others get the same.
const USER_AGENT = 'MenuApp/1.0 (https://menu.henrykhoanguyen.com)';
const IMAGE_HOSTS = new Set([
	'www.themealdb.com',
	'api4meal.online',
	'forkue.com',
	'upload.wikimedia.org',
	'thumb.wikimedia.org'
]);
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Slugs carry no dots or slashes, so an id can never walk out of its path.
const RECIPE_ID = /^(mealdb|api4meal|forkue|textualchef):([a-z0-9][a-z0-9-]{0,120})$/;
const NUMERIC_ID = /^[0-9]{1,12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/;
// Redirects are never followed: a 3xx comes back as is and fails the `ok`
// check. (Workers rejects `redirect: 'error'` without a compatibility flag.)
const NO_REDIRECT = 'manual';

const searchLimiter = createRateLimiter({
	limit: RECIPE_LIMITS.searchRequests,
	windowMs: RECIPE_LIMITS.searchWindowMs
});
const searchCache = createTtlCache<RecipeSearch>({ ttlMs: 5 * 60_000, maxEntries: 100 });
const detailCache = createTtlCache<RecipeDetail>({ ttlMs: 15 * 60_000, maxEntries: 100 });

/** One TextualChef recipe, trimmed to what search needs. */
type ChefEntry = { id: string; name: string; cuisine: string; course: string; haystack: string };

// The TextualChef index (~4 MB upstream, a few hundred KB trimmed) is fetched
// once per isolate and shared: `loading` lets concurrent searches wait on one
// download, `failedAt` stops a down site from being asked on every search, and
// `generation` keeps a download from before a reset out of the fresh state.
let chef: {
	generation: number;
	index: { entries: ChefEntry[]; at: number } | null;
	loading: { promise: Promise<ChefEntry[] | null>; at: number } | null;
	failedAt: number | null;
} = { generation: 0, index: null, loading: null, failedAt: null };

/** Clears the rate limit, caches and the TextualChef index; for tests. */
export function resetRecipeState(): void {
	searchLimiter.reset();
	searchCache.clear();
	detailCache.clear();
	chef = { generation: chef.generation + 1, index: null, loading: null, failedAt: null };
}

// --- Small helpers ----------------------------------------------------------

const collapse = (value: string) => value.trim().replace(/\s+/g, ' ');

function text(value: unknown, max: number): string {
	return typeof value === 'string' ? collapse(value).slice(0, max).trim() : '';
}

function stringList(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === 'string')
		: [];
}

/** Lowercase with accents dropped, so "Bánh mì" matches "banh mi". */
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const words = (value: string) =>
	fold(value)
		.split(/[^a-z0-9]+/)
		.filter(Boolean);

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

function upstream(
	fetchImpl: typeof fetch,
	url: string,
	accept: string,
	timeoutMs: number
): Promise<Response> {
	return fetchImpl(url, {
		headers: { accept, 'user-agent': USER_AGENT },
		redirect: NO_REDIRECT,
		signal: AbortSignal.timeout(timeoutMs)
	});
}

/** Lets go of a body that won't be read, so the connection isn't held open. */
export async function discard(response: Response): Promise<void> {
	await response.body?.cancel().catch(() => {});
}

async function fetchJson(
	fetchImpl: typeof fetch,
	url: string,
	timeoutMs: number
): Promise<{ status: number; data: unknown }> {
	const response = await upstream(fetchImpl, url, 'application/json', timeoutMs);
	if (!response.ok) {
		await discard(response);
		return { status: response.status, data: null };
	}
	return { status: response.status, data: await response.json() };
}

/** A text body of at most `maxBytes`; `text` is null when it failed or ran over. */
async function fetchText(
	fetchImpl: typeof fetch,
	url: string,
	accept: string,
	timeoutMs: number,
	maxBytes: number
): Promise<{ status: number; text: string | null }> {
	const response = await upstream(fetchImpl, url, accept, timeoutMs);
	if (!response.ok || !response.body) {
		await discard(response);
		return { status: response.status, text: null };
	}
	const bytes = await readCapped(response.body, maxBytes);
	return { status: response.status, text: bytes ? new TextDecoder().decode(bytes) : null };
}

/** `promise`, or `fallback` once `ms` pass without it settling. */
async function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<T>((resolve) => {
		timer = setTimeout(() => resolve(fallback), ms);
	});
	try {
		return await Promise.race([promise, late]);
	} finally {
		clearTimeout(timer);
	}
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

function forkueSummaries(data: unknown): RecipeSummary[] {
	const recipes = (data as { recipes?: unknown } | null)?.recipes;
	if (!Array.isArray(recipes)) return [];
	const out: RecipeSummary[] = [];
	for (const recipe of recipes as Array<Record<string, unknown>>) {
		const id = typeof recipe?.id === 'string' ? recipe.id : '';
		const name = text(recipe?.name, MENU_LIMITS.name);
		if (!SLUG.test(id) || !name) continue;
		out.push({
			id: `forkue:${id}`,
			source: 'forkue',
			name,
			category: text(recipe.course, MENU_LIMITS.label),
			cuisine: text(recipe.cuisine, MENU_LIMITS.label),
			// Search results carry no picture today; the recipe card's comes with the detail.
			proxyImageUrl: proxyImageUrl((recipe.image as { thumb?: unknown } | null)?.thumb)
		});
	}
	return out;
}

function chefEntries(data: unknown): ChefEntry[] {
	const recipes = (data as { recipes?: unknown } | null)?.recipes;
	if (!Array.isArray(recipes)) return [];
	const out: ChefEntry[] = [];
	for (const recipe of recipes as Array<Record<string, unknown>>) {
		const id = typeof recipe?.id === 'string' ? recipe.id : '';
		const name = text(recipe?.name, MENU_LIMITS.name);
		if (!SLUG.test(id) || !name) continue;
		const cuisine = text(recipe.cuisine, MENU_LIMITS.label);
		const main = text(recipe.mainIngredient, MENU_LIMITS.tag);
		out.push({
			id,
			name,
			cuisine,
			course: text(recipe.course, MENU_LIMITS.label),
			haystack: words(`${name} ${cuisine} ${main}`).join(' ')
		});
	}
	return out;
}

async function downloadChefIndex(
	fetchImpl: typeof fetch,
	now: number,
	generation: number
): Promise<ChefEntry[] | null> {
	let entries: ChefEntry[] = [];
	try {
		const { text: body } = await fetchText(
			fetchImpl,
			`${TEXTUALCHEF}/recipes.json`,
			'application/json',
			RECIPE_LIMITS.indexTimeoutMs,
			RECIPE_LIMITS.indexBytes
		);
		if (body) entries = chefEntries(JSON.parse(body));
	} catch {
		entries = [];
	}
	if (generation !== chef.generation) return entries.length ? entries : null;
	if (!entries.length) {
		chef.failedAt = now;
		// A failed refresh keeps serving the copy we have.
		return chef.index?.entries ?? null;
	}
	chef.index = { entries, at: now };
	chef.failedAt = null;
	return entries;
}

/** The TextualChef index: cached for hours, downloaded once however many ask at once. */
function chefIndex(fetchImpl: typeof fetch, now: number): Promise<ChefEntry[] | null> {
	const { index, loading, failedAt } = chef;
	if (index && now - index.at < RECIPE_LIMITS.indexTtlMs) return Promise.resolve(index.entries);
	// A download that outlived its own timeout belonged to a request that is gone.
	if (loading && now - loading.at < 2 * RECIPE_LIMITS.indexTimeoutMs) return loading.promise;
	if (failedAt !== null && now - failedAt < RECIPE_LIMITS.indexRetryMs) {
		return Promise.resolve(index?.entries ?? null);
	}
	const generation = chef.generation;
	const load = {
		at: now,
		promise: downloadChefIndex(fetchImpl, now, generation).finally(() => {
			if (chef.loading === load) chef.loading = null;
		})
	};
	chef.loading = load;
	return load.promise;
}

/** TextualChef recipes whose name, cuisine or main ingredient hold every word of `query`. */
async function searchChef(
	query: string,
	fetchImpl: typeof fetch,
	now: number
): Promise<RecipeSummary[]> {
	// The search never waits longer for the index than for the other sources.
	const entries = await within(chefIndex(fetchImpl, now), RECIPE_LIMITS.searchTimeoutMs, null);
	if (!entries) throw new Error('TextualChef is unavailable');
	const terms = words(query);
	if (!terms.length) return [];
	const q = terms.join(' ');
	return entries
		.filter((entry) => terms.every((term) => entry.haystack.includes(term)))
		.sort((a, b) => matchRank(fold(a.name), q) - matchRank(fold(b.name), q))
		.slice(0, RECIPE_LIMITS.items)
		.map((entry) => ({
			id: `textualchef:${entry.id}`,
			source: 'textualchef',
			name: entry.name,
			category: entry.course,
			cuisine: entry.cuisine,
			proxyImageUrl: null
		}));
}

/**
 * Every source's results as one list: interleaved, de-duplicated by name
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

/** Searches every source at once; any may fail or time out without failing the search. */
export async function searchRecipes(query: string, deps: RecipeDeps = {}): Promise<RecipeSearch> {
	const fetchImpl = deps.fetchImpl ?? fetch;
	const now = (deps.now ?? Date.now)();
	const key = query.toLowerCase();
	const cached = searchCache.get(key, now);
	if (cached) return { ...cached, query };

	const encoded = encodeURIComponent(query);
	const json = (url: string) => fetchJson(fetchImpl, url, RECIPE_LIMITS.searchTimeoutMs);
	const settled = await Promise.allSettled([
		json(`${MEALDB}/search.php?s=${encoded}`).then(({ data }) => mealDbSummaries(data)),
		json(`${API4MEAL}/meals?q=${encoded}&lang=en&limit=20`).then(({ data }) =>
			api4MealSummaries(data)
		),
		json(`${FORKUE}/api/v1/recipes?q=${encoded}&limit=${RECIPE_LIMITS.items}`).then(({ data }) =>
			forkueSummaries(data)
		),
		searchChef(query, fetchImpl, now)
	]);
	const lists = settled.map((list) => (list.status === 'fulfilled' ? list.value : []));
	const items = mergeSummaries(query, lists);
	const result: RecipeSearch = { query, items, suggestions: buildSuggestions(query, items) };
	// A search where every source failed isn't cached, so the next try asks again.
	if (settled.some((list) => list.status === 'fulfilled')) searchCache.set(key, result, now);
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

	const lines = stringList(raw.ingredients);
	const ingredientLines = limitedLines(lines);
	const steps = stringList(raw.steps);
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

const INGREDIENTS_HEADING = /^ingredients\b/i;
const METHOD_HEADING = /^(?:method|instructions|directions|steps|preparation)\b/i;

/**
 * The bulleted or numbered items under the `## heading` matching `heading` in
 * a markdown recipe, with inline markup dropped. Deeper headings (such as
 * "### For the sauce") stay inside the section.
 */
export function markdownList(markdown: string, heading: RegExp): string[] {
	const items: string[] = [];
	let inside = false;
	for (const raw of markdown.split(/\r?\n/)) {
		const line = raw.trim();
		const title = /^(#{1,6})\s+(.*)$/.exec(line);
		if (title) {
			if (title[1].length <= 2) inside = heading.test(title[2].trim());
			continue;
		}
		if (!inside) continue;
		const item = /^(?:[-*+•]|\d{1,3}[.)])\s+(.+)$/.exec(line);
		if (!item) continue;
		const plain = item[1]
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/\*\*|__|`/g, '')
			.trim();
		if (plain) items.push(plain);
	}
	return items;
}

function forkueDetail(slug: string, card: unknown, markdown: string | null): RecipeDetail | null {
	const raw = card as Record<string, unknown> | null;
	const name = text(raw?.name, MENU_LIMITS.name);
	if (!raw || !name) return null;

	const lines = stringList(raw.ingredients);
	const ingredientLines = limitedLines(lines);
	const measured = Array.isArray(raw.measures)
		? (raw.measures as Array<{ n?: unknown } | null>).map((item) => text(item?.n, MENU_LIMITS.tag))
		: [];
	// The card only has a picture when it may be reused, with its credit beside it.
	const image = (raw.image ?? {}) as {
		url?: unknown;
		thumb?: unknown;
		credit?: unknown;
		creditUrl?: unknown;
	};
	const photo = proxyImageUrl(image.url) ?? proxyImageUrl(image.thumb);
	const credit = text(image.credit, MENU_LIMITS.linkLabel);
	const links = [
		link(`${FORKUE}/recipe/${slug}/`, 'Forkue (CC BY 4.0)'),
		photo ? link(image.creditUrl, credit ? `Photo: ${credit}` : 'Photo credit') : null
	].filter((item) => item !== null);
	return {
		id: `forkue:${slug}`,
		source: 'forkue',
		name,
		label: text(raw.cuisine, MENU_LIMITS.label) || text(raw.course, MENU_LIMITS.label),
		ingredients: uniqueTags(measured.some(Boolean) ? measured : lines.map(ingredientTag)),
		ingredientLines,
		notes: ingredientNotes(ingredientLines),
		steps: markdown ? cleanSteps(markdownList(markdown, METHOD_HEADING)) : [],
		links,
		proxyImageUrl: photo
	};
}

function chefDetail(slug: string, markdown: string): RecipeDetail | null {
	const name = text(/^#\s+(.+)$/m.exec(markdown)?.[1], MENU_LIMITS.name);
	const lines = markdownList(markdown, INGREDIENTS_HEADING);
	const steps = cleanSteps(markdownList(markdown, METHOD_HEADING));
	if (!name || (!lines.length && !steps.length)) return null;

	// "- Cuisine: Vietnamese" and the like, in the summary above the first section.
	const summary = markdown.split(/^##\s/m)[0] ?? '';
	const fact = (key: string) =>
		text(new RegExp(`^[-*]\\s*${key}:\\s*(.+)$`, 'im').exec(summary)?.[1], MENU_LIMITS.label);
	const ingredientLines = limitedLines(lines);
	const attribution = link(`${TEXTUALCHEF}/recipes/${slug}/`, 'TextualChef');
	return {
		id: `textualchef:${slug}`,
		source: 'textualchef',
		name,
		label: fact('Cuisine') || fact('Course'),
		ingredients: uniqueTags(lines.map(ingredientTag)),
		ingredientLines,
		notes: ingredientNotes(ingredientLines),
		steps,
		links: attribution ? [attribution] : [],
		proxyImageUrl: null
	};
}

const notFound = () => fail(404, 'That recipe wasn’t found.');
const unavailable = () => fail(502, 'Couldn’t load that recipe right now.');

/** 404 and other non-2xx statuses as failures; null for a success. */
function statusFailure(status: number) {
	if (status === 404) return notFound();
	return status < 200 || status >= 300 ? unavailable() : null;
}

async function loadDetail(
	source: RecipeSource,
	id: string,
	fetchImpl: typeof fetch
): Promise<Result<RecipeDetail>> {
	const timeout = RECIPE_LIMITS.detailTimeoutMs;
	const markdown = (url: string) =>
		fetchText(fetchImpl, url, 'text/markdown, text/plain', timeout, RECIPE_LIMITS.textBytes);

	if (source === 'textualchef') {
		const page = await markdown(`${TEXTUALCHEF}/recipes/${id}/recipe.md`);
		const failure = statusFailure(page.status);
		if (failure) return failure;
		if (page.text === null) return unavailable();
		const detail = chefDetail(id, page.text);
		return detail ? ok(detail) : notFound();
	}

	if (source === 'forkue') {
		// The card has everything but the method, which only the markdown page has.
		const [card, page] = await Promise.all([
			fetchJson(fetchImpl, `${FORKUE}/open/v1/recipes/${id}.json`, timeout),
			markdown(`${FORKUE}/recipe/${id}/index.md`).catch(() => null)
		]);
		const failure = statusFailure(card.status);
		if (failure) return failure;
		const detail = forkueDetail(id, card.data, page?.text ?? null);
		return detail ? ok(detail) : notFound();
	}

	const url =
		source === 'mealdb' ? `${MEALDB}/lookup.php?i=${id}` : `${API4MEAL}/meals/${id}?lang=en`;
	const result = await fetchJson(fetchImpl, url, timeout);
	const failure = statusFailure(result.status);
	if (failure) return failure;
	const detail =
		source === 'mealdb' ? mealDbDetail(id, result.data) : api4MealDetail(id, result.data);
	return detail ? ok(detail) : notFound();
}

/**
 * The lead image of the best Wikipedia article for `name`, from an allowlisted
 * Wikimedia host, with its page; null when there is none or Wikipedia fails.
 * An article must share a word with the name, so "Birria Tacos" takes Birria
 * over an unrelated top hit.
 */
export async function wikipediaPhoto(
	name: string,
	fetchImpl: typeof fetch
): Promise<{ proxyImageUrl: string; page: string | null } | null> {
	const url =
		`${WIKIPEDIA_API}?action=query&generator=search&gsrsearch=${encodeURIComponent(name)}` +
		'&gsrnamespace=0&gsrlimit=3&prop=pageimages&piprop=thumbnail&pithumbsize=960' +
		'&format=json&formatversion=2';
	let data: unknown;
	try {
		({ data } = await fetchJson(fetchImpl, url, RECIPE_LIMITS.photoTimeoutMs));
	} catch {
		return null;
	}
	const raw = (data as { query?: { pages?: unknown } } | null)?.query?.pages;
	const pages = (
		Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw) : []
	) as Array<Record<string, unknown> | null>;
	const wanted = new Set(words(name).filter((word) => word.length >= 3));
	const order = (page: Record<string, unknown> | null) => Number(page?.index) || Infinity;
	for (const page of [...pages].sort((a, b) => order(a) - order(b))) {
		const photo = proxyImageUrl((page?.thumbnail as { source?: unknown } | null)?.source);
		if (!page || !photo) continue;
		const title = words(text(page.title, MENU_LIMITS.name));
		if (wanted.size && !title.some((word) => wanted.has(word))) continue;
		const pageId = Number(page.pageid);
		return {
			proxyImageUrl: photo,
			page:
				Number.isSafeInteger(pageId) && pageId > 0
					? `https://en.wikipedia.org/?curid=${pageId}`
					: null
		};
	}
	return null;
}

/** One recipe by its `source:id`, normalised to the Menu limits. */
export async function getRecipeDetail(
	rawId: string,
	deps: RecipeDeps = {}
): Promise<Result<RecipeDetail>> {
	const match = RECIPE_ID.exec(rawId);
	if (!match) return fail(400, 'That recipe id isn’t valid.');
	const source = match[1] as RecipeSource;
	const id = match[2];
	if ((source === 'mealdb' || source === 'api4meal') && !NUMERIC_ID.test(id)) {
		return fail(400, 'That recipe id isn’t valid.');
	}
	const fetchImpl = deps.fetchImpl ?? fetch;
	const now = (deps.now ?? Date.now)();
	const cached = detailCache.get(rawId, now);
	if (cached) return ok(cached);

	let result: Result<RecipeDetail>;
	try {
		result = await loadDetail(source, id, fetchImpl);
	} catch {
		return unavailable();
	}
	if (!result.ok) return result;

	let detail = result.value;
	if (!detail.proxyImageUrl) {
		// Best effort: a recipe without a photo is still a recipe.
		const photo = await wikipediaPhoto(detail.name, fetchImpl).catch(() => null);
		if (photo) {
			const credit = photo.page ? link(photo.page, 'Photo: Wikipedia') : null;
			detail = {
				...detail,
				proxyImageUrl: photo.proxyImageUrl,
				links:
					credit && detail.links.length < MENU_LIMITS.links
						? [...detail.links, credit]
						: detail.links
			};
		}
	}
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

/**
 * Reads at most `limit` bytes of `body`. Once it goes over, the rest is
 * cancelled and the result is null, or the first `limit` bytes with `truncate`.
 */
export async function readCapped(
	body: ReadableStream<Uint8Array>,
	limit: number,
	truncate = false
): Promise<Uint8Array<ArrayBuffer> | null> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		const over = total + value.byteLength > limit;
		if (over) {
			await reader.cancel().catch(() => {});
			if (!truncate) return null;
		}
		const chunk = over ? value.subarray(0, limit - total) : value;
		total += chunk.byteLength;
		chunks.push(chunk);
		if (over) break;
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
		response = await upstream(
			fetchImpl,
			url.href,
			IMAGE_TYPES.join(', '),
			RECIPE_LIMITS.imageTimeoutMs
		);
	} catch {
		return apiError(502, 'Couldn’t load that image.');
	}
	if (!response.ok || !response.body) {
		await discard(response);
		return apiError(502, 'Couldn’t load that image.');
	}

	const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
	if (!IMAGE_TYPES.includes(type)) {
		await discard(response);
		return apiError(415, 'That image type isn’t supported.');
	}
	const declared = Number(response.headers.get('content-length') ?? 0);
	if (declared > RECIPE_LIMITS.imageBytes) {
		await discard(response);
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
