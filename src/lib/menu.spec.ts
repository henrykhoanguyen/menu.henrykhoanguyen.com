import { describe, expect, it } from 'vitest';
import {
	EMPTY_FILTERS,
	MENU_LIMITS,
	addTags,
	buildDishQuery,
	checkLinkUrl,
	cleanTag,
	cookStamp,
	dishCountLabel,
	dishInitial,
	formatMealDate,
	gridKeyMove,
	hasActiveFilters,
	isMenuSort,
	linkText,
	moveItem,
	normalizeTagList,
	shortHost
} from './menu';

const DEC_2026 = new Date(2026, 11, 25);

describe('buildDishQuery', () => {
	it('is empty with no filters and the default sort', () => {
		expect(buildDishQuery(EMPTY_FILTERS)).toBe('');
		expect(buildDishQuery({})).toBe('');
		expect(buildDishQuery({ q: '   ', label: '', tag: ' ' })).toBe('');
	});

	it('includes trimmed values and lowercases the tag', () => {
		expect(
			buildDishQuery({ q: ' pad thai ', label: 'Dinner', tag: ' Garlic ', sort: 'name' })
		).toBe('q=pad+thai&label=Dinner&tag=garlic&sort=name');
	});

	it('leaves out the recent sort and ignores unknown sorts', () => {
		expect(buildDishQuery({ sort: 'recent' })).toBe('');
		expect(buildDishQuery({ sort: 'most_cooked' })).toBe('sort=most_cooked');
		expect(buildDishQuery({ sort: 'oldest' as never })).toBe('');
	});

	it('escapes characters that would break the query string', () => {
		const query = buildDishQuery({ q: 'mac & cheese', label: 'Soup/Stew' });
		expect(new URLSearchParams(query).get('q')).toBe('mac & cheese');
		expect(new URLSearchParams(query).get('label')).toBe('Soup/Stew');
	});
});

describe('filters', () => {
	it('knows which sorts exist', () => {
		expect(isMenuSort('recent')).toBe(true);
		expect(isMenuSort('name')).toBe(true);
		expect(isMenuSort('most_cooked')).toBe(true);
		expect(isMenuSort('rating')).toBe(false);
		expect(isMenuSort(undefined)).toBe(false);
	});

	it('treats sort alone as no filter', () => {
		expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
		expect(hasActiveFilters({ sort: 'name' })).toBe(false);
		expect(hasActiveFilters({ q: ' ' })).toBe(false);
		expect(hasActiveFilters({ q: 'soup' })).toBe(true);
		expect(hasActiveFilters({ label: 'Dinner' })).toBe(true);
		expect(hasActiveFilters({ tag: 'rice' })).toBe(true);
	});
});

describe('formatMealDate', () => {
	it('shows month and day for this year', () => {
		expect(formatMealDate('2026-12-20', DEC_2026)).toBe('Dec 20');
		expect(formatMealDate('2026-01-05', DEC_2026)).toBe('Jan 5');
	});

	it('adds the year for other years', () => {
		expect(formatMealDate('2025-03-09', DEC_2026)).toBe('Mar 9, 2025');
	});

	it('never shifts the day for time zones', () => {
		expect(formatMealDate('2026-12-31T00:00:00Z', DEC_2026)).toBe('Dec 31');
	});

	it('returns null for anything that is not a date', () => {
		expect(formatMealDate('', DEC_2026)).toBeNull();
		expect(formatMealDate('yesterday', DEC_2026)).toBeNull();
		expect(formatMealDate('2026-13-01', DEC_2026)).toBeNull();
		expect(formatMealDate('2026-12-00', DEC_2026)).toBeNull();
	});
});

describe('cookStamp', () => {
	it('says when a dish has never been cooked', () => {
		expect(cookStamp(0, null, DEC_2026)).toBe('Not cooked yet');
		expect(cookStamp(-1, '2026-12-01', DEC_2026)).toBe('Not cooked yet');
	});

	it('counts cooks and adds the last date', () => {
		expect(cookStamp(1, '2026-12-20', DEC_2026)).toBe('Cooked once · Last Dec 20');
		expect(cookStamp(3, '2026-12-20', DEC_2026)).toBe('Cooked 3 times · Last Dec 20');
		expect(cookStamp(12, '2025-07-04', DEC_2026)).toBe('Cooked 12 times · Last Jul 4, 2025');
	});

	it('drops a missing or unreadable last date', () => {
		expect(cookStamp(2, null, DEC_2026)).toBe('Cooked 2 times');
		expect(cookStamp(2, 'soon', DEC_2026)).toBe('Cooked 2 times');
	});
});

describe('dishCountLabel and dishInitial', () => {
	it('describes the size of the menu', () => {
		expect(dishCountLabel(0)).toBe('Nothing on the menu yet');
		expect(dishCountLabel(1)).toBe('1 dish on the menu');
		expect(dishCountLabel(24)).toBe('24 dishes on the menu');
	});

	it('takes the first character, uppercased', () => {
		expect(dishInitial('  pad thai')).toBe('P');
		expect(dishInitial('éclair')).toBe('É');
		expect(dishInitial('')).toBe('');
	});
});

describe('shortHost and linkText', () => {
	it('strips www. and trailing slashes', () => {
		expect(shortHost('https://www.example.com/')).toBe('example.com');
		expect(shortHost('https://WWW.Example.com')).toBe('example.com');
	});

	it('keeps the path but drops query and fragment', () => {
		expect(shortHost('https://cooking.example.org/recipes/pad-thai/?utm=x#steps')).toBe(
			'cooking.example.org/recipes/pad-thai'
		);
	});

	it('decodes the path and shortens long ones', () => {
		expect(shortHost('https://example.com/caf%C3%A9')).toBe('example.com/café');
		const long = shortHost(`https://example.com/${'a'.repeat(80)}`);
		expect(long).toHaveLength(40);
		expect(long.endsWith('…')).toBe(true);
	});

	it('returns unparseable text as it came', () => {
		expect(shortHost('not a url')).toBe('not a url');
	});

	it('prefers the link’s own label', () => {
		expect(linkText({ label: 'Grandma’s card', url: 'https://example.com' })).toBe(
			'Grandma’s card'
		);
		expect(linkText({ label: '  ', url: 'https://www.example.com/x' })).toBe('example.com/x');
		expect(linkText({ url: 'https://example.com' })).toBe('example.com');
	});
});

describe('checkLinkUrl', () => {
	it('accepts http and https addresses', () => {
		expect(checkLinkUrl('https://example.com/soup')).toEqual({
			ok: true,
			url: 'https://example.com/soup'
		});
		expect(checkLinkUrl(' http://example.com ')).toEqual({ ok: true, url: 'http://example.com/' });
	});

	it('adds https:// to a bare domain', () => {
		expect(checkLinkUrl('example.com/soup')).toEqual({
			ok: true,
			url: 'https://example.com/soup'
		});
	});

	it('refuses other schemes and non-addresses', () => {
		expect(checkLinkUrl('javascript:alert(1)').ok).toBe(false);
		expect(checkLinkUrl('data:text/html,hi').ok).toBe(false);
		expect(checkLinkUrl('ftp://example.com').ok).toBe(false);
		expect(checkLinkUrl('soup').ok).toBe(false);
		expect(checkLinkUrl('').ok).toBe(false);
		expect(checkLinkUrl(`https://example.com/${'a'.repeat(MENU_LIMITS.url)}`).ok).toBe(false);
	});
});

describe('tags', () => {
	it('cleans a single tag', () => {
		expect(cleanTag('  Fish   Sauce ')).toBe('fish sauce');
	});

	it('adds comma-separated tags, skipping blanks and duplicates', () => {
		expect(addTags(['rice'], 'Garlic, rice, ,  LIME ')).toEqual({
			tags: ['rice', 'garlic', 'lime'],
			error: null
		});
	});

	it('refuses tags that are too long but keeps the rest', () => {
		const result = addTags([], `${'x'.repeat(41)}, basil`);
		expect(result.tags).toEqual(['basil']);
		expect(result.error).toMatch(/40 characters/);
	});

	it('stops at 30 tags', () => {
		const full = Array.from({ length: 29 }, (_, i) => `tag ${i}`);
		const result = addTags(full, 'one, two, three');
		expect(result.tags).toHaveLength(30);
		expect(result.tags.at(-1)).toBe('one');
		expect(result.error).toMatch(/up to 30 tags/);
		expect(addTags(result.tags, 'rice').error).toMatch(/up to 30/);
	});

	it('does not complain about a duplicate when full', () => {
		const full = Array.from({ length: 30 }, (_, i) => `tag ${i}`);
		expect(addTags(full, 'TAG 3').error).toBeNull();
	});

	it('normalizes a whole list', () => {
		const many = Array.from({ length: 40 }, (_, i) => `T${i}`);
		expect(normalizeTagList([' Rice', 'rice', '', 'x'.repeat(41), 'Lime'])).toEqual([
			'rice',
			'lime'
		]);
		expect(normalizeTagList(many)).toHaveLength(30);
	});
});

describe('moveItem', () => {
	it('moves an item up or down without touching the original', () => {
		const list = ['a', 'b', 'c'];
		expect(moveItem(list, 2, 0)).toEqual(['c', 'a', 'b']);
		expect(moveItem(list, 0, 1)).toEqual(['b', 'a', 'c']);
		expect(list).toEqual(['a', 'b', 'c']);
	});

	it('ignores out-of-range moves', () => {
		expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
		expect(moveItem(['a', 'b'], 1, 2)).toEqual(['a', 'b']);
		expect(moveItem(['a'], 0, 0)).toEqual(['a']);
	});
});

describe('gridKeyMove', () => {
	it('moves along a row and wraps', () => {
		expect(gridKeyMove('ArrowRight', 0, 16, 4)).toBe(1);
		expect(gridKeyMove('ArrowRight', 15, 16, 4)).toBe(0);
		expect(gridKeyMove('ArrowLeft', 0, 16, 4)).toBe(15);
	});

	it('moves by a row for up and down', () => {
		expect(gridKeyMove('ArrowDown', 1, 16, 4)).toBe(5);
		expect(gridKeyMove('ArrowDown', 13, 16, 4)).toBe(1);
		expect(gridKeyMove('ArrowUp', 5, 16, 4)).toBe(1);
		expect(gridKeyMove('ArrowUp', 1, 16, 4)).toBe(13);
	});

	it('jumps to the ends and ignores other keys', () => {
		expect(gridKeyMove('Home', 7, 16, 4)).toBe(0);
		expect(gridKeyMove('End', 2, 16, 4)).toBe(15);
		expect(gridKeyMove('Enter', 2, 16, 4)).toBeNull();
		expect(gridKeyMove('ArrowRight', 0, 0)).toBeNull();
	});
});
