import { expect, test, type Page } from '@playwright/test';
import { gotoReady, makePng, token } from './helpers';

// The recipe and photo services are stubbed, so these run offline and fast.

const imageUrl = (i: number) =>
	`/api/recipes/image?url=${encodeURIComponent(`https://www.themealdb.com/images/${i}.jpg`)}`;

/** Stubs recipe search (10 results for any real query), detail and the image proxy. */
async function stubRecipes(page: Page, name: string) {
	await page.route(/\/api\/recipes\/search\?/, (route) => {
		const query = new URL(route.request().url()).searchParams.get('q') ?? '';
		if (query.trim().length < 2) {
			return route.fulfill({
				json: { query, items: [], suggestions: ['Pho', 'Chicken Adobo', 'Ramen'] }
			});
		}
		const items = Array.from({ length: 10 }, (_, i) => ({
			id: `mealdb:${100 + i}`,
			source: 'mealdb',
			name: i === 2 ? name : `Chicken dish ${i}`,
			category: 'Chicken',
			cuisine: 'Filipino',
			// Every other result has no photo and shows an empty plate.
			proxyImageUrl: i % 2 === 0 ? imageUrl(i) : null
		}));
		return route.fulfill({ json: { query, items, suggestions: [name, 'Chicken Adobo'] } });
	});
	await page.route(/\/api\/recipes\/detail\?/, (route) =>
		route.fulfill({
			json: {
				id: 'mealdb:102',
				source: 'mealdb',
				name,
				label: 'Filipino',
				ingredients: ['chicken thighs', 'garlic', 'soy sauce'],
				ingredientLines: ['1kg chicken thighs', '6 cloves garlic', '120ml soy sauce'],
				notes: '',
				steps: ['Marinate the chicken.', 'Simmer in vinegar and soy.'],
				links: [{ url: 'https://www.themealdb.com/meal/102', label: 'TheMealDB' }],
				proxyImageUrl: imageUrl(2)
			}
		})
	);
	await page.route(/\/api\/recipes\/image\?/, (route) =>
		route.fulfill({ contentType: 'image/png', body: makePng(400, 300) })
	);
}

async function openAddDish(page: Page) {
	await gotoReady(page, '/');
	await page.getByRole('button', { name: /^Add (dish|your first dish)$/ }).click();
	const form = page.getByRole('dialog', { name: 'Add a dish' });
	await expect(form).toBeVisible();
	return form;
}

test('fills a new dish from a recipe search, then saves it edited', async ({ page }) => {
	const name = `Chicken adobo ${token()}`;
	const edited = `${name} for Sunday`;
	await stubRecipes(page, name);
	const form = await openAddDish(page);

	// Suggestions appear on focus; tapping one searches for it.
	const search = form.getByRole('combobox', { name: 'Find a recipe' });
	await search.focus();
	const suggestions = form.getByRole('group', { name: 'Suggested dishes' });
	await suggestions.getByRole('button', { name: 'Chicken Adobo' }).click();
	await expect(search).toHaveValue('Chicken Adobo');

	// Ten results in a list that shows five at a time and scrolls for the rest.
	const listbox = form.getByRole('listbox', { name: 'Recipes' });
	await expect(listbox.getByRole('option')).toHaveCount(10);
	await expect(search).toHaveAttribute('aria-expanded', 'true');
	const box = await listbox.evaluate((el) => ({
		scrollHeight: el.scrollHeight,
		clientHeight: el.clientHeight,
		row: el.querySelector('[role="option"]')!.getBoundingClientRect().height
	}));
	expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
	expect(box.clientHeight / box.row).toBeCloseTo(5, 1);
	await expect(listbox.getByRole('option').first().locator('img')).toHaveAttribute(
		'loading',
		'lazy'
	);
	await expect(listbox.getByRole('option').nth(1).locator('img')).toHaveCount(0);

	// Arrow keys move through the results; Enter picks one.
	await search.press('ArrowDown');
	await search.press('ArrowDown');
	await search.press('ArrowDown');
	const third = listbox.getByRole('option', { name });
	await expect(third).toHaveAttribute('aria-selected', 'true');
	await expect(search).toHaveAttribute('aria-activedescendant', (await third.getAttribute('id'))!);
	await search.press('Enter');
	await expect(listbox).toBeHidden();

	// Every field is filled in, and the recipe's photo is on the plate.
	const nameField = form.getByLabel('Name', { exact: true });
	await expect(nameField).toHaveValue(name);
	await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Filipino');
	for (const tag of ['chicken thighs', 'garlic', 'soy sauce']) {
		await expect(form.getByRole('button', { name: `Remove ${tag}` })).toBeVisible();
	}
	await expect(form.getByLabel('Notes')).toHaveValue(
		'Ingredients:\n- 1kg chicken thighs\n- 6 cloves garlic\n- 120ml soy sauce'
	);
	await expect(form.getByLabel('Step 1', { exact: true })).toHaveValue('Marinate the chicken.');
	await expect(form.getByLabel('Step 2', { exact: true })).toHaveValue(
		'Simmer in vinegar and soy.'
	);
	await expect(form.getByLabel('Link 1 address')).toHaveValue('https://www.themealdb.com/meal/102');
	await expect(form.getByText(`Filled in from ${name}.`)).toBeVisible();
	await expect(form.locator('image[data-dish-photo]').first()).toHaveAttribute('href', /^blob:/);
	await expect(form.getByText('Uploads when you save.')).toBeVisible();

	// The fetched photo can be re-framed straight away.
	await form.getByRole('button', { name: 'Adjust crop' }).click();
	const cropper = page.getByRole('dialog', { name: 'Frame it on the plate' });
	await expect(cropper.locator('image[data-crop-photo]')).toBeAttached();
	await cropper.getByRole('button', { name: 'Cancel' }).click();
	await expect(cropper).toBeHidden();

	await nameField.fill(edited);
	await form.getByLabel('Step 2', { exact: true }).fill('Simmer until glossy.');
	await page.getByRole('button', { name: 'Save dish' }).click();
	await expect(form).toBeHidden();

	const sheet = page.getByRole('dialog', { name: edited });
	await expect(sheet).toBeVisible();
	await expect(sheet.locator('ol > li p')).toHaveText([
		'Step 1: Marinate the chicken.',
		'Step 2: Simmer until glossy.'
	]);
	await expect(sheet.getByRole('img', { name: `${edited} on its plate` })).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Show dishes with garlic' })).toBeVisible();
});

test('reads the photos only when asked, once per set of photos', async ({ page }) => {
	const name = `Garlic noodles ${token()}`;
	const bodies: Array<{ images: string[] }> = [];
	await page.route('**/api/dishes/infer', (route) => {
		bodies.push(route.request().postDataJSON());
		return route.fulfill({
			json: {
				name,
				label: 'Dinner',
				ingredients: ['egg noodles', 'garlic', 'butter'],
				ingredientLines: ['250g egg noodles', '8 cloves garlic', '3 tbsp butter'],
				steps: ['Boil the noodles.', 'Toss with garlic butter.']
			}
		});
	});
	const form = await openAddDish(page);
	const nameField = form.getByLabel('Name', { exact: true });
	await nameField.fill('My own name');
	await expect(form.getByRole('button', { name: /^Fill from photos?$/ })).toHaveCount(0);

	// Picking and framing a photo never sends it.
	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});
	const cropper = page.getByRole('dialog', { name: 'Frame it on the plate' });
	await expect(cropper).toBeVisible();
	expect(bodies).toHaveLength(0);
	await cropper.getByRole('button', { name: 'Use photo' }).click();
	await expect(cropper).toBeHidden();
	await expect(form.getByText('Uploads when you save.')).toBeVisible();
	const fill = form.getByRole('button', { name: 'Fill from photo', exact: true });
	await expect(fill).toBeEnabled();
	expect(bodies).toHaveLength(0);

	await fill.click();
	const done = form.getByRole('button', { name: 'Filled from these photos' });
	await expect(done).toBeDisabled();
	expect(bodies).toHaveLength(1);
	expect(bodies[0].images).toHaveLength(1);
	expect(bodies[0].images[0]).toMatch(/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/);

	await expect(nameField).toHaveValue(name);
	await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Dinner');
	await expect(form.getByRole('button', { name: 'Remove egg noodles' })).toBeVisible();
	await expect(form.getByLabel('Notes')).toHaveValue(
		'Ingredients:\n- 250g egg noodles\n- 8 cloves garlic\n- 3 tbsp butter'
	);
	await expect(form.getByLabel('Step 2', { exact: true })).toHaveValue('Toss with garlic butter.');
	await done.click({ force: true });
	expect(bodies).toHaveLength(1);

	// Undo puts back what was there; the photo stays.
	await form.getByRole('button', { name: 'Undo' }).click();
	await expect(nameField).toHaveValue('My own name');
	await expect(form.getByRole('button', { name: 'Remove egg noodles' })).toHaveCount(0);
	await expect(form.getByLabel('Notes')).toHaveValue('');
	await expect(form.getByText('Uploads when you save.')).toBeVisible();

	// Asking again reads them again; a new photo makes the set new.
	await fill.click();
	await expect(done).toBeDisabled();
	expect(bodies).toHaveLength(2);
	await form.locator('input[type="file"][multiple]').setInputFiles({
		name: 'step.png',
		mimeType: 'image/png',
		buffer: makePng(320, 240)
	});
	await expect(form.getByRole('button', { name: 'Fill from photos', exact: true })).toBeEnabled();
	expect(bodies).toHaveLength(2);

	await form.getByLabel('Step 1', { exact: true }).fill('Boil the noodles for 4 minutes.');
	await page.getByRole('button', { name: 'Save dish' }).click();
	await expect(form).toBeHidden();
	const sheet = page.getByRole('dialog', { name });
	await expect(sheet).toBeVisible();
	await expect(sheet.locator('ol > li p')).toHaveText([
		'Step 1: Boil the noodles for 4 minutes.',
		'Step 2: Toss with garlic butter.'
	]);
	await expect(sheet.getByRole('img', { name: `${name} on its plate` })).toBeVisible();
});

test('imports a recipe from a link, falling back to its pasted caption', async ({ page }) => {
	const name = `Lemon dal ${token()}`;
	const url = 'https://www.instagram.com/reel/abc/';
	const bodies: unknown[] = [];
	await page.route('**/api/recipes/import', (route) => {
		const body = route.request().postDataJSON();
		bodies.push(body);
		return route.fulfill({
			json: body.url
				? { ok: false, needsCaption: true, platform: 'instagram', reason: 'Paste the caption.' }
				: {
						ok: true,
						recipe: {
							name,
							ingredients: ['red lentils'],
							ingredientLines: ['1 cup red lentils'],
							steps: ['Simmer the lentils.'],
							mealType: 'dinner',
							cuisines: ['Indian'],
							notes: '',
							sourceUrl: url
						}
					}
		});
	});
	const form = await openAddDish(page);
	await form.getByLabel('Import from URL').fill(url);
	await form.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(form.getByText('Paste the caption.', { exact: true })).toBeVisible();
	await form.getByLabel('Caption or recipe text').fill('Lemon dal caption');
	await form.getByRole('button', { name: 'Parse recipe' }).click();

	await expect(form.getByLabel('Name', { exact: true })).toHaveValue(name);
	await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Dinner');
	await expect(form.getByRole('button', { name: 'Remove red lentils' })).toBeVisible();
	await expect(form.getByLabel('Step 1', { exact: true })).toHaveValue('Simmer the lentils.');
	await expect(form.getByLabel('Link 1 address')).toHaveValue(url);
	expect(bodies).toEqual([{ url }, { text: 'Lemon dal caption', sourceUrl: url }]);
});
