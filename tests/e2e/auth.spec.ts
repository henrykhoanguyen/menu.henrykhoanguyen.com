import { expect, test, type Route } from '@playwright/test';
import { E2E_OWNER } from './fixtures';
import { gotoReady, token } from './helpers';

test.describe('signed out', () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test('app pages redirect to the sign-in form', async ({ page }) => {
		for (const path of ['/', '/calendar', '/pick', '/settings', '/recap']) {
			await page.goto(path);
			await expect(page).toHaveURL('/login');
		}
		await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
		for (const control of [
			page.getByLabel('Email or username'),
			page.getByLabel('Password'),
			page.getByRole('button', { name: 'Sign in' })
		]) {
			expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
	});

	// No hydration wait on purpose: the form posts to a server action, so a tap
	// that lands before the page hydrates signs in the same way.
	test('a wrong password shows an error, the right one signs in', async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel('Email or username').fill(E2E_OWNER.email);
		await page.getByLabel('Password').fill('not-the-password');
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page.getByRole('alert')).toContainText("don't match");
		await expect(page).toHaveURL('/login');
		await expect(page.getByLabel('Email or username')).toHaveValue(E2E_OWNER.email);

		await page.getByLabel('Password').fill(E2E_OWNER.password);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();
	});

	test('signing in under an active service worker loads the menu with a full navigation', async ({
		page
	}) => {
		await gotoReady(page, '/login');
		// The worker claims the page once it activates.
		await page.waitForFunction(() => navigator.serviceWorker?.controller !== null);
		await page.evaluate(() => {
			(window as Window & { staleTab?: boolean }).staleTab = true;
		});

		await page.getByLabel('Email or username').fill(E2E_OWNER.email);
		await page.getByLabel('Password').fill(E2E_OWNER.password);
		const document = page.waitForResponse(
			(res) => res.request().resourceType() === 'document' && new URL(res.url()).pathname === '/'
		);
		await page.getByRole('button', { name: 'Sign in' }).click();
		expect((await document).headers()['cache-control']).toBe('private, no-store');
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();
		// A fresh document, not a client-side hop on the old page's state.
		expect(
			await page.evaluate(() => (window as Window & { staleTab?: boolean }).staleTab)
		).toBeUndefined();
	});

	test.describe('when the sign-in request fails', () => {
		// Routing can't see requests a service worker touches; keep it out of the way.
		test.use({ serviceWorkers: 'block' });

		const faults: [string, (route: Route) => Promise<void>][] = [
			['a server error', (route) => route.fulfill({ status: 500, body: 'Internal Error' })],
			['a dropped connection', (route) => route.abort('failed')]
		];
		for (const [label, fault] of faults) {
			test(`${label} shows an alert instead of leaving the form silent`, async ({ page }) => {
				await gotoReady(page, '/login');
				await page.route('**/login', (route) =>
					route.request().method() === 'POST' ? fault(route) : route.fallback()
				);
				await page.getByLabel('Email or username').fill(E2E_OWNER.email);
				await page.getByLabel('Password').fill(E2E_OWNER.password);
				await page.getByRole('button', { name: 'Sign in' }).click();
				await expect(page.getByRole('alert')).toContainText("Couldn't sign in right now");
				await expect(page).toHaveURL('/login');
				await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
				await expect(page.getByLabel('Email or username')).toHaveValue(E2E_OWNER.email);

				// Once the server is back, the next try clears the alert and signs in.
				await page.unroute('**/login');
				await page.getByRole('button', { name: 'Sign in' }).click();
				await expect(page).toHaveURL('/');
				await expect(page.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();
			});
		}
	});

	test.describe('without JavaScript', () => {
		test.use({ javaScriptEnabled: false });

		test('the sign-in form still works and never puts the password in the URL', async ({
			page
		}) => {
			await page.goto('/login');
			await page.getByLabel('Email or username').fill(E2E_OWNER.email);
			await page.getByLabel('Password').fill('still-not-it');
			await page.getByRole('button', { name: 'Sign in' }).click();
			await expect(page.getByRole('alert')).toContainText("don't match");
			expect(page.url()).not.toContain('still-not-it');

			await page.getByLabel('Password').fill(E2E_OWNER.password);
			await page.getByRole('button', { name: 'Sign in' }).click();
			await expect(page).toHaveURL('/');
			await expect(page.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();
		});
	});

	test('a bad invite link explains itself', async ({ page }) => {
		await page.goto(`/invite/${'x'.repeat(43)}`);
		await expect(page.getByRole('heading', { name: "This invite won't open" })).toBeVisible();
	});
});

test('an invite link creates a member who lands on the menu', async ({ page, browser }) => {
	await gotoReady(page, '/settings');
	await page.getByRole('button', { name: 'Invite someone' }).click();
	const link = await page.getByLabel(/Send this link/).inputValue();
	expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);

	const guest = await browser.newContext({
		storageState: { cookies: [], origins: [] },
		viewport: page.viewportSize()
	});
	const guestPage = await guest.newPage();
	await guestPage.goto(link);
	await expect(
		guestPage.getByRole('heading', { name: `Join ${E2E_OWNER.householdName}` })
	).toBeVisible();
	await guestPage.getByLabel('Your name').fill('Sam');
	await guestPage.getByLabel('Email or username').fill(`sam-${token()}@menu.test`);
	await guestPage.getByLabel('Password').fill('sam-cooks-too');
	await guestPage.getByRole('button', { name: 'Join household' }).click();
	await expect(guestPage).toHaveURL('/');
	await expect(guestPage.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();

	// The link worked once; a second visit is turned away.
	const again = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	const againPage = await again.newPage();
	await againPage.goto(link);
	await expect(againPage.getByRole('heading', { name: "This invite won't open" })).toBeVisible();
	await Promise.all([guest.close(), again.close()]);
});

test('an invite can be redeemed with a bare username, which then signs in', async ({
	page,
	browser
}) => {
	await gotoReady(page, '/settings');
	await page.getByRole('button', { name: 'Invite someone' }).click();
	const link = await page.getByLabel(/Send this link/).inputValue();

	const username = `homecook-${token()}`;
	const password = 'homecook-stirs-the-pot';
	const guest = await browser.newContext({
		storageState: { cookies: [], origins: [] },
		viewport: page.viewportSize()
	});
	const guestPage = await guest.newPage();
	await guestPage.goto(link);
	await guestPage.getByLabel('Your name').fill('Homecook');
	await guestPage.getByLabel('Email or username').fill(username);
	await guestPage.getByLabel('Password').fill(password);
	await guestPage.getByRole('button', { name: 'Join household' }).click();
	await expect(guestPage).toHaveURL('/');
	await guest.close();

	// A fresh browser signs in with the username, typed in any case.
	const again = await browser.newContext({
		storageState: { cookies: [], origins: [] },
		viewport: page.viewportSize()
	});
	const againPage = await again.newPage();
	await againPage.goto('/login');
	await againPage.getByLabel('Email or username').fill(username.toUpperCase());
	await againPage.getByLabel('Password').fill(password);
	await againPage.getByRole('button', { name: 'Sign in' }).click();
	await expect(againPage).toHaveURL('/');
	await expect(againPage.getByRole('heading', { level: 1, name: 'Menu' })).toBeVisible();
	await again.close();
});
