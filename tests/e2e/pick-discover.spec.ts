import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { gotoReady, stubDiscoverMedia, token } from './helpers';

// Likes and the shopping list belong to the whole household, so these run in
// order and each starts from a clean slate. A service worker would hide the
// media requests from the stub.
test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

async function clearLikes(request: APIRequestContext) {
	const { saved } = await (await request.get('/api/discover')).json();
	for (const { id, likedByMe } of saved as { id: string; likedByMe: boolean }[]) {
		if (likedByMe) {
			await request.post('/api/discover/likes', { data: { postId: id, liked: false } });
		}
	}
}

async function openPick(page: Page) {
	await stubDiscoverMedia(page);
	await gotoReady(page, '/pick');
}

const deck = (page: Page) => page.getByRole('region', { name: 'Discover recipes' });
/** The open card; its neighbours are rendered too, but inert. */
const card = (page: Page, name: string) =>
	deck(page).locator('[data-slot]:not([inert])').getByRole('article', { name });
const saved = (page: Page) => page.getByRole('dialog', { name: 'Saved / Shop' });
const openSaved = (page: Page) => page.getByRole('button', { name: 'Saved / Shop' }).click();

test.beforeEach(async ({ request }) => {
	await clearLikes(request);
	await request.post('/api/discover/shop', { data: { action: 'clear_checked' } });
});

test('opens on the feed, loops past the last card, and switches to Spin and back', async ({
	page
}) => {
	await openPick(page);
	const modes = page.getByRole('group', { name: 'Pick mode' });
	await expect(modes.getByRole('button', { name: 'Feed' })).toHaveAttribute('aria-pressed', 'true');
	await expect(card(page, 'Shoyu Ramen')).toBeVisible();

	// Two Japanese recipes: the third card is the first one again.
	await deck(page).getByRole('button', { name: 'Japanese' }).click();
	for (const name of ['Salmon Sushi', 'Shoyu Ramen', 'Salmon Sushi']) {
		await deck(page).getByRole('button', { name: 'Skip' }).click();
		await expect(card(page, name)).toBeInViewport({ ratio: 0.9 });
		await expect(card(page, name)).toHaveCount(1);
	}

	await modes.getByRole('button', { name: 'Spin' }).click();
	await expect(deck(page)).toHaveCount(0);
	await expect(
		page.getByRole('button', { name: 'Pick a dish' }).or(page.getByText('Nothing to pick from yet'))
	).toBeVisible();
	await modes.getByRole('button', { name: 'Feed' }).click();
	await expect(card(page, 'Shoyu Ramen')).toBeVisible();
});

test('a like fills Cook Later and the shopping list, and Undo takes it back', async ({ page }) => {
	await openPick(page);
	const count = page.getByTestId('saved-count');
	const before = Number(await count.innerText());

	// Swipe right on the open card.
	const box = (await card(page, 'Shoyu Ramen').boundingBox())!;
	const y = box.y + box.height / 3;
	await page.mouse.move(box.x + 100, y);
	await page.mouse.down();
	await page.mouse.move(box.x + 280, y + 5, { steps: 6 });
	await page.mouse.up();
	await expect(count).toHaveText(String(before + 1));

	await openSaved(page);
	await expect(saved(page).getByRole('listitem').filter({ hasText: 'Shoyu Ramen' })).toContainText(
		'Liked by you'
	);
	await saved(page).getByRole('tab', { name: /^Shop/ }).click();
	await expect(saved(page).getByRole('checkbox', { name: /^ramen noodles/ })).toBeVisible();
	await saved(page).getByRole('button', { name: 'Close' }).click();

	await deck(page).getByRole('button', { name: 'Undo' }).click();
	await expect(count).toHaveText(String(before));
	await expect(deck(page).getByRole('button', { name: 'Like', exact: true })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
});

test('a second like makes a Match! that goes to the top of Cook Later', async ({
	page,
	request,
	browser
}) => {
	const like = (postId: string) =>
		request.post('/api/discover/likes', { data: { postId, liked: true } });
	await like('street-tacos');
	await like('shoyu-ramen');

	const { code } = await (await request.post('/api/invites', { data: {} })).json();
	const context = await browser.newContext({
		storageState: { cookies: [], origins: [] },
		serviceWorkers: 'block'
	});
	try {
		const t = token();
		const joined = await context.request.post('/api/auth/register', {
			data: { code, name: `Sam ${t}`, email: `${t}@menu.test`, password: 'e2e-second-chair' }
		});
		expect(joined.status()).toBe(201);

		const sam = await context.newPage();
		await openPick(sam);
		await deck(sam).getByRole('button', { name: 'Mexican' }).click();
		await expect(card(sam, 'Street Tacos')).toContainText('Liked by Robin');
		await deck(sam).getByRole('button', { name: 'Like', exact: true }).click();
		const match = sam.getByRole('dialog', { name: 'It’s a Match!' });
		await expect(match).toContainText('Street Tacos won over you and Robin.');
		await match.getByRole('button', { name: 'Open Saved / Shop' }).click();
		await expect(match).toBeHidden();
		await expect(saved(sam)).toBeVisible();

		// The first member sees it too, above the recipe they liked later.
		await openPick(page);
		await expect(page.getByTestId('match-indicator')).toBeVisible();
		await openSaved(page);
		const first = saved(page)
			.getByRole('list', { name: 'Cook Later' })
			.getByRole('listitem')
			.first();
		await expect(first).toContainText('Street Tacos');
		await expect(first).toContainText('Match!');
	} finally {
		await clearLikes(context.request);
		await context.close();
	}
});

test('adds a saved recipe to the menu once, and keeps shopping checkoffs', async ({
	page,
	request
}) => {
	const name = 'Garlic Butter Steak';
	const onMenu = async () =>
		(
			(await (await request.get('/api/dishes')).json()).dishes as { id: string; name: string }[]
		).filter((dish) => dish.name === name);
	// An earlier run on this database may have added it already.
	for (const dish of await onMenu()) {
		// SvelteKit's CSRF check refuses a delete with neither an Origin nor a JSON body.
		expect((await request.delete(`/api/dishes/${dish.id}`, { data: {} })).ok()).toBe(true);
	}
	const postId = 'garlic-butter-steak';
	await request.post('/api/discover/likes', { data: { postId, liked: true } });

	await openPick(page);
	await openSaved(page);
	const item = saved(page).getByRole('listitem').filter({ hasText: name });
	await item.getByRole('button', { name: 'Add to Menu' }).click();
	await expect(item.getByRole('link', { name: 'On Menu' })).toBeVisible();
	const again = await request.post('/api/discover/promote', { data: { postId } });
	expect(again.status()).toBe(200);
	expect(await onMenu()).toHaveLength(1);

	// Scheduling reuses that dish, already chosen in the calendar form.
	await item.getByRole('button', { name: 'Schedule' }).click();
	const form = page.getByRole('dialog', { name: 'Log a meal' });
	await expect(form.getByRole('radio', { name })).toBeChecked();
	await form.getByRole('button', { name: 'Close' }).click();

	await saved(page).getByRole('tab', { name: /^Shop/ }).click();
	const butter = saved(page).getByRole('checkbox', { name: /^butter/ });
	const checked = page.waitForResponse('**/api/discover/shop');
	await butter.click();
	await expect(butter).toBeChecked();
	expect((await checked).ok()).toBe(true);

	await page.reload();
	await expect(page.locator('html[data-hydrated]')).toBeAttached();
	await openSaved(page);
	await saved(page).getByRole('tab', { name: /^Shop/ }).click();
	await expect(butter).toBeChecked();
	await saved(page).getByRole('button', { name: 'Clear checked' }).click();
	await expect(butter).not.toBeChecked();
	await expect(saved(page).getByRole('button', { name: 'Clear checked' })).toHaveCount(0);

	await saved(page)
		.getByRole('tab', { name: /^Cook Later/ })
		.click();
	await item.getByRole('link', { name: 'On Menu' }).click();
	await expect(page).toHaveURL('/');
	await expect(
		page.getByRole('list', { name: 'Dishes' }).getByRole('button', { name })
	).toBeVisible();
});
