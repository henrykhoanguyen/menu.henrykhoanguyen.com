import { expect, test } from '@playwright/test';
import { gotoReady } from './helpers';

test('home page loads with the app shell', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveTitle('Mynu');
	await expect(page.getByRole('heading', { level: 1, name: 'Mynu' })).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'warm');
	await expect(page.getByRole('main')).toBeVisible();
});

test('bottom navigation is visible and reachable', async ({ page }) => {
	await gotoReady(page, '/');
	const { height } = page.viewportSize()!;
	const nav = page.getByRole('navigation', { name: 'Primary' });
	await expect(nav).toBeVisible();
	for (const label of ['Menu', 'Calendar', 'Pick', 'Settings']) {
		const link = nav.getByRole('link', { name: label });
		await expect(link).toBeVisible();
		const box = await link.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	const navBox = await nav.boundingBox();
	expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(height);

	await nav.getByRole('link', { name: 'Calendar' }).click();
	await expect(page).toHaveURL('/calendar');
	await expect(nav.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
});

test('PWA manifest, icons and service worker are served', async ({ page, request }) => {
	await page.goto('/');
	const href = await page.locator('link[rel="manifest"]').getAttribute('href');
	expect(href).toBeTruthy();
	const res = await request.get(new URL(href!, page.url()).href);
	expect(res.ok()).toBe(true);
	const manifest = await res.json();
	expect(manifest).toMatchObject({ name: 'Mynu', display: 'standalone', start_url: '/' });
	for (const icon of manifest.icons) {
		const file = await request.get(icon.src);
		expect(file.ok(), icon.src).toBe(true);
		expect(file.headers()['content-type'], icon.src).toContain(icon.type);
	}
	const sw = await request.get('/sw.js');
	expect(sw.ok()).toBe(true);
	expect(sw.headers()['content-type']).toMatch(/javascript/);

	const registered = await page.evaluate(async () => {
		const registration = await navigator.serviceWorker.ready;
		return registration.active?.scriptURL ?? null;
	});
	expect(registered).toMatch(/\/sw\.js$/);
});

test('the theme colour follows the saved theme from first paint', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('mynu-theme', 'dark'));
	await page.goto('/');
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1B1815');
});
