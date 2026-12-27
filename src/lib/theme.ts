// Theme definitions. The CSS custom properties in src/app.css are what the UI
// reads; these mirror them so code (theme-color meta, share cards) can use the
// same colors. theme.spec.ts keeps the two in sync.

export const THEME_IDS = ['warm', 'dark', 'bw'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = 'warm';
export const THEME_STORAGE_KEY = 'menu-theme';

export interface ThemeTokens {
	bg: string;
	surface: string;
	ink: string;
	muted: string;
	line: string;
	accent: string;
	'accent-ink': string;
	sage: string;
}

export interface Theme {
	id: ThemeId;
	label: string;
	scheme: 'light' | 'dark';
	tokens: ThemeTokens;
}

export const THEMES: Record<ThemeId, Theme> = {
	warm: {
		id: 'warm',
		label: 'Warm Ceramic',
		scheme: 'light',
		tokens: {
			bg: '#FBF7F0',
			surface: '#FFFDF9',
			ink: '#2B241E',
			muted: '#6F6358',
			line: '#E8DED1',
			accent: '#B35237',
			'accent-ink': '#FFFDF9',
			sage: '#7C9070'
		}
	},
	dark: {
		id: 'dark',
		label: 'Dark Kiln',
		scheme: 'dark',
		tokens: {
			bg: '#1B1815',
			surface: '#26221E',
			ink: '#F2ECE4',
			muted: '#B3A89C',
			line: '#3A342E',
			accent: '#D97859',
			'accent-ink': '#1B1815',
			sage: '#9CB08F'
		}
	},
	bw: {
		id: 'bw',
		label: 'Monochrome Editorial',
		scheme: 'light',
		tokens: {
			bg: '#FFFFFF',
			surface: '#F5F5F5',
			ink: '#111111',
			muted: '#555555',
			line: '#DDDDDD',
			accent: '#111111',
			'accent-ink': '#FFFFFF',
			sage: '#555555'
		}
	}
};

export function isThemeId(value: unknown): value is ThemeId {
	return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Applies a theme to the document and remembers it on this device. */
export function applyTheme(id: ThemeId): void {
	document.documentElement.dataset.theme = id;
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[id].tokens.bg);
	try {
		localStorage.setItem(THEME_STORAGE_KEY, id);
	} catch {
		// Private mode or storage disabled: the theme still applies for this visit.
	}
}

export function currentTheme(): ThemeId {
	const id = document.documentElement.dataset.theme;
	return isThemeId(id) ? id : DEFAULT_THEME;
}
