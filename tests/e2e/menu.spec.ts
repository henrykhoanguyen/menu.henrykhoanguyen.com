import { expect, test, type Page } from '@playwright/test';
import { addDish, gotoReady, isMobile, makePng, token } from './helpers';

async function search(page: Page, text: string) {
	await page.getByLabel('Search the menu').fill(text);
}

const grid = (page: Page) => page.getByRole('list', { name: 'Dishes' });
const card = (page: Page, name: string) => grid(page).getByRole('button', { name });

test('adds a dish with label, plate, tags, steps and a link, then reads it back', async ({
	page
}) => {
	const name = `Pad thai ${token()}`;
	await gotoReady(page, '/');
	await page.getByRole('button', { name: /^Add (dish|your first dish)$/ }).click();

	const form = page.getByRole('dialog', { name: 'Add a dish' });
	await expect(form).toBeVisible();
	await form.getByLabel('Name', { exact: true }).fill(name);
	await form.getByLabel('Label', { exact: true }).fill('Weeknight');

	const plate = form.getByRole('radio', { name: 'Sage Coupe' });
	await plate.click();
	await expect(plate).toHaveAttribute('aria-checked', 'true');
	await expect(form.getByRole('radio', { name: 'Linen Round' })).toHaveAttribute(
		'aria-checked',
		'false'
	);

	const tags = form.getByLabel('Ingredients', { exact: true });
	await tags.fill('Garlic, rice noodles');
	await tags.press('Enter');
	await tags.fill('lime');
	await form.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(form.getByText('3 / 30')).toBeVisible();
	await expect(form.getByRole('button', { name: 'Remove rice noodles' })).toBeVisible();

	await form.getByLabel('Step 1', { exact: true }).fill('Soak the noodles in warm water.');
	await form.getByRole('button', { name: 'Add step' }).click();
	await form.getByLabel('Step 2', { exact: true }).fill('Fry garlic, add noodles and sauce.');

	await form.getByRole('button', { name: 'Add link' }).click();
	const url = form.getByLabel('Link 1 address');
	await url.fill('javascript:alert(1)');
	await url.blur();
	await expect(form.getByText('Use a web address starting with https://.')).toBeVisible();
	await url.fill('www.example.com/pad-thai');

	await page.getByRole('button', { name: 'Save dish' }).click();
	await expect(form).toBeHidden();

	const sheet = page.getByRole('dialog', { name });
	await expect(sheet).toBeVisible();
	await expect(sheet.getByText('Weeknight')).toBeVisible();
	await expect(sheet.getByText('Not cooked yet')).toBeVisible();
	await expect(sheet.locator('ol > li p')).toHaveText([
		'Step 1: Soak the noodles in warm water.',
		'Step 2: Fry garlic, add noodles and sauce.'
	]);
	for (const tag of ['garlic', 'lime', 'rice noodles']) {
		await expect(sheet.getByRole('button', { name: `Show dishes with ${tag}` })).toBeVisible();
	}
	const link = sheet.getByRole('link', { name: /example\.com\/pad-thai/ });
	await expect(link).toHaveAttribute('href', 'https://www.example.com/pad-thai');
	await expect(link).toHaveAttribute('target', '_blank');
	await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

	// Escape closes the sheet and hands focus back to the page.
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	await search(page, name);
	const plateCard = card(page, name);
	await expect(plateCard).toBeVisible();
	await expect(plateCard.locator('svg[data-plate]')).toHaveAttribute('data-plate', 'sage-coupe');
});

test('edits a dish and uploads a real cover photo', async ({ page }) => {
	const dish = await addDish(page.request, { name: `Congee ${token()}` });
	const renamed = `${dish.name} with ginger`;

	await gotoReady(page, '/');
	await search(page, dish.name);
	await card(page, dish.name).click();
	const sheet = page.getByRole('dialog', { name: dish.name });
	await sheet.getByRole('button', { name: 'Edit dish' }).click();

	const form = page.locator('form#dish-form');
	await form.getByLabel('Name', { exact: true }).fill(renamed);
	// A real 640x480 PNG: the browser decodes it, shrinks it and re-encodes it.
	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});
	await expect(form.getByText('Uploads when you save.')).toBeVisible();
	await page.getByRole('button', { name: 'Save changes' }).click();

	const updated = page.getByRole('dialog', { name: renamed });
	await expect(updated).toBeVisible();
	const cover = updated.getByRole('img', { name: `${renamed} on its plate` });
	await expect(cover).toBeVisible();

	const saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
	expect(saved.name).toBe(renamed);
	expect(saved.coverUrl).toMatch(/^\/api\/photos\//);
	await expect(cover.locator('image[data-dish-photo]')).toHaveAttribute('href', saved.coverUrl);
	const photo = await page.request.get(saved.coverUrl);
	expect(photo.status()).toBe(200);
	expect(photo.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);
	// The stored photo decodes, shrunk no larger than the original.
	const decoded = await page.evaluate(async (url) => {
		const bitmap = await createImageBitmap(await (await fetch(url)).blob());
		return { width: bitmap.width, height: bitmap.height };
	}, saved.coverUrl);
	expect(decoded).toEqual({ width: 640, height: 480 });

	// The cover shows on the menu card too.
	await updated.getByRole('button', { name: 'Close' }).click();
	await search(page, renamed);
	await expect(card(page, renamed).locator('image[data-dish-photo]')).toHaveAttribute(
		'href',
		saved.coverUrl
	);
});

test('searches, filters by label and by ingredient tag', async ({ page }) => {
	const t = token();
	const label = `Spain ${t}`;
	await addDish(page.request, { name: `${t} Paella`, label, tags: ['saffron'] });
	await addDish(page.request, { name: `${t} Soup`, label: `Soups ${t}`, tags: [`leek ${t}`] });

	await gotoReady(page, '/');
	await search(page, t);
	await expect(card(page, `${t} Paella`)).toBeVisible();
	await expect(card(page, `${t} Soup`)).toBeVisible();
	await expect(grid(page).getByRole('listitem')).toHaveCount(2);

	const labels = page.getByRole('group', { name: 'Filter by label' });
	await labels.getByRole('button', { name: label }).click();
	await expect(grid(page).getByRole('listitem')).toHaveCount(1);
	await expect(card(page, `${t} Paella`)).toBeVisible();
	await labels.getByRole('button', { name: 'All', exact: true }).click();
	await expect(grid(page).getByRole('listitem')).toHaveCount(2);

	// Tapping an ingredient on a recipe shows every dish that uses it.
	await card(page, `${t} Soup`).click();
	await page
		.getByRole('dialog', { name: `${t} Soup` })
		.getByRole('button', { name: `Show dishes with leek ${t}` })
		.click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.getByLabel('Search the menu')).toHaveValue('');
	await expect(page.getByRole('button', { name: `Stop filtering by leek ${t}` })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(grid(page).getByRole('listitem')).toHaveCount(1);
	await expect(card(page, `${t} Soup`)).toBeVisible();

	await search(page, `nothing like ${t}`);
	await expect(page.getByRole('heading', { name: 'Nothing on the menu matches' })).toBeVisible();
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await expect(page.getByLabel('Search the menu')).toHaveValue('');
	await expect(card(page, `${t} Paella`)).toBeVisible();
});

test('deletes a dish after an inline confirmation', async ({ page }) => {
	const dish = await addDish(page.request, { name: `Leftover rice ${token()}` });
	await gotoReady(page, '/');
	await search(page, dish.name);
	await card(page, dish.name).click();

	const sheet = page.getByRole('dialog', { name: dish.name });
	await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(sheet.getByText(/off the menu\?/)).toBeVisible();
	await sheet.getByRole('button', { name: 'Keep it' }).click();
	await expect(sheet.getByText(/off the menu\?/)).toBeHidden();

	await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
	await sheet.getByRole('button', { name: 'Delete dish' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('heading', { name: 'Nothing on the menu matches' })).toBeVisible();
	expect((await page.request.get(`/api/dishes/${dish.id}`)).status()).toBe(404);
});

test('the menu grid and add-dish sheet fit the screen', async ({ page }, testInfo) => {
	await addDish(page.request, {
		name: `A rather long dish name for wrapping ${token()}`,
		label: 'Layout',
		tags: ['a-very-long-ingredient-tag-name']
	});
	await gotoReady(page, '/');
	const { width } = page.viewportSize()!;

	const noOverflow = () =>
		page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	await expect(grid(page)).toBeVisible();
	expect(await noOverflow()).toBe(true);

	const columns = await grid(page).evaluate(
		(el) => getComputedStyle(el).gridTemplateColumns.split(' ').length
	);
	expect(columns).toBe(isMobile(testInfo) ? 2 : 3);

	const add = page.getByRole('button', { name: 'Add dish', exact: true });
	expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);

	await add.click();
	const form = page.getByRole('dialog', { name: 'Add a dish' });
	await expect(form).toBeVisible();
	await expect(form).toHaveJSProperty('open', true);
	const box = (await form.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(width);
	expect(await noOverflow()).toBe(true);
	for (const radio of await form.getByRole('radio').all()) {
		expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
	// Focus moves into the sheet and comes back to the opener on close.
	expect(await form.evaluate((el) => el.contains(document.activeElement))).toBe(true);
	await page.keyboard.press('Escape');
	await expect(form).toBeHidden();
	await expect(add).toBeFocused();
});
