import { expect, test, type Page } from '@playwright/test';
import { addDish, gotoReady, isMobile } from './helpers';

// Layout, accessibility and runtime hygiene on every app page, in every theme,
// at the project's viewport (390x844 phone or 1280x800 desktop).

const PAGES = [
	{ path: '/', h1: 'Mynu' },
	{ path: '/calendar', h1: 'Calendar' },
	{ path: '/calendar?view=diary', h1: 'Calendar' },
	{ path: '/pick', h1: 'What to cook' },
	{ path: '/settings', h1: 'Settings' },
	{ path: '/recap', h1: 'Year at the Table' }
];
const THEMES = ['warm', 'dark', 'bw'] as const;

/** Collects console errors, uncaught exceptions and failed responses. */
function watch(page: Page) {
	const problems: string[] = [];
	page.on('console', (msg) => {
		if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
	});
	page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
	page.on('response', (res) => {
		if (res.status() >= 400) problems.push(`HTTP ${res.status()} ${res.url()}`);
	});
	return problems;
}

/** Visible interactive controls shorter than 44px, as readable descriptions. */
function smallControls(page: Page) {
	return page.evaluate(() => {
		const selector = [
			'main a[href]',
			'main button',
			'main select',
			'main textarea',
			'main input:not([type="radio"]):not([type="checkbox"]):not([type="file"])',
			'main label:has(> input[type="radio"])',
			'nav a[href]'
		].join(',');
		return [...document.querySelectorAll<HTMLElement>(selector)]
			.filter((el) => {
				const box = el.getBoundingClientRect();
				const style = getComputedStyle(el);
				if (!box.width || !box.height || style.visibility === 'hidden') return false;
				// Visually hidden helpers (sr-only) are not tap targets.
				return box.width > 1 && box.height > 1 && box.height < 44;
			})
			.map((el) => {
				const box = el.getBoundingClientRect();
				const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40);
				return `${el.tagName.toLowerCase()} "${name}" ${Math.round(box.width)}x${Math.round(box.height)}`;
			});
	});
}

test.beforeAll(async ({ request }) => {
	// A few dishes so the menu, picker and sheets have something to show.
	await addDish(request, { name: 'Audit laksa', label: 'Weekend', tags: ['coconut'] });
	await addDish(request, { name: 'Audit congee with ginger and spring onions', label: 'Comfort' });
});

for (const theme of THEMES) {
	test(`${theme} theme: pages fit, have one h1 and run cleanly`, async ({ page }, testInfo) => {
		await page.addInitScript((id) => localStorage.setItem('mynu-theme', id), theme);
		const problems = watch(page);

		for (const { path, h1 } of PAGES) {
			await gotoReady(page, path);
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
			await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible();
			await expect(page.locator('h1:visible'), path).toHaveCount(1);
			await expect(page.getByRole('main')).toHaveCount(1);
			await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();

			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);

			if (isMobile(testInfo)) {
				expect(await smallControls(page), `${path} has small tap targets`).toEqual([]);
			}

			// Scrolled to the bottom, the last content clears the fixed bottom nav.
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			const clearance = await page.evaluate(() => {
				const nav = document.querySelector('nav[aria-label="Primary"]')!.getBoundingClientRect();
				const items = [...document.querySelectorAll('main *')].filter((el) => {
					const box = el.getBoundingClientRect();
					return box.height > 0 && getComputedStyle(el).position !== 'fixed';
				});
				const bottom = Math.max(...items.map((el) => el.getBoundingClientRect().bottom));
				return nav.top - bottom;
			});
			expect(clearance, `${path} content hides behind the nav`).toBeGreaterThanOrEqual(0);
		}

		expect(problems).toEqual([]);
	});
}

test('keyboard focus is always visible', async ({ page }) => {
	for (const theme of THEMES) {
		await page.addInitScript((id) => localStorage.setItem('mynu-theme', id), theme);
		for (const path of ['/', '/settings']) {
			await gotoReady(page, path);
			let visited = 0;
			for (let i = 0; i < 14; i++) {
				await page.keyboard.press('Tab');
				const ring = await page.evaluate(() => {
					let el = document.activeElement as HTMLElement | null;
					if (!el || el === document.body) return 'body';
					// Visually hidden radios show their ring on the wrapping label.
					if (el.matches('input[type="radio"]') && el.closest('label')) el = el.closest('label')!;
					const style = getComputedStyle(el);
					return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
						? 'ring'
						: `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
				});
				// Focus wrapped past the last control on the page back to the browser.
				if (ring === 'body' && visited > 0) break;
				visited++;
				expect(ring, `${theme} ${path} tab ${i + 1}`).toBe('ring');
			}
			expect(visited, `${theme} ${path} had focusable controls`).toBeGreaterThanOrEqual(8);
		}
	}
});

test('sheets are modal dialogs that close on Escape and restore focus', async ({ page }) => {
	await gotoReady(page, '/');
	await page.getByLabel('Search the menu').fill('Audit laksa');
	const opener = page
		.getByRole('list', { name: 'Dishes' })
		.getByRole('button', { name: 'Audit laksa' })
		.first();
	await opener.focus();
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', { name: 'Audit laksa' });
	await expect(sheet).toBeVisible();
	expect(await sheet.evaluate((el) => el.matches(':modal'))).toBe(true);
	expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
	// The page behind holds still.
	expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden');

	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(opener).toBeFocused();
	await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('');

	await gotoReady(page, '/calendar');
	const log = page.getByRole('button', { name: 'Log breakfast' });
	await log.focus();
	await page.keyboard.press('Enter');
	const logSheet = page.getByRole('dialog', { name: 'Log a meal' });
	await expect(logSheet).toBeVisible();
	expect(await logSheet.evaluate((el) => el.matches(':modal'))).toBe(true);
	await page.keyboard.press('Escape');
	await expect(logSheet).toBeHidden();
	await expect(log).toBeFocused();
});

test('pages fit a 375px phone without sideways scroll', async ({ page }, testInfo) => {
	test.skip(!isMobile(testInfo), 'phone-only width');
	await page.setViewportSize({ width: 375, height: 812 });
	for (const { path } of PAGES) {
		await gotoReady(page, path);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, path).toBeLessThanOrEqual(0);
		expect(await smallControls(page), path).toEqual([]);
	}
});
