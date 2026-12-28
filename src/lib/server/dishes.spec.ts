// Integration tests for the dish API: real migrations on in-memory SQLite,
// driven through the auth hook and the +server.ts handlers.

import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../../hooks.server';
import * as dishRoute from '../../routes/api/dishes/[id]/+server';
import * as dishesRoute from '../../routes/api/dishes/+server';
import * as labelsRoute from '../../routes/api/labels/+server';
import { DEFAULT_PLATE_ID } from '$lib/plates';
import type { SessionUser } from './auth';
import { cleanHttpUrl, normalizeTags } from './dishes';
import { getHouseholdSyncVersion } from './sync';
import {
	TestCookies,
	createEvent,
	createTestDb,
	createTestR2,
	migrationFiles,
	seedMember,
	type TestD1,
	type TestEventInit,
	type TestR2
} from './testing';

type Handler = (event: RequestEvent) => Response | Promise<Response>;

let db: TestD1;
let r2: TestR2;
let me: { user: SessionUser; cookies: TestCookies };
let them: { user: SessionUser; cookies: TestCookies };

beforeEach(async () => {
	db = createTestDb();
	r2 = createTestR2();
	me = await seedMember(db, 'Henry', 'henry@example.com');
	them = await seedMember(db, 'Other', 'other@example.com');
});

async function call(handler: Handler, path: string, init: TestEventInit = {}) {
	const event = createEvent(path, { db, r2, cookies: me.cookies, ...init });
	const response = await handle({ event, resolve: (e) => handler(e) });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const body: any = response.headers.get('content-type')?.includes('json')
		? await response.json()
		: await response.text();
	return { response, status: response.status, body };
}

async function create(body: Record<string, unknown>, cookies = me.cookies) {
	const res = await call(dishesRoute.POST, '/api/dishes', { method: 'POST', body, cookies });
	expect(res.status, JSON.stringify(res.body)).toBe(201);
	return res.body;
}

const list = async (query = '', cookies = me.cookies) =>
	(await call(dishesRoute.GET, `/api/dishes${query}`, { cookies })).body.dishes as {
		id: string;
		name: string;
		cookCount: number;
	}[];

const version = (householdId = me.user.householdId) =>
	getHouseholdSyncVersion(db.d1, householdId) as Promise<number>;

function logMeal(dishId: string, date: string, householdId = me.user.householdId) {
	const id = crypto.randomUUID();
	db.sqlite
		.prepare(
			`INSERT INTO meal_logs (id, household_id, meal_date, slot, dish_id) VALUES (?, ?, ?, 'dinner', ?)`
		)
		.run(id, householdId, date, dishId);
	return id;
}

describe('migrations', () => {
	it('applies every migration in order and adds recipe columns', () => {
		expect(migrationFiles()[0]).toMatch(/^0001_/);
		expect(migrationFiles()).toContain('0002_dish_recipe.sql');
		const columns = (
			db.sqlite.prepare('PRAGMA table_info(dishes)').all() as { name: string }[]
		).map((c) => c.name);
		expect(columns).toEqual(expect.arrayContaining(['steps', 'links', 'notes', 'source_url']));
	});

	it('adds is_cutout to photos, defaulting to 0 and refusing other values', () => {
		expect(migrationFiles()).toContain('0003_photo_cutout.sql');
		db.sqlite
			.prepare(`INSERT INTO dishes (id, household_id, name) VALUES ('d1', ?, 'Soup')`)
			.run(me.user.householdId);
		const insert = (id: string, isCutout?: number) =>
			db.sqlite
				.prepare(
					`INSERT INTO photos (id, household_id, dish_id, r2_key, kind, sort_order, mime_type, byte_size${isCutout === undefined ? '' : ', is_cutout'})
					 VALUES (?, ?, 'd1', ?, 'dish_step', 0, 'image/png', 10${isCutout === undefined ? '' : ', ?'})`
				)
				.run(id, me.user.householdId, `k/${id}`, ...(isCutout === undefined ? [] : [isCutout]));
		insert('p1');
		expect(db.sqlite.prepare(`SELECT is_cutout FROM photos WHERE id = 'p1'`).get()).toEqual({
			is_cutout: 0
		});
		expect(() => insert('p2', 2)).toThrow();
	});

	it('defaults steps and links to empty JSON arrays', () => {
		db.sqlite
			.prepare(`INSERT INTO dishes (id, household_id, name) VALUES ('d1', ?, 'Soup')`)
			.run(me.user.householdId);
		expect(db.sqlite.prepare(`SELECT steps, links FROM dishes WHERE id = 'd1'`).get()).toEqual({
			steps: '[]',
			links: '[]'
		});
	});
});

describe('POST /api/dishes', () => {
	it('creates a dish with defaults and bumps the sync version', async () => {
		const before = await version();
		const dish = await create({ name: '  Mushroom   Risotto ' });
		expect(dish).toMatchObject({
			name: 'Mushroom Risotto',
			label: null,
			plateStyle: DEFAULT_PLATE_ID,
			plateShape: 'round',
			notes: null,
			sourceUrl: null,
			steps: [],
			links: [],
			tags: [],
			coverPhotoId: null,
			coverUrl: null,
			photos: [],
			cookCount: 0,
			lastCookedDate: null,
			stepPhotoCount: 0,
			createdBy: me.user.id
		});
		expect(dish.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(await version()).toBe(before + 1);
		expect(await version(them.user.householdId)).toBe(1);
	});

	it('stores every field', async () => {
		const dish = await create({
			name: 'Pho',
			label: ' Soup ',
			plateStyle: 'honey-bowl',
			notes: 'Charred onion matters.',
			sourceUrl: 'https://example.com/pho',
			steps: ['Char the onion', '  ', 'Simmer 6 hours'],
			links: [{ label: 'Video', url: 'https://example.com/v' }, { url: 'http://example.org/x' }],
			tags: ['Beef', 'star anise', 'beef', ' Noodles ']
		});
		expect(dish).toMatchObject({
			label: 'Soup',
			plateStyle: 'honey-bowl',
			plateShape: 'bowl',
			notes: 'Charred onion matters.',
			sourceUrl: 'https://example.com/pho',
			steps: ['Char the onion', 'Simmer 6 hours'],
			links: [{ label: 'Video', url: 'https://example.com/v' }, { url: 'http://example.org/x' }],
			tags: ['beef', 'noodles', 'star anise']
		});
	});

	it('accepts an explicit plate shape', async () => {
		const dish = await create({ name: 'Tart', plateStyle: 'sage-coupe', plateShape: 'scalloped' });
		expect(dish.plateShape).toBe('scalloped');
	});

	it.each([
		[{}, 'name'],
		[{ name: '   ' }, 'name'],
		[{ name: 'x'.repeat(121) }, 'name'],
		[{ name: 'A', label: 'x'.repeat(41) }, 'label'],
		[{ name: 'A', plateStyle: 'paper-plate' }, 'plate'],
		[{ name: 'A', plateShape: 'triangle' }, 'shape'],
		[{ name: 'A', notes: 'x'.repeat(4001) }, 'notes'],
		[{ name: 'A', sourceUrl: 'javascript:alert(1)' }, 'source'],
		[{ name: 'A', sourceUrl: 'data:text/html,<script>' }, 'source'],
		[{ name: 'A', sourceUrl: 'ftp://example.com' }, 'source'],
		[{ name: 'A', links: [{ url: 'javascript:alert(1)' }] }, 'link'],
		[{ name: 'A', links: [{ url: 'data:image/png;base64,AAAA' }] }, 'link'],
		[{ name: 'A', links: Array.from({ length: 11 }, () => ({ url: 'https://e.com' })) }, 'link'],
		[{ name: 'A', steps: Array.from({ length: 31 }, (_, i) => `Step ${i}`) }, 'step'],
		[{ name: 'A', steps: ['x'.repeat(501)] }, 'step'],
		[{ name: 'A', steps: 'stir' }, 'step'],
		[{ name: 'A', tags: ['x'.repeat(41)] }, 'tag'],
		[{ name: 'A', tags: 'beef' }, 'tag'],
		[{ name: 'A', tags: [1] }, 'tag']
	])('rejects invalid input %#', async (body, word) => {
		const before = await version();
		const res = await call(dishesRoute.POST, '/api/dishes', { method: 'POST', body });
		expect(res.status).toBe(400);
		expect(res.body.error.toLowerCase()).toContain(word);
		expect(await version()).toBe(before);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM dishes').get()).toEqual({ n: 0 });
	});

	it('allows exactly 30 tags after normalisation and refuses 31', async () => {
		const thirty = Array.from({ length: 30 }, (_, i) => `Tag ${i}`);
		const dish = await create({
			name: 'Many',
			tags: [...thirty, ...thirty.map((t) => t.toUpperCase())]
		});
		expect(dish.tags).toHaveLength(30);
		const res = await call(dishesRoute.POST, '/api/dishes', {
			method: 'POST',
			body: { name: 'Too many', tags: [...thirty, 'one more'] }
		});
		expect(res.status).toBe(400);
		expect(res.body.error).toContain('30');
	});

	it('allows 30 steps and 10 links', async () => {
		const dish = await create({
			name: 'Long',
			steps: Array.from({ length: 30 }, (_, i) => `Step ${i}`),
			links: Array.from({ length: 10 }, (_, i) => ({ url: `https://e.com/${i}` }))
		});
		expect(dish.steps).toHaveLength(30);
		expect(dish.links).toHaveLength(10);
	});

	it('requires a session', async () => {
		const res = await call(dishesRoute.POST, '/api/dishes', {
			method: 'POST',
			body: { name: 'A' },
			cookies: new TestCookies()
		});
		expect(res.status).toBe(401);
	});
});

describe('validation helpers', () => {
	it('only keeps http and https URLs', () => {
		expect(cleanHttpUrl('https://example.com/a b')).toBe('https://example.com/a%20b');
		expect(cleanHttpUrl(' HTTP://Example.com ')).toBe('http://example.com/');
		for (const bad of [
			'javascript:alert(1)',
			'JavaScript:alert(1)',
			'data:,x',
			'file:///etc',
			'/relative',
			'https://',
			42
		]) {
			expect(cleanHttpUrl(bad), String(bad)).toBeNull();
		}
	});

	it('normalises tags', () => {
		expect(normalizeTags([' Fish  Sauce ', 'fish sauce', '', 'LIME'])).toEqual({
			ok: true,
			value: ['fish sauce', 'lime']
		});
	});
});

describe('GET /api/dishes', () => {
	let risotto: string, pho: string, salad: string;

	beforeEach(async () => {
		risotto = (
			await create({ name: 'Mushroom Risotto', label: 'Mains', tags: ['rice', 'mushroom'] })
		).id;
		pho = (
			await create({
				name: 'Pho',
				label: 'Soup',
				tags: ['beef', 'noodles'],
				notes: 'Lots of basil'
			})
		).id;
		salad = (await create({ name: 'apple salad', label: 'Sides', tags: ['apple'] })).id;
		logMeal(pho, '2026-12-01');
		logMeal(pho, '2026-12-10');
		logMeal(salad, '2026-12-05');
		await create({ name: 'Secret', tags: ['rice'] }, them.cookies);
	});

	it('lists only this household, newest first, with tags and cook counts', async () => {
		const dishes = await list();
		expect(dishes.map((d) => d.id)).toEqual([salad, pho, risotto]);
		const phoDish = dishes.find((d) => d.id === pho)!;
		expect(phoDish).toMatchObject({
			tags: ['beef', 'noodles'],
			cookCount: 2,
			lastCookedDate: '2026-12-10'
		});
		expect(phoDish).not.toHaveProperty('photos');
	});

	it('sorts by name and by most cooked', async () => {
		expect((await list('?sort=name')).map((d) => d.name)).toEqual([
			'apple salad',
			'Mushroom Risotto',
			'Pho'
		]);
		expect((await list('?sort=most_cooked')).map((d) => d.id)).toEqual([pho, salad, risotto]);
		const bad = await call(dishesRoute.GET, '/api/dishes?sort=random');
		expect(bad.status).toBe(400);
	});

	it('searches name, label, notes and tags case-insensitively', async () => {
		expect((await list('?q=RISOTTO')).map((d) => d.id)).toEqual([risotto]);
		expect((await list('?q=soup')).map((d) => d.id)).toEqual([pho]);
		expect((await list('?q=basil')).map((d) => d.id)).toEqual([pho]);
		expect((await list('?q=nood')).map((d) => d.id)).toEqual([pho]);
		expect((await list('?q=rice')).map((d) => d.id)).toEqual([risotto]);
		expect(await list('?q=secret')).toEqual([]);
		expect(await list('?q=%25')).toEqual([]);
	});

	it('filters by exact label and tag', async () => {
		expect((await list('?label=Soup')).map((d) => d.id)).toEqual([pho]);
		expect(await list('?label=Sou')).toEqual([]);
		expect((await list('?tag=Apple')).map((d) => d.id)).toEqual([salad]);
		expect(await list('?tag=appl')).toEqual([]);
		expect((await list('?tag=rice&q=mush')).map((d) => d.id)).toEqual([risotto]);
	});

	it('requires a session', async () => {
		const res = await call(dishesRoute.GET, '/api/dishes', { cookies: new TestCookies() });
		expect(res.status).toBe(401);
	});
});

describe('/api/dishes/[id]', () => {
	it('returns detail with cook stats, and 404 across households', async () => {
		const dish = await create({ name: 'Pho', tags: ['beef'] });
		logMeal(dish.id, '2026-11-02');
		logMeal(dish.id, '2026-12-20');
		const res = await call(dishRoute.GET, `/api/dishes/${dish.id}`, { params: { id: dish.id } });
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			id: dish.id,
			cookCount: 2,
			lastCookedDate: '2026-12-20',
			photos: []
		});

		const other = await call(dishRoute.GET, `/api/dishes/${dish.id}`, {
			params: { id: dish.id },
			cookies: them.cookies
		});
		expect(other.status).toBe(404);
		const missing = await call(dishRoute.GET, '/api/dishes/nope', { params: { id: 'nope' } });
		expect(missing.status).toBe(404);
	});

	it('patches fields partially, replaces tags and bumps the version', async () => {
		const dish = await create({
			name: 'Pho',
			label: 'Soup',
			tags: ['beef', 'noodles'],
			notes: 'keep'
		});
		const before = await version();
		const res = await call(dishRoute.PATCH, `/api/dishes/${dish.id}`, {
			method: 'PATCH',
			params: { id: dish.id },
			body: { name: 'Pho Bo', tags: ['Beef', 'Brisket'], plateStyle: 'ash-bowl', steps: ['Simmer'] }
		});
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			name: 'Pho Bo',
			label: 'Soup',
			notes: 'keep',
			tags: ['beef', 'brisket'],
			plateStyle: 'ash-bowl',
			plateShape: 'bowl',
			steps: ['Simmer']
		});
		expect(res.body.updatedAt >= dish.updatedAt).toBe(true);
		expect(await version()).toBe(before + 1);

		const cleared = await call(dishRoute.PATCH, `/api/dishes/${dish.id}`, {
			method: 'PATCH',
			params: { id: dish.id },
			body: { label: null, notes: '', sourceUrl: null, tags: [] }
		});
		expect(cleared.body).toMatchObject({ label: null, notes: null, sourceUrl: null, tags: [] });
	});

	it('rejects invalid patches without writing', async () => {
		const dish = await create({ name: 'Pho', tags: ['beef'] });
		const before = await version();
		for (const body of [
			{ name: '' },
			{ sourceUrl: 'javascript:alert(1)' },
			{ tags: Array.from({ length: 31 }, (_, i) => `t${i}`) },
			{ coverPhotoId: 'not-a-photo' },
			{}
		]) {
			const res = await call(dishRoute.PATCH, `/api/dishes/${dish.id}`, {
				method: 'PATCH',
				params: { id: dish.id },
				body
			});
			expect(res.status, JSON.stringify(body)).toBe(400);
		}
		expect(await version()).toBe(before);
		const detail = await call(dishRoute.GET, `/api/dishes/${dish.id}`, { params: { id: dish.id } });
		expect(detail.body.tags).toEqual(['beef']);
	});

	it("cannot patch or delete another household's dish", async () => {
		const dish = await create({ name: 'Theirs', tags: ['secret'] }, them.cookies);
		const patch = await call(dishRoute.PATCH, `/api/dishes/${dish.id}`, {
			method: 'PATCH',
			params: { id: dish.id },
			body: { name: 'Mine now', tags: [] }
		});
		expect(patch.status).toBe(404);
		const del = await call(dishRoute.DELETE, `/api/dishes/${dish.id}`, {
			method: 'DELETE',
			params: { id: dish.id }
		});
		expect(del.status).toBe(404);
		const theirs = await call(dishRoute.GET, `/api/dishes/${dish.id}`, {
			params: { id: dish.id },
			cookies: them.cookies
		});
		expect(theirs.body).toMatchObject({ name: 'Theirs', tags: ['secret'] });
	});

	it('deletes a dish with its tags and bumps the version', async () => {
		const dish = await create({ name: 'Pho', tags: ['beef'] });
		const meal = logMeal(dish.id, '2026-12-01');
		const before = await version();
		const res = await call(dishRoute.DELETE, `/api/dishes/${dish.id}`, {
			method: 'DELETE',
			params: { id: dish.id }
		});
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ deleted: true });
		expect(await version()).toBe(before + 1);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM dish_tags').get()).toEqual({ n: 0 });
		// The meal stays in the calendar, just without its dish.
		expect(db.sqlite.prepare('SELECT dish_id FROM meal_logs WHERE id = ?').get(meal)).toEqual({
			dish_id: null
		});
		const again = await call(dishRoute.DELETE, `/api/dishes/${dish.id}`, {
			method: 'DELETE',
			params: { id: dish.id }
		});
		expect(again.status).toBe(404);
	});
});

describe('GET /api/labels', () => {
	it('returns distinct labels and tags with counts for this household only', async () => {
		await create({ name: 'A', label: 'Soup', tags: ['beef', 'lime'] });
		await create({ name: 'B', label: 'Soup', tags: ['beef'] });
		await create({ name: 'C', label: 'Mains' });
		await create({ name: 'D' });
		await create({ name: 'E', label: 'Hidden', tags: ['hidden'] }, them.cookies);
		const res = await call(labelsRoute.GET, '/api/labels');
		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			labels: [
				{ label: 'Soup', count: 2 },
				{ label: 'Mains', count: 1 }
			],
			tags: [
				{ tag: 'beef', count: 2 },
				{ tag: 'lime', count: 1 }
			]
		});
	});
});
