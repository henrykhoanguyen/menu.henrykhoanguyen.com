import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { addDish, gotoReady, localDate, logMeal, pngSize, token } from './helpers';

async function expectShareCard(download: Download, filename: RegExp) {
	expect(download.suggestedFilename()).toMatch(filename);
	const bytes = await readFile(await download.path());
	expect(bytes.byteLength).toBeGreaterThan(2000);
	// Portrait 4:5, the size social feeds show without cropping.
	expect(pngSize(bytes)).toEqual({ width: 1080, height: 1350 });
}

async function downloadFrom(page: Page, sheet: Locator) {
	const button = sheet.getByRole('button', { name: 'Download PNG' });
	await expect(button).toBeEnabled();
	await expect(sheet.getByRole('img', { name: /Share card for/ })).toBeVisible();
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	return download;
}

test('picks a dish, spins again, and logs it for today', async ({ page, request }) => {
	const t = token();
	const label = `Pick ${t}`;
	const first = await addDish(request, { name: `${t} Laksa`, label, tags: ['coconut'] });
	const second = await addDish(request, { name: `${t} Bibimbap`, label });
	const names = [first.name, second.name];

	await gotoReady(page, '/pick');
	await page.getByRole('button', { name: 'Spin', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'What to cook' })).toBeVisible();
	await page
		.getByRole('group', { name: 'Filter by label' })
		.getByRole('button', { name: label })
		.click();
	await expect(page.getByText('Picking from 2 dishes.')).toBeVisible();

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

	const today = localDate();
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
	await gotoReady(page, '/pick');
	await page.getByRole('button', { name: 'Spin', exact: true }).click();
	const labels = page.getByRole('group', { name: 'Filter by label' });

	await page.getByLabel('Ingredient').selectOption(`only-${t}`);
	await expect(page.getByText('Picking from 1 dish.')).toBeVisible();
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

	await gotoReady(page, '/');
	await page.getByLabel('Search the menu').fill(dish.name);
	await page.getByRole('list', { name: 'Dishes' }).getByRole('button', { name: dish.name }).click();
	const detail = page.getByRole('dialog', { name: dish.name });
	await expect(detail).toBeVisible();
	await detail.getByRole('button', { name: 'Share' }).click();

	const dishSheet = page.getByRole('dialog', { name: 'Share this dish' });
	await expect(dishSheet).toBeVisible();
	await expectShareCard(
		await downloadFrom(page, dishSheet),
		/^menu-dish-t[a-z0-9]+-sunday-roast.*\.png$/
	);

	// Another theme draws a fresh card.
	await dishSheet.getByText('Dark Kiln').click();
	await expect(dishSheet.getByRole('radio', { name: 'Dark Kiln' })).toBeChecked();
	await expectShareCard(await downloadFrom(page, dishSheet), /\.png$/);

	await dishSheet.getByRole('button', { name: 'Close' }).click();
	await expect(dishSheet).toBeHidden();
	await detail.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await page.getByRole('button', { name: 'Share menu' }).click();
	const menuSheet = page.getByRole('dialog', { name: 'Share the menu' });
	await expect(menuSheet).toBeVisible();
	await expectShareCard(await downloadFrom(page, menuSheet), /^menu-menu-.+\.png$/);
});

test('recaps a year of logged meals', async ({ page, request }, testInfo) => {
	const t = token();
	// A past year of its own (each project gets its own decade), cleaned up
	// afterwards, so neither earlier runs nor the other viewport can crowd it.
	const decade = testInfo.project.name === 'mobile' ? 2000 : 2010;
	const year = decade + Math.floor(Math.random() * 10);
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
