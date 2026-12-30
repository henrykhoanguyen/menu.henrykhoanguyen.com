import { describe, expect, it } from 'vitest';
import {
	selectMenuCardDishes,
	shareCardFilename,
	wrapLines,
	type MenuCardDish
} from './share-card';

describe('wrapLines', () => {
	it('breaks at spaces without passing the width', () => {
		const lines = wrapLines('Slow braised short ribs with gochujang', 14, 5);
		expect(lines).toEqual(['Slow braised', 'short ribs', 'with gochujang']);
		for (const line of lines) expect(line.length).toBeLessThanOrEqual(14);
	});

	it('ends with an ellipsis when it runs out of lines', () => {
		const lines = wrapLines('Slow braised short ribs with gochujang', 14, 2);
		expect(lines).toHaveLength(2);
		expect(lines[1].endsWith('…')).toBe(true);
		expect(lines[1].length).toBeLessThanOrEqual(14);
		expect(lines[0]).toBe('Slow braised');
	});

	it('hard-breaks words longer than a line', () => {
		expect(wrapLines('Supercalifragilistic', 8, 3)).toEqual(['Supercal', 'ifragili', 'stic']);
		const cut = wrapLines('Supercalifragilistic', 8, 2);
		expect(cut).toHaveLength(2);
		expect(cut[1]).toBe('ifragil…');
	});
});

describe('selectMenuCardDishes', () => {
	const dish = (name: string, extra: Partial<MenuCardDish> = {}): MenuCardDish => ({
		id: name,
		name,
		coverUrl: null,
		cookCount: 0,
		lastCookedDate: null,
		...extra
	});

	it('prefers photos, then most cooked, then most recent, then name', () => {
		const picked = selectMenuCardDishes([
			dish('Bare'),
			dish('Cooked lots', { cookCount: 9, lastCookedDate: '2026-01-01' }),
			dish('Photo', { coverUrl: '/api/photos/1' }),
			dish('Cooked lots too', { cookCount: 9, lastCookedDate: '2026-06-01' }),
			dish('Abc')
		]);
		expect(picked.map((d) => d.name)).toEqual([
			'Photo',
			'Cooked lots too',
			'Cooked lots',
			'Abc',
			'Bare'
		]);
	});
});

describe('shareCardFilename', () => {
	it('slugs the title into a png name', () => {
		expect(shareCardFilename('dish', 'Sunday Roast')).toBe('menu-dish-sunday-roast.png');
		expect(shareCardFilename('menu', "Robin's  Kitchen!")).toBe('menu-menu-robin-s-kitchen.png');
		expect(shareCardFilename('dish', 'Phở bò & Crème brûlée')).toBe(
			'menu-dish-pho-bo-creme-brulee.png'
		);
	});

	it('falls back when nothing usable is left', () => {
		expect(shareCardFilename('dish', '日本')).toBe('menu-dish-dish.png');
		expect(shareCardFilename('menu', '  ')).toBe('menu-menu-menu.png');
	});

	it('keeps long titles short', () => {
		const name = shareCardFilename('dish', 'a very '.repeat(30));
		expect(name.length).toBeLessThanOrEqual('menu-dish-'.length + 60 + '.png'.length);
		expect(name).not.toMatch(/-\.png$/);
	});
});
