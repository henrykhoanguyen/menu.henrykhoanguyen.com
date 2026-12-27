// Layout helpers for the shareable PNG cards: sizes, text wrapping, which
// dishes make the menu card and what the download is called. Pure, so
// share-card.spec.ts covers them; the canvas drawing lives in
// $lib/client/share-card.ts.

/** A 4:5 portrait card, the shape most chat and photo apps show uncropped. */
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/** How many dishes fit the menu card's 2x3 grid. */
export const MENU_CARD_LIMIT = 6;

const ELLIPSIS = '…';

/**
 * Splits `text` into at most `maxLines` lines of at most `maxCharsPerLine`
 * characters, breaking at spaces. Words longer than a line are cut; text
 * that doesn't fit ends with an ellipsis.
 */
export function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
	const width = Math.max(1, Math.floor(maxCharsPerLine));
	const limit = Math.max(0, Math.floor(maxLines));
	const length = (s: string) => [...s].length;

	// Hard-break any word longer than a whole line.
	const words = text
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.flatMap((word) => {
			const chars = [...word];
			const parts: string[] = [];
			for (let i = 0; i < chars.length; i += width) parts.push(chars.slice(i, i + width).join(''));
			return parts;
		});

	const lines: string[] = [];
	for (const word of words) {
		const last = lines[lines.length - 1];
		if (last !== undefined && length(last) + 1 + length(word) <= width) {
			lines[lines.length - 1] = `${last} ${word}`;
		} else lines.push(word);
	}
	if (lines.length <= limit) return lines;

	const kept = lines.slice(0, limit);
	if (!limit) return kept;
	const chars = [...kept[limit - 1]];
	const cut =
		chars.length >= width
			? chars
					.slice(0, width - 1)
					.join('')
					.trimEnd()
			: chars.join('');
	kept[limit - 1] = `${cut}${ELLIPSIS}`;
	return kept;
}

/** The parts of a dish the menu card reads. */
export type MenuCardDish = {
	id: string;
	name: string;
	coverUrl: string | null;
	cookCount: number;
	lastCookedDate: string | null;
};

/**
 * Up to `limit` dishes for the menu card: dishes with a cover photo first,
 * then the most cooked, then the most recently cooked, then by name.
 */
export function selectMenuCardDishes<T extends MenuCardDish>(
	dishes: readonly T[],
	limit = MENU_CARD_LIMIT
): T[] {
	return [...dishes]
		.sort(
			(a, b) =>
				Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl)) ||
				b.cookCount - a.cookCount ||
				(b.lastCookedDate ?? '').localeCompare(a.lastCookedDate ?? '') ||
				a.name.localeCompare(b.name)
		)
		.slice(0, Math.max(0, limit));
}

/** A tidy file name: `menu-dish-sunday-roast.png`, `menu-menu-e2e-kitchen.png`. */
export function shareCardFilename(kind: 'dish' | 'menu', title: string): string {
	const slug = title
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60)
		.replace(/-+$/, '');
	return `menu-${kind}-${slug || kind}.png`;
}
