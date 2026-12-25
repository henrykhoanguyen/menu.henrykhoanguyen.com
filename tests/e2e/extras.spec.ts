import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Download, type Page } from '@playwright/test';
import { E2E_OWNER } from './fixtures';

/** A token that keeps this run's dishes apart from earlier runs on the same D1. */
const token = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Today on this machine's calendar, the same day the browser sees. */
function localToday(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

type DishBody = { name: string; label?: string; tags?: string[]; plateStyle?: string };

async function addDish(request: APIRequestContext, body: DishBody) {
	const res = await request.post('/api/dishes', { data: body });
	expect(res.status()).toBe(201);
	return (await res.json()) as { id: string; name: string };
}

async function logMeal(
	request: APIRequestContext,
	body: { mealDate: string; slot: string; dishId: string }
) {
	const res = await request.post('/api/meals', { data: body });
	expect(res.status()).toBe(201);
	return (await res.json()) as { id: string };
}

async function expectPng(download: Download, filename: RegExp) {
	expect(download.suggestedFilename()).toMatch(filename);
	const path = await download.path();
	const bytes = await readFile(path);
	expect([...bytes.subarray(0, 8)]).toEqual(PNG_MAGIC);
	expect(bytes.byteLength).toBeGreaterThan(2000);
}

async function downloadFrom(page: Page, sheet: ReturnType<Page['getByRole']>) {
	const button = sheet.getByRole('button', { name: 'Download PNG' });
	await expect(button).toBeEnabled();
	await expect(sheet.getByRole('img', { name: /Share card for/ })).toBeVisible();
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	return download;
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('picks a dish, spins again, and logs it for today', async ({ page, request }) => {
	const t = token();
	const label = `Pick ${t}`;
	const first = await addDish(request, { name: `${t} Laksa`, label, tags: ['coconut'] });
	const second = await addDish(request, { name: `${t} Bibimbap`, label });
	const names = [first.name, second.name];

	await page.goto('/pick');
	await expect(page.getByRole('heading', { level: 1, name: 'What to cook' })).toBeVisible();
	// Retry until hydrated: a tap before then doesn't reach the filter.
	await expect(async () => {
		await page
			.getByRole('group', { name: 'Filter by label' })
			.getByRole('button', { name: label })
			.click();
		await expect(page.getByText('Picking from 2 dishes.')).toBeVisible({ timeout: 1000 });
	}).toPass();

	await page.getByRole('button', { name: 'Pick a dish' }).click();
	const picked = page.getByTestId('picked-dish');
	await expect(picked).toBeVisible();
	const firstPick = (await picked.innerText()).trim();
	expect(names).toContain(firstPick);

	// With two candidates, a spin never repeats the dish on screen.
	await page.getByRole('button', { name: 'Spin again' }).click();
	await expect(picked).not.toHaveText(firstPick);
	const secondPick = (await picked.innerText()).trim();
	expect(names).toContain(secondPick);

	await page.getByRole('button', { name: 'Log for today' }).click();
	await expect(page.getByRole('radio', { name: 'Dinner' })).toBeChecked();
	await page.getByText('Lunch', { exact: true }).click();
	await expect(page.getByRole('radio', { name: 'Lunch' })).toBeChecked();
	await page.getByRole('button', { name: 'Log lunch' }).click();
	await expect(page.getByRole('status')).toContainText('Logged for lunch today.');
	await expect(page.getByRole('link', { name: 'See the calendar' })).toBeVisible();
	await expect(page.getByText('Cooked once')).toBeVisible();

	const today = localToday();
	const meals = await (await request.get(`/api/meals?from=${today}&to=${today}`)).json();
	const mine = meals.meals.filter((m: { dish: { name: string } | null }) =>
		names.includes(m.dish?.name ?? '')
	);
	expect(mine).toHaveLength(1);
	expect(mine[0]).toMatchObject({ slot: 'lunch', mealDate: today, dish: { name: secondPick } });
});

test('narrows the pick, recovers from no matches, and opens the recipe', async ({
	page,
	request
}) => {
	const t = token();
	await addDish(request, { name: `${t} Ramen`, label: `Lonely ${t}`, tags: [`only-${t}`] });
	await addDish(request, { name: `${t} Salad`, label: `Other ${t}` });
	await page.goto('/pick');
	const labels = page.getByRole('group', { name: 'Filter by label' });

	// Retry until hydrated: a choice made before then doesn't reach the filter.
	await expect(async () => {
		await page.getByLabel('Ingredient').selectOption(`only-${t}`);
		await expect(page.getByText('Picking from 1 dish.')).toBeVisible({ timeout: 1000 });
	}).toPass();
	await labels.getByRole('button', { name: `Other ${t}` }).click();
	await expect(page.getByRole('heading', { name: 'Nothing on the menu matches' })).toBeVisible();
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await expect(page.getByRole('button', { name: 'Pick a dish' })).toBeVisible();

	await page.getByLabel('Ingredient').selectOption(`only-${t}`);
	await expect(page.getByText('Picking from 1 dish.')).toBeVisible();
	await page.getByRole('button', { name: 'Pick a dish' }).click();
	await expect(page.getByTestId('picked-dish')).toHaveText(`${t} Ramen`);
	await page.getByRole('button', { name: 'View recipe' }).click();
	const recipe = page.getByRole('dialog', { name: `${t} Ramen` });
	await expect(recipe).toBeVisible();
	await expect(recipe.getByRole('button', { name: `Show dishes with only-${t}` })).toBeVisible();
	await recipe.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('exports dish and menu share cards as PNG files', async ({ page, request }) => {
	const t = token();
	const dish = await addDish(request, {
		name: `${t} Sunday roast with all the trimmings`,
		label: 'Weekend',
		tags: ['potatoes', 'rosemary', 'gravy', 'carrots', 'garlic', 'thyme'],
		plateStyle: 'speckled-oat'
	});

	await page.goto('/');
	await page.getByLabel('Search the menu').fill(dish.name);
	await page.getByRole('list', { name: 'Dishes' }).getByRole('button', { name: dish.name }).click();
	const detail = page.getByRole('dialog', { name: dish.name });
	await expect(detail).toBeVisible();
	await detail.getByRole('button', { name: 'Share' }).click();

	const dishSheet = page.getByRole('dialog', { name: 'Share this dish' });
	await expect(dishSheet).toBeVisible();
	await expectPng(
		await downloadFrom(page, dishSheet),
		/^mynu-dish-t[a-z0-9]+-sunday-roast.*\.png$/
	);

	// Another theme draws a fresh card.
	await dishSheet.getByText('Dark Kiln').click();
	await expect(dishSheet.getByRole('radio', { name: 'Dark Kiln' })).toBeChecked();
	await expectPng(await downloadFrom(page, dishSheet), /\.png$/);

	await dishSheet.getByRole('button', { name: 'Close' }).click();
	await expect(dishSheet).toBeHidden();
	await detail.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await page.getByRole('button', { name: 'Share menu' }).click();
	const menuSheet = page.getByRole('dialog', { name: 'Share the menu' });
	await expect(menuSheet).toBeVisible();
	await expectPng(await downloadFrom(page, menuSheet), /^mynu-menu-.+\.png$/);
});

test.describe('settings', () => {
	// These change household-wide settings; one at a time, then put them back.
	test.describe.configure({ mode: 'serial' });

	test('lists members and keeps a rename across reloads', async ({ page, request }) => {
		await page.goto('/settings');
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
		await page.goto('/settings');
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

		await page.getByText('Dark Kiln').click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await expect(page.getByRole('radio', { name: 'Dark Kiln' })).toBeChecked();
		await page.getByText('Warm Ceramic').click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'warm');

		await page.getByRole('link', { name: /View your year at the table/ }).click();
		await expect(page).toHaveURL(/\/recap$/);
	});
});

test('recaps a year of logged meals', async ({ page, request }) => {
	const t = token();
	// A past year of its own, cleaned up afterwards, so earlier runs can't crowd it.
	const year = 2001 + Math.floor(Math.random() * 20);
	const favourite = await addDish(request, { name: `${t} Congee`, label: `Comfort ${t}` });
	const other = await addDish(request, { name: `${t} Tacos`, label: `Comfort ${t}` });
	const meals = [
		await logMeal(request, { mealDate: `${year}-03-01`, slot: 'breakfast', dishId: favourite.id }),
		await logMeal(request, { mealDate: `${year}-03-02`, slot: 'breakfast', dishId: favourite.id }),
		await logMeal(request, { mealDate: `${year}-03-03`, slot: 'dinner', dishId: favourite.id }),
		await logMeal(request, { mealDate: `${year}-07-14`, slot: 'dinner', dishId: other.id })
	];

	try {
		const api = await (await request.get(`/api/recap?year=${year}`)).json();
		expect(api).toMatchObject({ year, totalMeals: 4, uniqueDays: 4, longestStreakDays: 3 });

		await page.goto(`/recap?year=${year}`);
		await expect(page.getByRole('heading', { level: 1, name: 'Year at the Table' })).toBeVisible();
		await expect(page.getByText(`Recap · ${year}`)).toBeVisible();
		const numbers = page.getByRole('region', { name: 'The year in numbers' });
		await expect(numbers.getByText('Meals logged')).toBeVisible();
		await expect(numbers.getByText('4', { exact: true }).first()).toBeVisible();
		await expect(numbers.getByText('Longest streak')).toBeVisible();

		const top = page.getByRole('region', { name: 'Most cooked dishes' });
		await expect(top.getByRole('listitem').first()).toContainText(favourite.name);
		await expect(top.getByRole('listitem').first()).toContainText('3 times');
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth
		);
		expect(overflow).toBeLessThanOrEqual(0);
		await expect(page.getByText(`Mar: 3 meals`)).toBeAttached();
		await expect(page.getByRole('region', { name: 'Favourite categories' })).toContainText(
			`Comfort ${t}`
		);
		await expect(
			page.getByRole('navigation', { name: 'Year' }).getByRole('link', { name: String(year) })
		).toHaveAttribute('aria-current', 'page');

		// This year (from the picker test or earlier runs) still renders.
		await page.goto('/recap');
		await expect(page.getByRole('heading', { level: 1, name: 'Year at the Table' })).toBeVisible();
	} finally {
		for (const meal of meals) await request.delete(`/api/meals/${meal.id}`);
	}
});
