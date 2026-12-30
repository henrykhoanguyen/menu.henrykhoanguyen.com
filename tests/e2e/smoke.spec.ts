import { expect, test } from '@playwright/test';
import { gotoReady } from './helpers';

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

test('pages carry the Content Security Policy with a nonce', async ({ request }) => {
	const policy = (await request.get('/')).headers()['content-security-policy'];
	expect(policy).toMatch(/script-src [^;]*'nonce-/);
	expect(policy).toContain("frame-ancestors 'none'");
	expect(policy).not.toMatch(/cdn\.jsdelivr\.net(?!\/npm\/onnxruntime-web@)/);
});

test('PWA manifest, icons and service worker are served', async ({ page, request }) => {
	await page.goto('/');
	const href = await page.locator('link[rel="manifest"]').getAttribute('href');
	expect(href).toBeTruthy();
	const res = await request.get(new URL(href!, page.url()).href);
	expect(res.ok()).toBe(true);
	const manifest = await res.json();
	expect(manifest).toMatchObject({ name: 'Menu', display: 'standalone', start_url: '/' });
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
