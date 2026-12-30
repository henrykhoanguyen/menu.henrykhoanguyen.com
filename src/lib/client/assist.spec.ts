import { afterEach, describe, expect, it, vi } from 'vitest';
import { ABORTED } from '$lib/api';
import { MENU_LIMITS } from '$lib/menu';
import {
	INFER_IMAGE_CHARS,
	fetchRecipeImage,
	formatIngredientsNote,
	mergeDraftIntoForm,
	photoSetFingerprint,
	preparePhotoForInfer,
	searchRecipes,
	type AssistDraft,
	type FormFields
} from './assist';

const EMPTY: FormFields = { name: '', label: '', tags: [], notes: '', steps: [], links: [] };

const DRAFT: AssistDraft = {
	name: 'Spaghetti Carbonara',
	label: 'Italian',
	ingredients: ['Spaghetti', 'Eggs', 'spaghetti', 'Pecorino'],
	ingredientLines: ['200g spaghetti', '2 eggs', '50g pecorino'],
	steps: ['Boil the pasta.', '  Whisk the eggs  with cheese. ', ''],
	links: [{ url: 'https://www.themealdb.com/meal/1', label: 'TheMealDB' }]
};

describe('photoSetFingerprint', () => {
	it('is the same for the same photos and changes with any edit', () => {
		const set = [{ id: 'c1', size: 100 }, { id: 'p2' }];
		expect(photoSetFingerprint(set)).toBe(photoSetFingerprint([...set.map((p) => ({ ...p }))]));
		expect(photoSetFingerprint(set)).not.toBe(photoSetFingerprint([{ id: 'c1', size: 101 }]));
		expect(photoSetFingerprint(set)).not.toBe(photoSetFingerprint([...set, { id: 's3' }]));
		expect(photoSetFingerprint(set)).not.toBe(photoSetFingerprint([...set].reverse()));
		expect(photoSetFingerprint([])).toBe('');
	});
});

describe('formatIngredientsNote', () => {
	it('keeps the user’s own notes and replaces an earlier list', () => {
		const first = formatIngredientsNote(['1 onion'], 'Kids love it.');
		expect(first).toBe('Kids love it.\n\nIngredients:\n- 1 onion');
		expect(formatIngredientsNote(['2 eggs'], first)).toBe(
			'Kids love it.\n\nIngredients:\n- 2 eggs'
		);
	});

	it('stops at a whole line within the notes limit', () => {
		const lines = Array.from({ length: 30 }, (_, i) => `${i} ${'x'.repeat(400)}`);
		const notes = formatIngredientsNote(lines, 'Mine.');
		expect(notes.length).toBeLessThanOrEqual(MENU_LIMITS.notes);
		expect(notes.startsWith('Mine.\n\nIngredients:\n- 0 ')).toBe(true);
		expect(notes.endsWith('x')).toBe(true);
	});
});

describe('mergeDraftIntoForm', () => {
	it('fills an empty form within the limits', () => {
		expect(mergeDraftIntoForm(EMPTY, DRAFT)).toEqual({
			name: 'Spaghetti Carbonara',
			label: 'Italian',
			tags: ['spaghetti', 'eggs', 'pecorino'],
			notes: 'Ingredients:\n- 200g spaghetti\n- 2 eggs\n- 50g pecorino',
			steps: ['Boil the pasta.', 'Whisk the eggs with cheese.'],
			links: [{ url: 'https://www.themealdb.com/meal/1', label: 'TheMealDB' }]
		});
	});

	it('keeps the form’s values where the draft has none, and never mutates them', () => {
		const form: FormFields = {
			name: 'Nonna’s pasta',
			label: 'Dinner',
			tags: ['basil'],
			notes: 'Double the cheese.',
			steps: ['Cook it.'],
			links: [{ label: '', url: 'https://www.themealdb.com/meal/1' }]
		};
		const before = structuredClone(form);
		const merged = mergeDraftIntoForm(form, {
			name: '',
			label: '',
			ingredients: [],
			ingredientLines: [],
			steps: [],
			links: [{ url: 'https://www.themealdb.com/meal/1', label: 'dupe' }]
		});
		expect(merged).toEqual({ ...before, notes: 'Double the cheese.' });
		expect(form).toEqual(before);
	});

	it('clamps long values and skips unsafe or extra links', () => {
		const merged = mergeDraftIntoForm(
			{
				...EMPTY,
				links: Array.from({ length: MENU_LIMITS.links - 1 }, (_, i) => ({
					label: '',
					url: `https://example.com/${i}`
				}))
			},
			{
				name: 'n'.repeat(500),
				label: 'l'.repeat(100),
				ingredients: Array.from({ length: 50 }, (_, i) => `item ${i}`),
				ingredientLines: [],
				steps: Array.from({ length: 40 }, () => 's'.repeat(900)),
				links: [
					{ url: 'javascript:alert(1)', label: 'bad' },
					{ url: 'https://example.org/a', label: 'a'.repeat(200) },
					{ url: 'https://example.org/b', label: 'b' }
				]
			}
		);
		expect(merged.name).toHaveLength(MENU_LIMITS.name);
		expect(merged.label).toHaveLength(MENU_LIMITS.label);
		expect(merged.tags).toHaveLength(MENU_LIMITS.tags);
		expect(merged.steps).toHaveLength(MENU_LIMITS.steps);
		expect(merged.steps[0]).toHaveLength(MENU_LIMITS.step);
		expect(merged.links).toHaveLength(MENU_LIMITS.links);
		expect(merged.links.at(-1)).toEqual({
			url: 'https://example.org/a',
			label: 'a'.repeat(MENU_LIMITS.linkLabel)
		});
	});
});

describe('requests', () => {
	afterEach(() => vi.unstubAllGlobals());

	function stubFetch(response: () => Response | Promise<Response>) {
		const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
			if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
			return response();
		});
		vi.stubGlobal('fetch', fetch);
		return fetch;
	}

	it('reports an aborted search as cancelled, not offline', async () => {
		stubFetch(() => Response.json({}));
		const controller = new AbortController();
		controller.abort();
		expect(await searchRecipes('pho', controller.signal)).toEqual({
			ok: false,
			status: 0,
			error: ABORTED
		});
	});

	it('only fetches recipe photos through the same-origin proxy', async () => {
		const fetch = stubFetch(() => new Response(new Blob([new Uint8Array([1])])));
		await expect(fetchRecipeImage('https://evil.example/a.jpg')).rejects.toThrow();
		await expect(fetchRecipeImage('//evil.example/api/recipes/image?url=x')).rejects.toThrow();
		expect(fetch).not.toHaveBeenCalled();
		const blob = await fetchRecipeImage(
			'/api/recipes/image?url=https%3A%2F%2Fwww.themealdb.com%2Fa.jpg'
		);
		expect(blob.size).toBe(1);
		expect(fetch).toHaveBeenCalledOnce();
	});
});

describe('preparePhotoForInfer', () => {
	// Node has no canvas, so these cover the as-it-is fallback.
	it('sends a small photo as a base64 data URL', async () => {
		const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
		expect(await preparePhotoForInfer(blob)).toBe('data:image/jpeg;base64,/9j/');
	});

	it('refuses a photo it can’t shrink below the limit or that isn’t JPEG, PNG or WebP', async () => {
		const big = new Blob([new Uint8Array((INFER_IMAGE_CHARS / 4) * 3 + 3)], { type: 'image/png' });
		await expect(preparePhotoForInfer(big)).rejects.toThrow(/too large/);
		const heic = new Blob([new Uint8Array(3)], { type: 'image/heic' });
		await expect(preparePhotoForInfer(heic)).rejects.toThrow();
	});
});
