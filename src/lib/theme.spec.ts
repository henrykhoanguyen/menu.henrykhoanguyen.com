import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, THEME_IDS, THEMES, isThemeId, type ThemeId } from './theme';

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

/** Extracts the `--color-*` declarations from the `[data-theme='id']` block. */
function cssTokens(id: ThemeId): Record<string, string> {
	const block = css.match(new RegExp(`\\[data-theme='${id}'\\]\\s*\\{([^}]*)\\}`));
	if (!block) throw new Error(`no [data-theme='${id}'] block in app.css`);
	return Object.fromEntries(
		[...block[1].matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, k, v]) => [
			k,
			v.toUpperCase()
		])
	);
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

describe('themes', () => {
	it('defines warm, dark and bw with warm as the default', () => {
		expect(THEME_IDS).toEqual(['warm', 'dark', 'bw']);
		expect(Object.keys(THEMES)).toEqual([...THEME_IDS]);
		expect(DEFAULT_THEME).toBe('warm');
	});

	it('uses the specified palette', () => {
		expect(THEMES.warm.tokens).toMatchObject({
			bg: '#FBF7F0',
			surface: '#FFFDF9',
			ink: '#2B241E',
			accent: '#B35237',
			sage: '#7C9070'
		});
		expect(THEMES.dark.tokens).toMatchObject({
			bg: '#1B1815',
			surface: '#26221E',
			ink: '#F2ECE4',
			accent: '#D97859'
		});
		expect(THEMES.bw.tokens).toMatchObject({ bg: '#FFFFFF', surface: '#F5F5F5', ink: '#111111' });
	});

	it.each(THEME_IDS)('%s tokens match app.css', (id) => {
		expect(cssTokens(id)).toEqual(THEMES[id].tokens);
	});

	it.each(THEME_IDS)('%s text is readable on bg and surface (WCAG AA)', (id) => {
		const { ink, muted, bg, surface } = THEMES[id].tokens;
		for (const ground of [bg, surface]) {
			expect(contrast(ink, ground)).toBeGreaterThanOrEqual(7);
			expect(contrast(muted, ground)).toBeGreaterThanOrEqual(4.5);
		}
	});

	// Accent carries small text (button labels, the active tab, inline links),
	// so it needs the full 4.5:1, not the large-text 3:1.
	it.each(THEME_IDS)('%s accent buttons and accent text are readable (WCAG AA)', (id) => {
		const { accent, 'accent-ink': accentInk, bg, surface } = THEMES[id].tokens;
		expect(contrast(accent, accentInk)).toBeGreaterThanOrEqual(4.5);
		for (const ground of [bg, surface]) {
			expect(contrast(accent, ground)).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('the manifest colors match the default background', () => {
		const manifest = JSON.parse(
			readFileSync(new URL('../../static/manifest.webmanifest', import.meta.url), 'utf8')
		);
		expect(manifest.theme_color).toBe(THEMES[DEFAULT_THEME].tokens.bg);
		expect(manifest.background_color).toBe(THEMES[DEFAULT_THEME].tokens.bg);
	});

	it('the pre-paint script in app.html uses each theme background for theme-color', () => {
		const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
		for (const id of THEME_IDS) {
			expect(html).toContain(`${id}: '${THEMES[id].tokens.bg}'`);
		}
	});

	it('isThemeId rejects unknown values', () => {
		expect(isThemeId('dark')).toBe(true);
		expect(isThemeId('neon')).toBe(false);
		expect(isThemeId(undefined)).toBe(false);
	});
});
