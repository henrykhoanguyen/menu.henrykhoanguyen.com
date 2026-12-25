import { expect, test } from '@playwright/test';
import { E2E_OWNER } from './fixtures';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('signed out', () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test('app pages redirect to the sign-in form', async ({ page }) => {
		for (const path of ['/', '/calendar', '/pick', '/settings']) {
			await page.goto(path);
			await expect(page).toHaveURL('/login');
		}
		await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
		for (const control of [
			page.getByLabel('Email'),
			page.getByLabel('Password'),
			page.getByRole('button', { name: 'Sign in' })
		]) {
			expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
	});

	test('a wrong password shows an error, the right one signs in', async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel('Email').fill(E2E_OWNER.email);
		await page.getByLabel('Password').fill('not-the-password');
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page.getByRole('alert')).toContainText("don't match");

		await page.getByLabel('Password').fill(E2E_OWNER.password);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('heading', { level: 1, name: 'Mynu' })).toBeVisible();
	});

	test('a bad invite link explains itself', async ({ page }) => {
		await page.goto(`/invite/${'x'.repeat(43)}`);
		await expect(page.getByRole('heading', { name: "This invite won't open" })).toBeVisible();
	});
});

test('an invite link creates a member who lands on the menu', async ({ page, browser }) => {
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Invite someone' }).click();
	const link = await page.getByLabel(/Send this link/).inputValue();
	expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);

	const guest = await browser.newContext({
		storageState: { cookies: [], origins: [] },
		viewport: { width: 390, height: 844 }
	});
	const guestPage = await guest.newPage();
	await guestPage.goto(link);
	await expect(
		guestPage.getByRole('heading', { name: `Join ${E2E_OWNER.householdName}` })
	).toBeVisible();
	await guestPage.getByLabel('Your name').fill('Sam');
	await guestPage.getByLabel('Email').fill(`sam-${Date.now()}@mynu.test`);
	await guestPage.getByLabel('Password').fill('sam-cooks-too');
	await guestPage.getByRole('button', { name: 'Join household' }).click();
	await expect(guestPage).toHaveURL('/');

	// The link worked once; a second visit is turned away.
	const again = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	const againPage = await again.newPage();
	await againPage.goto(link);
	await expect(againPage.getByRole('heading', { name: "This invite won't open" })).toBeVisible();
	await Promise.all([guest.close(), again.close()]);
});
