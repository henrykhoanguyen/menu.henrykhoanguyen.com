// Helpers that fill the add-dish form for you: a recipe lookup, an import from a
// link or pasted text, and an opt-in read of the dish's own photos. Each gives a
// draft that is merged into the form, every field still editable, with the
// previous values kept for Undo.

import { api, type ApiResult } from '$lib/api';
import { SLOT_LABELS } from '$lib/calendar';
import { MENU_LIMITS, checkLinkUrl, normalizeTagList, shortHost } from '$lib/menu';
import type { InferredDish } from '$lib/server/infer';
import type { ImportReply, ImportedRecipe } from '$lib/server/recipe-import';
import type { RecipeDetail, RecipeSearch, RecipeSummary } from '$lib/server/recipes';
import { fetchPhoto } from './dishes';
import { compressImage } from './image';

export type { ImportedRecipe, InferredDish, RecipeDetail, RecipeSearch, RecipeSummary };

/** Base64 characters the server accepts per photo (INFER_LIMITS.imageChars). */
export const INFER_IMAGE_CHARS = 600_000;
/** Long edges tried in turn until a photo fits; vision models need no more. */
const INFER_EDGES = [1024, 640];
const INFER_QUALITY = 0.8;
const INFERABLE = ['image/jpeg', 'image/png', 'image/webp'];
const RECIPE_IMAGE_PATH = '/api/recipes/image?';

// --- Requests -------------------------------------------------------------------

export const searchRecipes = (query: string, signal?: AbortSignal) =>
	api<RecipeSearch>(`/api/recipes/search?q=${encodeURIComponent(query)}`, { signal });

export const getRecipeDetail = (id: string, signal?: AbortSignal) =>
	api<RecipeDetail>(`/api/recipes/detail?id=${encodeURIComponent(id)}`, { signal });

export const inferDishFromPhotos = (
	images: string[],
	signal?: AbortSignal
): Promise<ApiResult<InferredDish>> =>
	api<InferredDish>('/api/dishes/infer', { method: 'POST', body: { images }, signal });

/** Reads a recipe from a link, or from pasted text (with the link it came from). */
export const importRecipe = (
	source: { url: string } | { text: string; sourceUrl?: string },
	signal?: AbortSignal
): Promise<ApiResult<ImportReply>> =>
	api<ImportReply>('/api/recipes/import', { method: 'POST', body: source, signal });

/** Downloads a recipe photo through the same-origin proxy, and nowhere else. */
export async function fetchRecipeImage(proxyImageUrl: string): Promise<Blob> {
	if (!proxyImageUrl.startsWith(RECIPE_IMAGE_PATH)) {
		throw new Error('That recipe photo can’t be loaded.');
	}
	return fetchPhoto(proxyImageUrl);
}

/** The imported cover as a file; decoded here because the CSP bars fetching data URLs. */
export function importedPhoto(recipe: ImportedRecipe): Blob | null {
	const match = /^data:(image\/[a-z]+);base64,(.+)$/.exec(recipe.photoDataUrl ?? '');
	if (!match) return null;
	try {
		return new Blob([Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0))], { type: match[1] });
	} catch {
		return null;
	}
}

// --- Photos for inference ---------------------------------------------------------

async function toDataUrl(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return `data:${blob.type};base64,${btoa(binary)}`;
}

const fits = (blob: Blob) =>
	INFERABLE.includes(blob.type) && Math.ceil(blob.size / 3) * 4 <= INFER_IMAGE_CHARS;

/**
 * Shrinks a photo to a small JPEG or WebP data URL the server will read. If
 * this browser can't re-encode it, a photo already small enough goes as it is.
 */
export async function preparePhotoForInfer(blob: Blob): Promise<string> {
	for (const maxEdge of INFER_EDGES) {
		try {
			const { blob: small } = await compressImage(blob, { maxEdge, quality: INFER_QUALITY });
			if (fits(small)) return toDataUrl(small);
		} catch {
			break;
		}
	}
	if (fits(blob)) return toDataUrl(blob);
	throw new Error(
		INFERABLE.includes(blob.type)
			? 'That photo is too large to read. Try a smaller one.'
			: 'That photo can’t be read. Try a JPEG or PNG.'
	);
}

/** Identifies the confirmed photos in order, so the same set is never read twice. */
export function photoSetFingerprint(parts: ReadonlyArray<{ id: string; size?: number }>): string {
	return parts.map((part) => `${part.id}:${part.size ?? ''}`).join('|');
}

// --- Merging a draft into the form ------------------------------------------------

export type AssistDraft = {
	name: string;
	label: string;
	ingredients: readonly string[];
	ingredientLines: readonly string[];
	steps: readonly string[];
	links?: ReadonlyArray<{ url: string; label: string }>;
	/** Used only when the form has no notes of its own. */
	notes?: string;
};

/**
 * An imported recipe as a draft: its meal becomes the label, its cuisines join
 * the tags (first, so a long ingredient list can't push them out) and its page
 * is kept as a link.
 */
export function importToDraft(recipe: ImportedRecipe): AssistDraft {
	const { name, ingredients, ingredientLines, steps, mealType, cuisines, notes, sourceUrl } =
		recipe;
	return {
		name,
		label: mealType ? SLOT_LABELS[mealType] : '',
		ingredients: [...cuisines, ...ingredients],
		ingredientLines,
		steps,
		notes,
		links: sourceUrl ? [{ url: sourceUrl, label: shortHost(new URL(sourceUrl).origin) }] : []
	};
}

/** The form's text fields, as plain values. */
export type FormFields = {
	name: string;
	label: string;
	tags: string[];
	notes: string;
	steps: string[];
	links: Array<{ label: string; url: string }>;
};

const INGREDIENTS_HEADING = 'Ingredients:';
/** A block this helper wrote earlier: the heading on its own line, then "- " lines. */
const INGREDIENTS_BLOCK = /(?:^|\n)Ingredients:\n- /;

const clip = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max).trim();

/**
 * The user's own notes followed by an "Ingredients:" list of measured lines.
 * An earlier list is replaced, not repeated; lines that would push the notes
 * past their limit are left off.
 */
export function formatIngredientsNote(
	ingredientLines: readonly string[],
	existingNotes: string
): string {
	const at = existingNotes.search(INGREDIENTS_BLOCK);
	const own = (at < 0 ? existingNotes : existingNotes.slice(0, at)).trim();
	const room = MENU_LIMITS.notes - (own ? own.length + 2 : 0);
	let block = '';
	for (const raw of ingredientLines) {
		const line = clip(raw, MENU_LIMITS.step);
		if (!line) continue;
		const next = `${block || INGREDIENTS_HEADING}\n- ${line}`;
		if (next.length > room) break;
		block = next;
	}
	if (!block) return own;
	return own ? `${own}\n\n${block}` : block;
}

/**
 * The form with `draft` applied: its name, label, ingredient tags and steps
 * replace the form's where the draft has them, its measured ingredients join
 * the notes, and its links are added after the form's own. All within limits.
 */
export function mergeDraftIntoForm(form: FormFields, draft: AssistDraft): FormFields {
	const tags = normalizeTagList(draft.ingredients);
	const steps = draft.steps
		.map((step) => clip(step, MENU_LIMITS.step))
		.filter(Boolean)
		.slice(0, MENU_LIMITS.steps);
	const links = [...form.links];
	for (const link of draft.links ?? []) {
		if (links.length >= MENU_LIMITS.links) break;
		const checked = checkLinkUrl(link.url);
		if (!checked.ok || links.some((l) => l.url === checked.url)) continue;
		links.push({ label: clip(link.label, MENU_LIMITS.linkLabel), url: checked.url });
	}
	return {
		name: clip(draft.name, MENU_LIMITS.name) || form.name,
		label: clip(draft.label, MENU_LIMITS.label) || form.label,
		tags: tags.length ? tags : [...form.tags],
		notes: formatIngredientsNote(
			draft.ingredientLines,
			form.notes.trim() ? form.notes : (draft.notes ?? '')
		),
		steps: steps.length ? steps : [...form.steps],
		links
	};
}
