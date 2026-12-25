import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('home page loads with the app shell', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveTitle('Mynu');
	await expect(page.getByRole('heading', { level: 1, name: 'Mynu' })).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'warm');
});

test('bottom navigation is visible and reachable at 390x844', async ({ page }) => {
	await page.goto('/');
	const nav = page.getByRole('navigation', { name: 'Primary' });
	await expect(nav).toBeVisible();
	for (const label of ['Menu', 'Calendar', 'Pick', 'Settings']) {
		const link = nav.getByRole('link', { name: label });
		await expect(link).toBeVisible();
		const box = await link.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	const navBox = await nav.boundingBox();
	expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(844);

	await nav.getByRole('link', { name: 'Calendar' }).click();
	await expect(page).toHaveURL('/calendar');
	await expect(nav.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
});

test('PWA manifest is linked and served', async ({ page, request }) => {
	await page.goto('/');
	const href = await page.locator('link[rel="manifest"]').getAttribute('href');
	expect(href).toBeTruthy();
	const res = await request.get(new URL(href!, page.url()).href);
	expect(res.ok()).toBe(true);
	const manifest = await res.json();
	expect(manifest).toMatchObject({ name: 'Mynu', display: 'standalone', start_url: '/' });
	for (const icon of manifest.icons) {
		expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
	}
});

test('theme choice persists across reloads', async ({ page }) => {
	await page.goto('/settings');
	await page.getByText('Dark Kiln').click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
