import { expect, test, type Page } from '@playwright/test';
import { addDish, gotoReady, isMobile, makePng, token } from './helpers';

async function search(page: Page, text: string) {
	await page.getByLabel('Search the menu').fill(text);
}

const grid = (page: Page) => page.getByRole('list', { name: 'Dishes' });
const card = (page: Page, name: string) => grid(page).getByRole('button', { name });
const cropper = (page: Page) => page.getByRole('dialog', { name: 'Frame it on the plate' });

/** Width and height of a stored photo, decoded by the browser. */
const decodedSize = (page: Page, url: string) =>
	page.evaluate(async (src) => {
		const bitmap = await createImageBitmap(await (await fetch(src)).blob());
		return { width: bitmap.width, height: bitmap.height };
	}, url);

test('serves a dish in a cup, picking among all seven shapes', async ({ page }) => {
	const name = `Matcha latte ${token()}`;
	await gotoReady(page, '/');
	await page.getByRole('button', { name: /^Add (dish|your first dish)$/ }).click();
	const form = page.getByRole('dialog', { name: 'Add a dish' });
	await form.getByLabel('Name', { exact: true }).fill(name);

	// A cup plate comes in its own shape.
	await form.getByRole('radio', { name: 'Matcha Stoneware' }).click();
	const shapes = form.getByRole('radiogroup', { name: /^Shape/ }).getByRole('radio');
	await expect(shapes).toHaveCount(7);
	const cup = form.getByRole('radio', { name: 'Cup', exact: true });
	await expect(cup).toHaveAttribute('aria-checked', 'true');
	await expect(cup.locator('svg[data-shape="cup"]')).toBeAttached();

	// Every shape fits inside the sheet, and arrow keys move through them.
	const sheetBox = (await form.boundingBox())!;
	for (const radio of await shapes.all()) {
		const box = (await radio.boundingBox())!;
		expect(box.x).toBeGreaterThanOrEqual(sheetBox.x);
		expect(box.x + box.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 0.5);
	}
	await cup.focus();
	await page.keyboard.press('ArrowLeft');
	const bowl = form.getByRole('radio', { name: 'Bowl', exact: true });
	await expect(bowl).toHaveAttribute('aria-checked', 'true');
	await expect(bowl).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(cup).toHaveAttribute('aria-checked', 'true');
	await expect(cup).toBeFocused();

	await page.getByRole('button', { name: 'Save dish' }).click();
	await expect(form).toBeHidden();
	const sheet = page.getByRole('dialog', { name });
	await expect(sheet).toBeVisible();
	const plate = sheet.locator('svg[data-plate]');
	await expect(plate).toHaveAttribute('data-plate', 'matcha-stoneware');
	await expect(plate).toHaveAttribute('data-shape', 'cup');
});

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
	// A real 640x480 PNG: the browser decodes it, crops it and re-encodes it.
	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});
	// Framing opens first; taking it as it is keeps the centred square.
	await expect(cropper(page)).toBeVisible();
	await cropper(page).getByRole('button', { name: 'Use photo' }).click();
	await expect(cropper(page)).toBeHidden();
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
	// A full photo is no cutout: it stays clipped inside the plate's well.
	expect(saved.coverIsCutout).toBe(false);
	await expect(cover.locator('g[clip-path] image[data-dish-photo]')).toBeAttached();
	await expect(cover.locator('image[data-dish-photo][data-cutout]')).toHaveCount(0);
	const photo = await page.request.get(saved.coverUrl);
	expect(photo.status()).toBe(200);
	expect(photo.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);
	// The stored photo decodes as the square that fits the plate's well.
	expect(await decodedSize(page, saved.coverUrl)).toEqual({ width: 480, height: 480 });

	// The cover shows on the menu card too.
	await updated.getByRole('button', { name: 'Close' }).click();
	await search(page, renamed);
	await expect(card(page, renamed).locator('image[data-dish-photo]')).toHaveAttribute(
		'href',
		saved.coverUrl
	);
});

test('frames a cover photo on the plate, then re-frames the saved one', async ({ page }) => {
	const dish = await addDish(page.request, {
		name: `Banh mi ${token()}`,
		plateStyle: 'sage-coupe'
	});
	await gotoReady(page, '/');
	await search(page, dish.name);
	await card(page, dish.name).click();
	await page
		.getByRole('dialog', { name: dish.name })
		.getByRole('button', { name: 'Edit dish' })
		.click();
	const form = page.locator('form#dish-form');

	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});
	const crop = cropper(page);
	await expect(crop).toBeVisible();
	// The photo sits in the dish's own plate.
	await expect(crop.locator('svg[data-plate]')).toHaveAttribute('data-plate', 'sage-coupe');
	const photo = crop.locator('image[data-crop-photo]');
	await expect(photo).toBeAttached();
	const zoom = crop.getByRole('slider', { name: 'Zoom' });
	await expect(zoom).toHaveValue('1');

	await crop.getByRole('button', { name: 'Zoom in' }).click();
	await expect(zoom).toHaveValue('1.25');
	await zoom.fill('2');
	await expect(crop.getByText('2.0×')).toBeVisible();

	// Dragging moves the photo inside the well.
	const before = Number(await photo.getAttribute('x'));
	const stage = crop.locator('[data-photo-crop]');
	const box = (await stage.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10, { steps: 4 });
	await page.mouse.up();
	await expect.poll(async () => Number(await photo.getAttribute('x'))).toBeGreaterThan(before);
	await expect(zoom).toHaveValue('2');

	await crop.getByRole('button', { name: 'Use photo' }).click();
	await expect(crop).toBeHidden();
	await expect(form.getByText('Uploads when you save.')).toBeVisible();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(form).toBeHidden();

	const sheet = page.getByRole('dialog', { name: dish.name });
	await expect(sheet.getByRole('img', { name: `${dish.name} on its plate` })).toBeVisible();
	let saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
	// 2x zoom on a 640x480 photo frames a 240px square of the original.
	expect(await decodedSize(page, saved.coverUrl)).toEqual({ width: 240, height: 240 });

	// Re-framing a saved cover starts from that photo; cancelling changes nothing.
	await sheet.getByRole('button', { name: 'Edit dish' }).click();
	await form.getByRole('button', { name: 'Adjust crop' }).click();
	await expect(crop).toBeVisible();
	await expect(photo).toBeAttached();
	await expect(zoom).toHaveValue('1');
	await crop.getByRole('button', { name: 'Cancel' }).click();
	await expect(crop).toBeHidden();
	await expect(form.getByText('Uploads when you save.')).toBeHidden();

	await form.getByRole('button', { name: 'Adjust crop' }).click();
	await expect(photo).toBeAttached();
	await zoom.fill('2');
	await crop.getByRole('button', { name: 'Reset' }).click();
	await expect(zoom).toHaveValue('1');
	await zoom.fill('2');
	await crop.getByRole('button', { name: 'Use photo' }).click();
	await expect(crop).toBeHidden();
	await expect(form.getByText('Uploads when you save.')).toBeVisible();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(form).toBeHidden();

	const first = saved.coverUrl;
	await expect
		.poll(async () => (await (await page.request.get(`/api/dishes/${dish.id}`)).json()).coverUrl)
		.not.toBe(first);
	saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
	await expect(
		sheet.getByRole('img', { name: `${dish.name} on its plate` }).locator('image[data-dish-photo]')
	).toHaveAttribute('href', saved.coverUrl);
	expect(await decodedSize(page, saved.coverUrl)).toEqual({ width: 120, height: 120 });
});

/**
 * Plants a stand-in for the cutout model before the page loads: it keeps a
 * disc of the photo (food) and clears the rest, so no model is downloaded.
 * Any request to the model CDNs fails the test.
 */
async function stubCutout(page: Page, mode: 'disc' | 'offline' = 'disc') {
	const cdn: string[] = [];
	await page.route(/huggingface\.co|hf\.co|jsdelivr\.net/, (route) => {
		cdn.push(route.request().url());
		return route.abort();
	});
	await page.addInitScript((mode) => {
		const w = window as unknown as { __MENU_CUTOUT_SEGMENTER__: unknown; cutoutCalls: number };
		w.cutoutCalls = 0;
		w.__MENU_CUTOUT_SEGMENTER__ = async (image: Blob) => {
			w.cutoutCalls++;
			if (mode === 'offline') throw new TypeError('Failed to fetch');
			const bitmap = await createImageBitmap(image);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext('2d')!;
			ctx.drawImage(bitmap, 0, 0);
			ctx.globalCompositeOperation = 'destination-in';
			ctx.beginPath();
			ctx.arc(bitmap.width * 0.4, bitmap.height * 0.55, bitmap.height * 0.25, 0, Math.PI * 2);
			ctx.fill();
			return canvas.convertToBlob({ type: 'image/png' });
		};
	}, mode);
	return cdn;
}

/** Alpha at a corner and at the centre of a stored photo. */
const cornerAndCentreAlpha = (page: Page, url: string) =>
	page.evaluate(async (src) => {
		const bitmap = await createImageBitmap(await (await fetch(src)).blob());
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(bitmap, 0, 0);
		const at = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3];
		return { corner: at(1, 1), centre: at(bitmap.width / 2, bitmap.height / 2) };
	}, url);

test('cuts the food out onto the plate, toggles back, and saves it transparent', async ({
	page
}) => {
	const cdn = await stubCutout(page);
	const dish = await addDish(page.request, {
		name: `Bun cha ${token()}`,
		plateStyle: 'sage-coupe'
	});
	await gotoReady(page, '/');
	await search(page, dish.name);
	await card(page, dish.name).click();
	await page
		.getByRole('dialog', { name: dish.name })
		.getByRole('button', { name: 'Edit dish' })
		.click();
	const form = page.locator('form#dish-form');
	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});

	const crop = cropper(page);
	const stage = crop.locator('[data-photo-crop]');
	const zoom = crop.getByRole('slider', { name: 'Zoom' });
	const fullPhoto = crop.getByRole('button', { name: 'Full photo' });
	const cutOut = crop.getByRole('button', { name: 'Cut out food' });
	await expect(crop.locator('image[data-crop-photo]')).toBeAttached();
	await expect(fullPhoto).toHaveAttribute('aria-pressed', 'true');
	await expect(zoom).toHaveValue('1');
	// A full photo is framed in the well, clipped to it and outlined.
	await expect(crop.locator('g[clip-path] image[data-crop-photo]')).toBeAttached();
	await expect(crop.locator('[data-well-outline]')).toBeAttached();

	// The cutout sits on the live plate, framed on the food.
	await cutOut.click();
	await expect(cutOut).toHaveAttribute('aria-pressed', 'true');
	await expect(stage).toHaveAttribute('data-mode', 'cutout');
	await expect(crop.locator('image[data-crop-photo][data-cutout]')).toBeAttached();
	await expect(crop.locator('svg[data-plate]')).toHaveAttribute('data-plate', 'sage-coupe');
	await expect(crop.getByText('The food sits on top of the plate.')).toBeVisible();
	// The cutout lies over the whole plate: no well clip, no well outline.
	await expect(crop.locator('g[clip-path] image[data-crop-photo]')).toHaveCount(0);
	await expect(crop.locator('[data-well-outline]')).toHaveCount(0);
	// A 240px disc in a 640px square, framed with padding: about 2.05x.
	await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(2);
	const framed = await zoom.inputValue();

	// Back to the full photo, as it was; then the cutout again, without re-running.
	await fullPhoto.click();
	await expect(fullPhoto).toHaveAttribute('aria-pressed', 'true');
	await expect(stage).toHaveAttribute('data-mode', 'full');
	await expect(zoom).toHaveValue('1');
	await expect(crop.locator('g[clip-path] image[data-crop-photo]')).toBeAttached();
	await expect(crop.locator('[data-well-outline]')).toBeAttached();
	await cutOut.click();
	await expect(zoom).toHaveValue(framed);
	expect(
		await page.evaluate(() => (window as unknown as { cutoutCalls: number }).cutoutCalls)
	).toBe(1);

	// Still adjustable: zoom out a step and drag.
	await crop.getByRole('button', { name: 'Zoom out' }).click();
	await expect.poll(async () => Number(await zoom.inputValue())).toBeLessThan(Number(framed));

	await crop.getByRole('button', { name: 'Use photo' }).click();
	await expect(crop).toBeHidden();
	await expect(form.getByText('Uploads when you save.')).toBeVisible();

	// Re-framing before saving opens on the cutout.
	await form.getByRole('button', { name: 'Adjust crop' }).click();
	await expect(cutOut).toHaveAttribute('aria-pressed', 'true');
	await expect(crop.locator('image[data-crop-photo][data-cutout]')).toBeAttached();
	await crop.getByRole('button', { name: 'Use photo' }).click();
	await expect(crop).toBeHidden();

	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(form).toBeHidden();
	const sheet = page.getByRole('dialog', { name: dish.name });
	const plated = sheet.getByRole('img', { name: `${dish.name} on its plate` });
	await expect(plated).toBeVisible();

	const saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
	const photo = await page.request.get(saved.coverUrl);
	// Chromium exports WebP with alpha; PNG is the fallback, never JPEG.
	expect(photo.headers()['content-type']).toMatch(/^image\/(webp|png)$/);
	const size = await decodedSize(page, saved.coverUrl);
	expect(size.width).toBe(size.height);
	expect(await cornerAndCentreAlpha(page, saved.coverUrl)).toEqual({ corner: 0, centre: 255 });

	// The food sits on top of the whole plate, unclipped, with a soft contact
	// shadow on the glaze.
	expect(saved.coverIsCutout).toBe(true);
	const dishPhoto = plated.locator('image[data-dish-photo]');
	await expect(dishPhoto).toHaveAttribute('href', saved.coverUrl);
	await expect(dishPhoto).toHaveAttribute('data-cutout', '');
	await expect(dishPhoto).toHaveAttribute('width', '100');
	await expect(dishPhoto).toHaveAttribute('height', '100');
	await expect(dishPhoto).toHaveAttribute('filter', /^url\(#.+-contact\)$/);
	await expect(plated.locator('g[clip-path] image[data-dish-photo]')).toHaveCount(0);

	await sheet.getByRole('button', { name: 'Edit dish' }).click();
	// Re-framing the saved cutout reopens on it, still over the whole plate.
	await form.getByRole('button', { name: 'Adjust crop' }).click();
	await expect(stage).toHaveAttribute('data-mode', 'cutout');
	await expect(cutOut).toHaveAttribute('aria-pressed', 'true');
	await expect(crop.locator('g[clip-path] image[data-crop-photo]')).toHaveCount(0);
	await expect(crop.locator('[data-well-outline]')).toHaveCount(0);
	await crop.getByRole('button', { name: 'Cancel' }).click();
	await expect(crop).toBeHidden();
	expect(cdn).toEqual([]);
});

test('a cutout that fails leaves the full photo to use', async ({ page }) => {
	await stubCutout(page, 'offline');
	const dish = await addDish(page.request, { name: `Xoi ${token()}` });
	await gotoReady(page, '/');
	await search(page, dish.name);
	await card(page, dish.name).click();
	await page
		.getByRole('dialog', { name: dish.name })
		.getByRole('button', { name: 'Edit dish' })
		.click();
	const form = page.locator('form#dish-form');
	await form.getByLabel('Cover photo').setInputFiles({
		name: 'cover.png',
		mimeType: 'image/png',
		buffer: makePng(640, 480)
	});

	const crop = cropper(page);
	await expect(crop.locator('image[data-crop-photo]')).toBeAttached();
	await crop.getByRole('button', { name: 'Cut out food' }).click();
	await expect(crop.getByText(/Couldn’t download the food finder/)).toBeVisible();
	await expect(crop.getByRole('button', { name: 'Full photo' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(crop.locator('[data-photo-crop]')).toHaveAttribute('data-mode', 'full');
	await expect(crop.locator('image[data-crop-photo]')).toBeAttached();

	await crop.getByRole('button', { name: 'Use photo' }).click();
	await expect(crop).toBeHidden();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(form).toBeHidden();
	const saved = await (await page.request.get(`/api/dishes/${dish.id}`)).json();
	expect(await decodedSize(page, saved.coverUrl)).toEqual({ width: 480, height: 480 });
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
