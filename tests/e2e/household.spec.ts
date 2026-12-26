import { expect, test } from '@playwright/test';
import { DESKTOP, MOBILE } from '../../playwright.config';
import { E2E_OWNER } from './fixtures';
import { gotoReady, token } from './helpers';

// These change settings the whole household shares, so they run one at a time
// (in their own project) and put everything back afterwards.
test.describe.configure({ mode: 'serial' });

for (const [device, viewport] of [
	['phone', MOBILE],
	['desktop', DESKTOP]
] as const) {
	test.describe(`on a ${device}`, () => {
		test.use({ viewport, isMobile: device === 'phone', hasTouch: device === 'phone' });

		test('lists members and keeps a rename across reloads', async ({ page, request }) => {
			await gotoReady(page, '/settings');
			const members = page.getByRole('list', { name: 'Members' });
			await expect(members).toBeVisible();
			const owner = members.getByRole('listitem').filter({ hasText: E2E_OWNER.name });
			await expect(owner).toContainText('Owner');

			// Keep the original name as a prefix so other specs still recognise it.
			const renamed = `${E2E_OWNER.householdName} ${token()}`;
			try {
				await page.getByRole('button', { name: 'Rename' }).click();
				await page.getByLabel('Household name').fill(renamed);
				await page.getByRole('button', { name: 'Save name' }).click();
				await expect(page.getByTestId('household-name')).toHaveText(renamed);
				await page.reload();
				await expect(page.getByTestId('household-name')).toHaveText(renamed);
			} finally {
				const res = await request.patch('/api/household', {
					data: { name: E2E_OWNER.householdName }
				});
				expect(res.ok()).toBe(true);
			}
		});

		test('keeps the week start and theme across reloads', async ({ page, request }) => {
			const original = (await (await request.get('/api/household')).json()).weekStart as string;
			const [next, nextLabel] = original === 'sun' ? ['mon', 'Monday'] : ['sun', 'Sunday'];
			await gotoReady(page, '/settings');
			const week = page.getByRole('group', { name: 'Calendar week starts on' });
			try {
				await week.getByRole('button', { name: nextLabel }).click();
				await expect(week.getByRole('button', { name: nextLabel })).toHaveAttribute(
					'aria-pressed',
					'true'
				);
				await expect
					.poll(async () => (await (await request.get('/api/household')).json()).weekStart)
					.toBe(next);
				await page.reload();
				await expect(week.getByRole('button', { name: nextLabel })).toHaveAttribute(
					'aria-pressed',
					'true'
				);
			} finally {
				await request.patch('/api/household', { data: { weekStart: original } });
			}

			for (const [label, id] of [
				['Dark Kiln', 'dark'],
				['Monochrome Editorial', 'bw'],
				['Warm Ceramic', 'warm']
			] as const) {
				await page.getByText(label, { exact: true }).click();
				await expect(page.locator('html')).toHaveAttribute('data-theme', id);
				await page.reload();
				await expect(page.locator('html')).toHaveAttribute('data-theme', id);
				await expect(page.getByRole('radio', { name: label })).toBeChecked();
			}

			await page.getByRole('link', { name: /View your year at the table/ }).click();
			await expect(page).toHaveURL(/\/recap$/);
			await expect(
				page.getByRole('heading', { level: 1, name: 'Year at the Table' })
			).toBeVisible();
		});

		test('the calendar switches its week start', async ({ page, request }) => {
			const original = (await (await request.get('/api/household')).json()).weekStart as string;
			await gotoReady(page, '/calendar');
			const firstHeader = page.getByRole('region', { name: 'Month' }).locator('abbr').first();
			try {
				await page.getByRole('button', { name: 'Start weeks on Sunday' }).click();
				await expect(firstHeader).toHaveAttribute('title', 'Sunday');
				await page.getByRole('button', { name: 'Start weeks on Monday' }).click();
				await expect(firstHeader).toHaveAttribute('title', 'Monday');
			} finally {
				await request.patch('/api/household', { data: { weekStart: original } });
			}
		});
	});
}
