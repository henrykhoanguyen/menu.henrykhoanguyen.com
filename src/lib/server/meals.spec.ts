// Integration tests for the meal calendar, food diary, dish history and
// household endpoints: real migrations on in-memory SQLite, driven through the
// auth hook and the +server.ts handlers.

import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../../hooks.server';
import * as dishHistoryRoute from '../../routes/api/dishes/[id]/history/+server';
import * as dishRoute from '../../routes/api/dishes/[id]/+server';
import * as dishesRoute from '../../routes/api/dishes/+server';
import * as householdRoute from '../../routes/api/household/+server';
import * as mealRoute from '../../routes/api/meals/[id]/+server';
import * as mealsRoute from '../../routes/api/meals/+server';
import * as photosRoute from '../../routes/api/photos/+server';
import { addDaysIso, todayIso } from '$lib/calendar';
import type { SessionUser } from './auth';
import { latestPlanDate, parseCursor, parseMealInput } from './meals';
import { getHouseholdSyncVersion } from './sync';
import {
	TestCookies,
	createEvent,
	createTestDb,
	createTestR2,
	seedMember,
	type TestD1,
	type TestEventInit,
	type TestR2
} from './testing';

type Handler = (event: RequestEvent) => Response | Promise<Response>;

// A 1x1 lossless WebP.
const WEBP = new Uint8Array([
	0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
	0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe,
	0x07, 0x00
]);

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
	const response = await handle({ event, resolve: async (e) => handler(e) });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const body: any = response.headers.get('content-type')?.includes('json')
		? await response.json()
		: await response.text();
	return { response, status: response.status, body };
}

const version = (householdId = me.user.householdId) =>
	getHouseholdSyncVersion(db.d1, householdId) as Promise<number>;

async function newDish(body: Record<string, unknown> = { name: 'Pho' }, cookies = me.cookies) {
	const res = await call(dishesRoute.POST, '/api/dishes', { method: 'POST', body, cookies });
	expect(res.status).toBe(201);
	return res.body.id as string;
}

const post = (body: Record<string, unknown>, cookies = me.cookies) =>
	call(mealsRoute.POST, '/api/meals', { method: 'POST', body, cookies });

async function logMeal(body: Record<string, unknown>, cookies = me.cookies) {
	const res = await post(body, cookies);
	expect(res.status, JSON.stringify(res.body)).toBe(201);
	return res.body;
}

const getMeals = (query: string, cookies = me.cookies) =>
	call(mealsRoute.GET, `/api/meals?${query}`, { cookies });

const patch = (id: string, body: Record<string, unknown>, cookies = me.cookies) =>
	call(mealRoute.PATCH, `/api/meals/${id}`, { method: 'PATCH', params: { id }, body, cookies });

const getOne = (id: string, cookies = me.cookies) =>
	call(mealRoute.GET, `/api/meals/${id}`, { params: { id }, cookies });

const remove = (id: string, cookies = me.cookies) =>
	call(mealRoute.DELETE, `/api/meals/${id}`, { method: 'DELETE', params: { id }, cookies });

const history = (id: string, cookies = me.cookies) =>
	call(dishHistoryRoute.GET, `/api/dishes/${id}/history`, { params: { id }, cookies });

function mealPhoto(mealLogId: string, cookies = me.cookies) {
	const form = new FormData();
	form.set('file', new File([WEBP], 'photo', { type: 'image/webp' }));
	form.set('kind', 'meal');
	form.set('mealLogId', mealLogId);
	return call(photosRoute.POST, '/api/photos', { method: 'POST', form, cookies });
}

const today = todayIso();

describe('POST /api/meals', () => {
	it('logs a dish to a slot and bumps the sync version', async () => {
		const dishId = await newDish({ name: 'Pho', label: 'Soup', plateStyle: 'honey-bowl' });
		const before = await version();
		const meal = await logMeal({ mealDate: today, slot: 'dinner', dishId, note: '  Extra basil ' });
		expect(meal).toMatchObject({
			mealDate: today,
			slot: 'dinner',
			dishId,
			dish: {
				id: dishId,
				name: 'Pho',
				label: 'Soup',
				plateStyle: 'honey-bowl',
				plateShape: 'bowl',
				coverUrl: null
			},
			note: 'Extra basil',
			photos: [],
			createdBy: me.user.id
		});
		expect(meal.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(meal.createdAt).toBe(meal.updatedAt);
		expect(await version()).toBe(before + 1);
		expect(await version(them.user.householdId)).toBe(1);
	});

	it('logs a free-text meal without a dish', async () => {
		const meal = await logMeal({ mealDate: '2024-02-29', slot: 'snack', note: 'Clementines' });
		expect(meal).toMatchObject({ dishId: null, dish: null, note: 'Clementines' });
	});

	it('requires a valid date and slot', async () => {
		expect((await post({ slot: 'lunch', note: 'x' })).status).toBe(400);
		expect((await post({ mealDate: '2026-02-30', slot: 'lunch', note: 'x' })).status).toBe(400);
		expect((await post({ mealDate: '25/12/2026', slot: 'lunch', note: 'x' })).status).toBe(400);
		expect((await post({ mealDate: today, note: 'x' })).status).toBe(400);
		expect((await post({ mealDate: today, slot: 'brunch', note: 'x' })).status).toBe(400);
	});

	it('requires a dish or a note', async () => {
		const res = await post({ mealDate: today, slot: 'lunch', note: '   ' });
		expect(res.status).toBe(400);
		expect(res.body.error).toMatch(/dish/i);
		expect((await post({ mealDate: today, slot: 'lunch' })).status).toBe(400);
	});

	it('limits notes to 1000 characters', async () => {
		expect((await post({ mealDate: today, slot: 'lunch', note: 'a'.repeat(1001) })).status).toBe(
			400
		);
		expect((await post({ mealDate: today, slot: 'lunch', note: 'a'.repeat(1000) })).status).toBe(
			201
		);
		expect((await post({ mealDate: today, slot: 'lunch', note: 42 })).status).toBe(400);
	});

	it('accepts plans up to 6 months ahead and refuses later ones', async () => {
		const last = latestPlanDate();
		expect((await post({ mealDate: last, slot: 'dinner', note: 'Far off' })).status).toBe(201);
		const tooFar = await post({ mealDate: addDaysIso(last, 1), slot: 'dinner', note: 'Too far' });
		expect(tooFar.status).toBe(400);
		expect(tooFar.body.error).toMatch(/6 months/);
		expect((await post({ mealDate: '2099-01-01', slot: 'dinner', note: 'x' })).status).toBe(400);
	});

	it("refuses another household's dish with a 404", async () => {
		const theirDish = await newDish({ name: 'Secret stew' }, them.cookies);
		const before = await version();
		const res = await post({ mealDate: today, slot: 'dinner', dishId: theirDish });
		expect(res.status).toBe(404);
		expect((await post({ mealDate: today, slot: 'dinner', dishId: 'nope' })).status).toBe(404);
		expect(await version()).toBe(before);
	});

	it('needs a session', async () => {
		const res = await post(
			{ mealDate: today, slot: 'dinner', note: 'x' },
			new TestCookies() as TestCookies
		);
		expect(res.status).toBe(401);
	});
});

describe('the 6-month window with a fixed clock', () => {
	// 10:00 UTC on Dec 25; somewhere at UTC+14 it is already evening on Dec 25.
	const now = new Date('2026-12-25T10:00:00Z');

	it('allows any past date and up to today + 6 months', () => {
		expect(parseMealInput({ mealDate: '1990-01-01', slot: 'lunch' }, false, now).ok).toBe(true);
		expect(parseMealInput({ mealDate: '2027-06-25', slot: 'lunch' }, false, now).ok).toBe(true);
		expect(parseMealInput({ mealDate: '2027-06-27', slot: 'lunch' }, false, now).ok).toBe(false);
	});

	it('clamps a 31st to the end of the month six months on', () => {
		const aug31 = new Date('2026-08-31T00:00:00Z');
		expect(latestPlanDate(aug31)).toBe('2027-02-28');
		expect(parseMealInput({ mealDate: '2027-03-01', slot: 'lunch' }, false, aug31).ok).toBe(false);
	});
});

describe('GET /api/meals (range)', () => {
	it('returns meals in the range in date and slot order, with photos', async () => {
		const dishId = await newDish();
		const dinner = await logMeal({ mealDate: '2026-12-10', slot: 'dinner', dishId });
		const breakfast = await logMeal({ mealDate: '2026-12-10', slot: 'breakfast', note: 'Toast' });
		const earlier = await logMeal({ mealDate: '2026-12-01', slot: 'snack', note: 'Tea' });
		await logMeal({ mealDate: '2026-11-30', slot: 'lunch', note: 'Outside' });
		await logMeal({ mealDate: '2027-01-01', slot: 'lunch', note: 'Outside' });
		await logMeal({ mealDate: '2026-12-10', slot: 'dinner', note: 'Theirs' }, them.cookies);
		expect((await mealPhoto(dinner.id)).status).toBe(201);
		expect((await mealPhoto(dinner.id)).status).toBe(201);

		const res = await getMeals('from=2026-12-01&to=2026-12-31');
		expect(res.status).toBe(200);
		expect(res.body.meals.map((m: { id: string }) => m.id)).toEqual([
			earlier.id,
			breakfast.id,
			dinner.id
		]);
		const withPhotos = res.body.meals[2];
		expect(withPhotos.photos).toHaveLength(2);
		expect(withPhotos.photos[0]).toMatchObject({ kind: 'meal', mealLogId: dinner.id });
		expect(withPhotos.photos[0].url).toBe(`/api/photos/${withPhotos.photos[0].id}`);
	});

	it('says whether each dish cover is a cutout', async () => {
		const cover = async (dishId: string, isCutout?: string) => {
			const form = new FormData();
			form.set('file', new File([WEBP], 'photo', { type: 'image/webp' }));
			form.set('kind', 'dish_cover');
			form.set('dishId', dishId);
			if (isCutout !== undefined) form.set('isCutout', isCutout);
			const res = await call(photosRoute.POST, '/api/photos', { method: 'POST', form });
			expect(res.status).toBe(201);
		};
		const cutout = await newDish({ name: 'Bao' });
		const photo = await newDish({ name: 'Curry' });
		const bare = await newDish({ name: 'Pho' });
		await cover(cutout, 'true');
		await cover(photo);
		for (const [slot, dishId] of [
			['breakfast', cutout],
			['lunch', photo],
			['dinner', bare]
		]) {
			await logMeal({ mealDate: '2026-12-05', slot, dishId });
		}

		const res = await getMeals('from=2026-12-01&to=2026-12-31');
		const dishes = res.body.meals.map((m: { dish: { name: string; coverIsCutout: boolean } }) => [
			m.dish.name,
			m.dish.coverIsCutout
		]);
		expect(dishes).toEqual([
			['Bao', true],
			['Curry', false],
			['Pho', false]
		]);
		const timeline = await getMeals('mode=timeline&before=2027-01-01');
		expect(timeline.body.meals[0].dish).toMatchObject({ name: 'Pho', coverIsCutout: false });
		expect(timeline.body.meals[2].dish).toMatchObject({ name: 'Bao', coverIsCutout: true });
	});

	it('filters by dish', async () => {
		const pho = await newDish({ name: 'Pho' });
		const curry = await newDish({ name: 'Curry' });
		const a = await logMeal({ mealDate: '2026-12-05', slot: 'dinner', dishId: pho });
		await logMeal({ mealDate: '2026-12-06', slot: 'dinner', dishId: curry });
		const res = await getMeals(`from=2026-12-01&to=2026-12-31&dishId=${pho}`);
		expect(res.body.meals.map((m: { id: string }) => m.id)).toEqual([a.id]);
	});

	it('rejects bad ranges', async () => {
		expect((await getMeals('')).status).toBe(400);
		expect((await getMeals('from=2026-12-01')).status).toBe(400);
		expect((await getMeals('from=2026-12-31&to=2026-12-01')).status).toBe(400);
		expect((await getMeals('from=2020-01-01&to=2026-12-01')).status).toBe(400);
		expect((await getMeals('from=2026-02-30&to=2026-03-01')).status).toBe(400);
	});
});

describe('GET /api/meals?mode=timeline', () => {
	it('lists past meals newest first, skipping future plans', async () => {
		const old = await logMeal({ mealDate: '2025-06-01', slot: 'lunch', note: 'Old' });
		const lunch = await logMeal({ mealDate: today, slot: 'lunch', note: 'Lunch' });
		const dinner = await logMeal({ mealDate: today, slot: 'dinner', note: 'Dinner' });
		await logMeal({ mealDate: addDaysIso(today, 30), slot: 'dinner', note: 'Plan' });
		const res = await getMeals('mode=timeline');
		expect(res.status).toBe(200);
		expect(res.body.meals.map((m: { id: string }) => m.id)).toEqual([dinner.id, lunch.id, old.id]);
		expect(res.body.nextCursor).toBeNull();
	});

	it('pages with nextCursor without skipping meals on the same day', async () => {
		const ids: string[] = [];
		for (const slot of ['breakfast', 'lunch', 'dinner', 'snack']) {
			ids.unshift((await logMeal({ mealDate: '2026-01-10', slot, note: slot })).id);
		}
		ids.push((await logMeal({ mealDate: '2026-01-09', slot: 'dinner', note: 'Earlier' })).id);

		const first = await getMeals('mode=timeline&limit=3');
		expect(first.body.meals.map((m: { id: string }) => m.id)).toEqual(ids.slice(0, 3));
		expect(first.body.nextCursor).toEqual(expect.any(String));
		const second = await getMeals(
			`mode=timeline&limit=3&before=${encodeURIComponent(first.body.nextCursor)}`
		);
		expect(second.body.meals.map((m: { id: string }) => m.id)).toEqual(ids.slice(3));
		expect(second.body.nextCursor).toBeNull();
	});

	it('accepts a plain date or ISO timestamp as the cursor', async () => {
		await logMeal({ mealDate: '2026-01-10', slot: 'dinner', note: 'a' });
		const b = await logMeal({ mealDate: '2026-01-09', slot: 'dinner', note: 'b' });
		const byDate = await getMeals('mode=timeline&before=2026-01-10');
		expect(byDate.body.meals.map((m: { id: string }) => m.id)).toEqual([b.id]);
		const byIso = await getMeals('mode=timeline&before=2026-01-09T23:00:00.000Z');
		expect(byIso.body.meals.map((m: { id: string }) => m.id)).toEqual([b.id]);
		expect(parseCursor('garbage')).toBeNull();
		expect((await getMeals('mode=timeline&before=garbage')).status).toBe(400);
	});

	it('filters by dish and slot, caps the limit, and stays in the household', async () => {
		const pho = await newDish();
		const a = await logMeal({ mealDate: '2026-01-02', slot: 'dinner', dishId: pho });
		await logMeal({ mealDate: '2026-01-03', slot: 'lunch', note: 'Sandwich' });
		await logMeal({ mealDate: '2026-01-03', slot: 'dinner', note: 'Theirs' }, them.cookies);
		const byDish = await getMeals(`mode=timeline&dishId=${pho}`);
		expect(byDish.body.meals.map((m: { id: string }) => m.id)).toEqual([a.id]);
		const bySlot = await getMeals('mode=timeline&slot=dinner');
		expect(bySlot.body.meals.map((m: { id: string }) => m.id)).toEqual([a.id]);
		expect((await getMeals('mode=timeline&slot=brunch')).status).toBe(400);
		expect((await getMeals('mode=timeline&limit=0')).status).toBe(400);
		expect((await getMeals('mode=timeline&limit=abc')).status).toBe(400);
		expect((await getMeals('mode=timeline&limit=1000')).status).toBe(200);
	});
});

describe('GET/PATCH/DELETE /api/meals/[id]', () => {
	it("returns a meal, but not another household's", async () => {
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		expect((await getOne(meal.id)).body).toMatchObject({ id: meal.id, note: 'Soup' });
		expect((await getOne(meal.id, them.cookies)).status).toBe(404);
		expect((await getOne('nope')).status).toBe(404);
	});

	it('updates fields, keeps the rest, and bumps the sync version', async () => {
		const dishId = await newDish();
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		const before = await version();
		const res = await patch(meal.id, { slot: 'dinner', dishId, mealDate: '2026-12-01' });
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			slot: 'dinner',
			dishId,
			mealDate: '2026-12-01',
			note: 'Soup',
			dish: { name: 'Pho' }
		});
		expect(await version()).toBe(before + 1);

		const cleared = await patch(meal.id, { note: null });
		expect(cleared.body).toMatchObject({ note: null, dishId });
		expect((await patch(meal.id, { dishId: null })).status).toBe(400);
		expect((await patch(meal.id, { dishId: null, note: 'Leftovers' })).body).toMatchObject({
			dishId: null,
			dish: null,
			note: 'Leftovers'
		});
	});

	it('validates updates', async () => {
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		const theirDish = await newDish({ name: 'Stew' }, them.cookies);
		expect((await patch(meal.id, {})).status).toBe(400);
		expect((await patch(meal.id, { slot: 'tea' })).status).toBe(400);
		expect((await patch(meal.id, { mealDate: addDaysIso(latestPlanDate(), 1) })).status).toBe(400);
		expect((await patch(meal.id, { dishId: theirDish })).status).toBe(404);
		expect((await patch(meal.id, { note: '' })).status).toBe(400);
	});

	it("cannot touch another household's meal", async () => {
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		const before = await version(them.user.householdId);
		expect((await patch(meal.id, { note: 'Hacked' }, them.cookies)).status).toBe(404);
		expect((await remove(meal.id, them.cookies)).status).toBe(404);
		expect((await getOne(meal.id)).body.note).toBe('Soup');
		expect(await version(them.user.householdId)).toBe(before);
	});

	it('deletes the meal, its photo rows and R2 objects', async () => {
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		const photo = (await mealPhoto(meal.id)).body;
		await mealPhoto(meal.id);
		expect(r2.objects.size).toBe(2);
		const before = await version();

		const res = await remove(meal.id);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ deleted: true });
		expect(r2.objects.size).toBe(0);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM photos').get()).toEqual({ n: 0 });
		expect(db.sqlite.prepare('SELECT id FROM photos WHERE id = ?').get(photo.id)).toBeUndefined();
		expect((await getOne(meal.id)).status).toBe(404);
		expect(await version()).toBe(before + 1);
		expect((await remove(meal.id)).status).toBe(404);
	});

	it('still deletes when photo storage is missing', async () => {
		const meal = await logMeal({ mealDate: today, slot: 'lunch', note: 'Soup' });
		const res = await call(mealRoute.DELETE, `/api/meals/${meal.id}`, {
			method: 'DELETE',
			params: { id: meal.id },
			r2: null
		});
		expect(res.status).toBe(200);
	});

	it('keeps the meal as a note-less entry when its dish is deleted', async () => {
		const dishId = await newDish();
		const meal = await logMeal({ mealDate: today, slot: 'dinner', dishId });
		await call(dishRoute.DELETE, `/api/dishes/${dishId}`, {
			method: 'DELETE',
			params: { id: dishId }
		});
		expect((await getOne(meal.id)).body).toMatchObject({ dishId: null, dish: null });
	});
});

describe('GET /api/dishes/[id]/history', () => {
	it('counts cooks and lists date stamps newest first', async () => {
		const dishId = await newDish();
		const other = await newDish({ name: 'Curry' });
		const a = await logMeal({ mealDate: '2026-11-01', slot: 'dinner', dishId });
		const b = await logMeal({ mealDate: '2026-12-01', slot: 'lunch', dishId });
		const c = await logMeal({ mealDate: '2026-12-01', slot: 'dinner', dishId });
		await logMeal({ mealDate: '2026-12-02', slot: 'dinner', dishId: other });

		const res = await history(dishId);
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			dishId,
			cookCount: 3,
			lastCookedDate: '2026-12-01',
			dates: ['2026-12-01', '2026-11-01']
		});
		expect(res.body.entries.map((m: { id: string }) => m.id)).toEqual([c.id, b.id, a.id]);

		// The dish list agrees.
		const dish = await call(dishRoute.GET, `/api/dishes/${dishId}`, { params: { id: dishId } });
		expect(dish.body).toMatchObject({ cookCount: 3, lastCookedDate: '2026-12-01' });
	});

	it('is empty for a new dish', async () => {
		const dishId = await newDish();
		expect((await history(dishId)).body).toEqual({
			dishId,
			cookCount: 0,
			lastCookedDate: null,
			dates: [],
			entries: []
		});
	});

	it("is a 404 for another household's dish", async () => {
		const theirDish = await newDish({ name: 'Stew' }, them.cookies);
		expect((await history(theirDish)).status).toBe(404);
		expect((await history('nope')).status).toBe(404);
	});
});

describe('/api/household', () => {
	const patchHousehold = (body: Record<string, unknown>, cookies = me.cookies) =>
		call(householdRoute.PATCH, '/api/household', { method: 'PATCH', body, cookies });

	it('returns the household with its week start', async () => {
		const res = await call(householdRoute.GET, '/api/household');
		expect(res.body).toEqual({
			id: me.user.householdId,
			name: "Henry's household",
			weekStart: 'mon',
			syncVersion: 1,
			members: [{ id: me.user.id, name: 'Henry', role: 'owner' }]
		});
	});

	it('updates the week start and bumps the sync version', async () => {
		const res = await patchHousehold({ weekStart: 'sun' });
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ weekStart: 'sun', syncVersion: 2 });
		expect(
			(await call(householdRoute.GET, '/api/household', { cookies: them.cookies })).body
		).toMatchObject({ weekStart: 'mon', syncVersion: 1 });
		expect((await patchHousehold({ weekStart: 'sat' })).status).toBe(400);
		expect((await patchHousehold({})).status).toBe(400);
	});

	it('lets members change the week start but only owners rename', async () => {
		const memberId = crypto.randomUUID();
		db.sqlite
			.prepare(
				`INSERT INTO users (id, household_id, email, name, password_hash, role)
				 VALUES (?, ?, 'm@example.com', 'Mem', 'x', 'member')`
			)
			.run(memberId, me.user.householdId);
		const member: SessionUser = { ...me.user, id: memberId, role: 'member' };
		// The hook resolves the user from a cookie, so drive the handler directly.
		const direct = async (body: Record<string, unknown>) => {
			const event = createEvent('/api/household', { db, r2, method: 'PATCH', body, user: member });
			return householdRoute.PATCH(event as Parameters<typeof householdRoute.PATCH>[0]);
		};
		expect((await direct({ weekStart: 'sun' })).status).toBe(200);
		expect((await direct({ name: 'Mine now' })).status).toBe(403);
		const renamed = await patchHousehold({ name: '  The   Table ' });
		expect(renamed.body.name).toBe('The Table');
		expect((await patchHousehold({ name: ' ' })).status).toBe(400);
	});
});
