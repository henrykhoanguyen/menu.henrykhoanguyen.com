import { expect, test, type Page } from '@playwright/test';
import { addDish, gotoReady, localDate, makePng, token } from './helpers';

const month = (page: Page) => page.getByRole('region', { name: 'Month' });

async function pickDay(page: Page, date: string) {
	const day = month(page).locator(`button[data-date="${date}"]`);
	if (!(await day.count())) await page.getByRole('button', { name: /^Next month/ }).click();
	await day.first().click();
}

test('logs a note-only meal, repeats it, finds it in the diary, and removes it', async ({
	page
}) => {
	const note = `E2E noodles ${token()}`;
	await gotoReady(page, '/calendar');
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

	// Repeating it plans a copy for tomorrow and leaves today's as it is.
	await page.getByRole('button', { name: `Repeat ${note}` }).click();
	await page
		.getByRole('form', { name: `Repeat ${note}` })
		.getByRole('button', { name: 'Tomorrow' })
		.click();
	await expect(page.getByText('Copied to tomorrow, dinner')).toBeVisible();
	const tomorrow = localDate(1);
	const planned = await (
		await page.request.get(`/api/meals?from=${tomorrow}&to=${tomorrow}`)
	).json();
	const copies = planned.meals.filter((meal: { note: string | null }) => meal.note === note);
	expect(copies).toHaveLength(1);
	await page.request.delete(`/api/meals/${copies[0].id}`);

	await page.getByRole('button', { name: 'Diary', exact: true }).click();
	await expect(page).toHaveURL(/view=diary/);
	await expect(page.getByText(note)).toBeVisible();

	await page.getByRole('button', { name: 'Calendar', exact: true }).click();
	await expect(page).not.toHaveURL(/view=diary/);
	await expect(month(page)).toBeVisible();
	await page.getByRole('button', { name: `Delete ${note}` }).click();
	await page.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(page.getByText(note)).toBeHidden();
});

test('logs a dish with a photo, plans it ahead, and stamps the cook count', async ({ page }) => {
	const today = localDate();
	const tomorrow = localDate(1);
	const dish = await addDish(page.request, { name: `${token()} Dumplings`, label: 'Weekend' });
	const created: string[] = [];

	try {
		await gotoReady(page, '/calendar');
		await page.getByRole('button', { name: 'Log dinner' }).click();
		const sheet = page.getByRole('dialog', { name: 'Log a meal' });
		await expect(sheet.getByLabel('Date')).toHaveValue(today);
		await sheet.getByRole('searchbox', { name: 'Search dishes' }).fill(dish.name);
		await sheet.getByText(dish.name, { exact: true }).click();
		await expect(sheet.getByRole('radio', { name: dish.name })).toBeChecked();

		await sheet.locator('input[type="file"]').setInputFiles({
			name: 'dinner.png',
			mimeType: 'image/png',
			buffer: makePng(800, 600)
		});
		await expect(sheet.getByText('1 / 5 photos')).toBeVisible();
		await expect(sheet.getByRole('img', { name: /New photo 1/ })).toBeVisible();
		await sheet.getByRole('button', { name: 'Log dinner' }).click();
		await expect(sheet).toBeHidden();

		// The meal shows on today's dinner slot with its uploaded photo.
		const dinner = page.getByRole('listitem').filter({ has: page.locator('#slot-dinner') });
		await expect(dinner.getByText(dish.name)).toBeVisible();
		const photo = dinner.getByRole('img', { name: `Photo 1 of ${dish.name}` });
		await expect(photo).toBeVisible();
		await expect
			.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
			.toBeGreaterThan(0);
		const photoUrl = await photo.getAttribute('src');
		const served = await page.request.get(photoUrl!);
		expect(served.status()).toBe(200);
		expect(served.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);

		// Plan the same dish for tomorrow's lunch.
		await pickDay(page, tomorrow);
		await expect(page.getByText('Planned ahead')).toBeVisible();
		await page.getByRole('button', { name: 'Log lunch' }).click();
		const plan = page.getByRole('dialog', { name: 'Log a meal' });
		await expect(plan.getByLabel('Date')).toHaveValue(tomorrow);
		await plan.getByRole('searchbox', { name: 'Search dishes' }).fill(dish.name);
		await plan.getByText(dish.name, { exact: true }).click();
		await plan.getByRole('button', { name: 'Log lunch' }).click();
		await expect(plan).toBeHidden();
		await expect(
			page.getByRole('listitem').filter({ has: page.locator('#slot-lunch') })
		).toContainText(dish.name);
		await expect(month(page).locator(`button[data-date="${tomorrow}"]`)).toHaveAttribute(
			'aria-label',
			/\d+ meals?/
		);

		// Today's eaten meal appears in the diary (tomorrow's plan stays on the calendar).
		await page.getByRole('button', { name: 'Diary', exact: true }).click();
		await expect(page).toHaveURL(/view=diary/);
		const entries = page.locator('article[data-meal-id]').filter({ hasText: dish.name });
		await expect(entries).toHaveCount(1);
		await expect(page.getByText('Today', { exact: true }).first()).toBeVisible();

		const history = await (
			await page.request.get(`/api/meals?from=${today}&to=${tomorrow}`)
		).json();
		for (const meal of history.meals) if (meal.dish?.id === dish.id) created.push(meal.id);
		expect(created).toHaveLength(2);

		// The recipe carries the cook count and the date stamp.
		const saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
		expect(saved.cookCount).toBe(2);
		expect(saved.lastCookedDate).toBe(tomorrow);
		await gotoReady(page, '/');
		await page.getByLabel('Search the menu').fill(dish.name);
		await page
			.getByRole('list', { name: 'Dishes' })
			.getByRole('button', { name: dish.name })
			.click();
		await expect(page.getByRole('dialog', { name: dish.name })).toContainText(
			/Cooked 2 times · Last /
		);
	} finally {
		for (const id of created) await page.request.delete(`/api/meals/${id}`);
	}
});
