import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { AUTH_STATE } from '../../playwright.config';

// A 1x1 lossless WebP: small enough to inline, real enough to decode.
const WEBP_1PX = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

/** A token that keeps this run's dishes apart from earlier runs on the same D1. */
const token = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type DishBody = { name: string; label?: string; tags?: string[]; steps?: string[] };

async function addDishViaApi(request: APIRequestContext, body: DishBody) {
	const res = await request.post('/api/dishes', { data: body });
	expect(res.status()).toBe(201);
	return (await res.json()) as { id: string; name: string };
}

async function search(page: Page, text: string) {
	await page.getByLabel('Search the menu').fill(text);
}

const grid = (page: Page) => page.getByRole('list', { name: 'Dishes' });
const card = (page: Page, name: string) => grid(page).getByRole('button', { name });

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('adds a dish with label, plate, tags, steps and a link, then reads it back', async ({
		page
	}) => {
		const name = `Pad thai ${token()}`;
		await page.goto('/');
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

		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();
		await search(page, name);
		const plateCard = card(page, name);
		await expect(plateCard).toBeVisible();
		await expect(plateCard.locator('svg[data-plate]')).toHaveAttribute('data-plate', 'sage-coupe');
	});

	test('edits a dish and gives it a cover photo', async ({ page }) => {
		const dish = await addDishViaApi(page.request, { name: `Congee ${token()}` });
		const renamed = `${dish.name} with ginger`;

		await page.goto('/');
		await search(page, dish.name);
		await card(page, dish.name).click();
		const sheet = page.getByRole('dialog', { name: dish.name });
		await sheet.getByRole('button', { name: 'Edit dish' }).click();

		const form = page.locator('form#dish-form');
		await form.getByLabel('Name', { exact: true }).fill(renamed);
		await form.getByLabel('Cover photo').setInputFiles({
			name: 'cover.webp',
			mimeType: 'image/webp',
			buffer: WEBP_1PX
		});
		await expect(form.getByText('Uploads when you save.')).toBeVisible();
		await page.getByRole('button', { name: 'Save changes' }).click();

		const updated = page.getByRole('dialog', { name: renamed });
		await expect(updated).toBeVisible();
		await expect(updated.getByRole('img', { name: `${renamed} on its plate` })).toBeVisible();

		const saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
		expect(saved.name).toBe(renamed);
		expect(saved.coverUrl).toMatch(/^\/api\/photos\//);
		const photo = await page.request.get(saved.coverUrl);
		expect(photo.ok()).toBe(true);
		expect(photo.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);
	});

	test('searches, filters by label and by ingredient tag', async ({ page }) => {
		const t = token();
		const label = `Spain ${t}`;
		await addDishViaApi(page.request, { name: `${t} Paella`, label, tags: ['saffron'] });
		await addDishViaApi(page.request, {
			name: `${t} Soup`,
			label: `Soups ${t}`,
			tags: [`leek ${t}`]
		});

		await page.goto('/');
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
		const dish = await addDishViaApi(page.request, { name: `Leftover rice ${token()}` });
		await page.goto('/');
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
});

for (const viewport of [
	{ width: 375, height: 812, columns: 2 },
	{ width: 1280, height: 800, columns: 3 }
]) {
	test(`menu fits ${viewport.width}x${viewport.height} without sideways scroll`, async ({
		browser
	}) => {
		const context = await browser.newContext({
			storageState: AUTH_STATE,
			viewport: { width: viewport.width, height: viewport.height }
		});
		const page = await context.newPage();
		await addDishViaApi(page.request, {
			name: `A rather long dish name for wrapping ${token()}`,
			label: 'Layout',
			tags: ['a-very-long-ingredient-tag-name']
		});
		await page.goto('/');

		const noOverflow = () =>
			page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
		await expect(grid(page)).toBeVisible();
		expect(await noOverflow()).toBe(true);

		const columns = await grid(page).evaluate(
			(el) => getComputedStyle(el).gridTemplateColumns.split(' ').length
		);
		expect(columns).toBe(viewport.columns);

		const add = page.getByRole('button', { name: 'Add dish', exact: true });
		expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);

		await add.click();
		const form = page.getByRole('dialog', { name: 'Add a dish' });
		await expect(form).toBeVisible();
		const box = (await form.boundingBox())!;
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
		expect(await noOverflow()).toBe(true);
		for (const radio of await form.getByRole('radio').all()) {
			expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
		await form.getByRole('button', { name: 'Close' }).click();
		await expect(form).toBeHidden();
		await context.close();
	});
}
