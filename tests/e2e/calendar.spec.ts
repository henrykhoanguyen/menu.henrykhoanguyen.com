import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('logs, finds in the diary, and removes a meal', async ({ page }) => {
	const note = `E2E noodles ${Date.now()}`;
	await page.goto('/calendar');
	await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: /Breakfast/ })).toBeVisible();

	await page.getByRole('button', { name: 'Log dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Log a meal' });
	await expect(sheet).toBeVisible();
	await expect(sheet.getByText('0 / 5 photos')).toBeVisible();
	await sheet.getByRole('textbox', { name: 'Note' }).fill(note);
	await sheet.getByRole('button', { name: 'Log dinner' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByText(note)).toBeVisible();

	await page.getByRole('button', { name: 'Diary', exact: true }).click();
	await expect(page).toHaveURL(/view=diary/);
	await expect(page.getByText(note)).toBeVisible();

	await page.getByRole('button', { name: 'Calendar', exact: true }).click();
	await expect(page).not.toHaveURL(/view=diary/);
	await expect(page.getByRole('region', { name: 'Month' })).toBeVisible();
	await page.getByRole('button', { name: `Delete ${note}` }).click();
	await page.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(page.getByText(note)).toBeHidden();
});

test('switches the week start and keeps day buttons thumb-sized', async ({ page }) => {
	await page.goto('/calendar');
	const month = page.getByRole('region', { name: 'Month' });
	const firstHeader = month.locator('abbr').first();

	await page.getByRole('button', { name: 'Start weeks on Sunday' }).click();
	await expect(firstHeader).toHaveAttribute('title', 'Sunday');
	await page.getByRole('button', { name: 'Start weeks on Monday' }).click();
	await expect(firstHeader).toHaveAttribute('title', 'Monday');

	const day = month.locator('button[data-date]').first();
	const box = await day.boundingBox();
	expect(box?.height).toBeGreaterThanOrEqual(40);
	expect(box?.width).toBeGreaterThanOrEqual(40);
});
