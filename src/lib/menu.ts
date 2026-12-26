// Pure helpers for the Menu screen: copy, filters, tag and link input. Kept
// free of DOM and server imports so menu.spec.ts can cover them directly.

export const MENU_LIMITS = {
	name: 120,
	label: 40,
	notes: 4000,
	steps: 30,
	step: 500,
	links: 10,
	linkLabel: 80,
	url: 2048,
	tags: 30,
	tag: 40,
	stepPhotos: 5
} as const;

export const SORT_OPTIONS = [
	{ value: 'recent', label: 'Recent' },
	{ value: 'name', label: 'A–Z' },
	{ value: 'most_cooked', label: 'Most cooked' }
] as const;

export type MenuSort = (typeof SORT_OPTIONS)[number]['value'];

export type MenuFilters = { q: string; label: string; tag: string; sort: MenuSort };

export const EMPTY_FILTERS: MenuFilters = { q: '', label: '', tag: '', sort: 'recent' };

export function isMenuSort(value: unknown): value is MenuSort {
	return SORT_OPTIONS.some((option) => option.value === value);
}

/**
 * The query string for GET /api/dishes, without the leading `?`. Empty values
 * and the default sort are left out, so "no filters" is the empty string.
 */
export function buildDishQuery(filters: Partial<MenuFilters>): string {
	const params = new URLSearchParams();
	const q = filters.q?.trim();
	const label = filters.label?.trim();
	const tag = filters.tag?.trim().toLowerCase();
	if (q) params.set('q', q);
	if (label) params.set('label', label);
	if (tag) params.set('tag', tag);
	if (filters.sort && filters.sort !== 'recent' && isMenuSort(filters.sort)) {
		params.set('sort', filters.sort);
	}
	return params.toString();
}

/** True when any filter narrows the menu (sort alone does not). */
export function hasActiveFilters(filters: Partial<MenuFilters>): boolean {
	return Boolean(filters.q?.trim() || filters.label?.trim() || filters.tag?.trim());
}

// --- Copy -------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A `YYYY-MM-DD` meal date as "Dec 20", adding the year when it isn't this
 * year's. Read as a calendar date, so time zones never shift it by a day.
 */
export function formatMealDate(date: string, today: Date = new Date()): string | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
	if (!match) return null;
	const [, y, m, d] = match;
	const month = MONTHS[Number(m) - 1];
	if (!month || Number(d) < 1 || Number(d) > 31) return null;
	const short = `${month} ${Number(d)}`;
	return Number(y) === today.getFullYear() ? short : `${short}, ${y}`;
}

/** "Cooked 3 times · Last Dec 20", "Cooked once · Last Dec 20" or "Not cooked yet". */
export function cookStamp(
	cookCount: number,
	lastCookedDate: string | null,
	today: Date = new Date()
): string {
	if (!(cookCount > 0)) return 'Not cooked yet';
	const times = cookCount === 1 ? 'Cooked once' : `Cooked ${cookCount} times`;
	const last = lastCookedDate ? formatMealDate(lastCookedDate, today) : null;
	return last ? `${times} · Last ${last}` : times;
}

/** The header eyebrow: how big the household's menu is. */
export function dishCountLabel(count: number): string {
	if (count <= 0) return 'Nothing on the menu yet';
	return count === 1 ? '1 dish on the menu' : `${count} dishes on the menu`;
}

/** The first letter of a dish name, for plates that have no photo yet. */
export function dishInitial(name: string): string {
	const first = [...name.trim()][0];
	return first ? first.toLocaleUpperCase() : '';
}

// --- Links ------------------------------------------------------------------

const MAX_LINK_TEXT = 40;

/**
 * A short, readable label for a URL: the host without `www.` plus the path,
 * no query or fragment, cut to 40 characters. Falls back to the raw text.
 */
export function shortHost(url: string): string {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return url;
	}
	const host = parsed.hostname.replace(/^www\./i, '');
	const path = decodeSafely(parsed.pathname).replace(/\/+$/, '');
	const text = `${host}${path}`;
	return text.length > MAX_LINK_TEXT ? `${text.slice(0, MAX_LINK_TEXT - 1)}…` : text;
}

function decodeSafely(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** What a recipe link shows: its own label, or the short host. */
export function linkText(link: { label?: string | null; url: string }): string {
	return link.label?.trim() || shortHost(link.url);
}

export type LinkCheck = { ok: true; url: string } | { ok: false; error: string };

/**
 * Checks a typed recipe link. A bare domain ("example.com/soup") gets
 * `https://` added; anything that isn't http(s) is refused.
 */
export function checkLinkUrl(input: string): LinkCheck {
	const text = input.trim();
	if (!text) return { ok: false, error: 'Add a web address.' };
	if (text.length > MENU_LIMITS.url) return { ok: false, error: 'That address is too long.' };
	const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
	const candidate = hasScheme ? text : `https://${text}`;
	let url: URL;
	try {
		url = new URL(candidate);
	} catch {
		return { ok: false, error: 'That doesn’t look like a web address.' };
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return { ok: false, error: 'Use a web address starting with https://.' };
	}
	if (!url.hostname.includes('.') && url.hostname !== 'localhost') {
		return { ok: false, error: 'That doesn’t look like a web address.' };
	}
	return { ok: true, url: url.href };
}

// --- Tags -------------------------------------------------------------------

export type TagAdd = { tags: string[]; error: string | null };

/** One tag as the server stores it: trimmed, single-spaced, lowercase. */
export function cleanTag(text: string): string {
	return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Adds typed text (which may hold several comma-separated tags) to `existing`.
 * Duplicates are skipped; over-long tags and anything past the 30-tag cap are
 * refused with a message, keeping the tags that did fit.
 */
export function addTags(existing: readonly string[], input: string): TagAdd {
	const tags = [...existing];
	let error: string | null = null;
	for (const part of input.split(',')) {
		const tag = cleanTag(part);
		if (!tag || tags.includes(tag)) continue;
		if (tag.length > MENU_LIMITS.tag) {
			error = `Keep each tag to ${MENU_LIMITS.tag} characters or fewer.`;
			continue;
		}
		if (tags.length >= MENU_LIMITS.tags) {
			error = `A dish can have up to ${MENU_LIMITS.tags} tags.`;
			break;
		}
		tags.push(tag);
	}
	return { tags, error };
}

/** Cleans a whole tag list: trimmed, lowercased, de-duplicated, at most 30. */
export function normalizeTagList(input: readonly string[]): string[] {
	const out: string[] = [];
	for (const item of input) {
		const tag = cleanTag(item);
		if (tag && tag.length <= MENU_LIMITS.tag && !out.includes(tag)) out.push(tag);
		if (out.length === MENU_LIMITS.tags) break;
	}
	return out;
}

// --- Lists ------------------------------------------------------------------

/** A copy of `list` with the item at `from` moved to `to`; out-of-range moves are no-ops. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const copy = [...list];
	if (from === to || from < 0 || to < 0 || from >= copy.length || to >= copy.length) return copy;
	const [item] = copy.splice(from, 1);
	copy.splice(to, 0, item);
	return copy;
}

/**
 * Arrow-key movement in a grid of radio options (`cols` per row), wrapping at
 * the ends like native radio groups. Returns the new index, or null for keys
 * that don't move.
 */
export function gridKeyMove(key: string, index: number, count: number, cols = 1): number | null {
	if (count <= 0) return null;
	switch (key) {
		case 'ArrowRight':
			return (index + 1) % count;
		case 'ArrowLeft':
			return (index - 1 + count) % count;
		case 'ArrowDown':
			return (index + cols) % count;
		case 'ArrowUp':
			return (index - cols + count * cols) % count;
		case 'Home':
			return 0;
		case 'End':
			return count - 1;
		default:
			return null;
	}
}
