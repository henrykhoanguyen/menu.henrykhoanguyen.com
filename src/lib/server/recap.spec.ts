// Integration tests for GET /api/recap and the household member list on
// GET /api/household: real migrations on in-memory SQLite, driven through the
// auth hook and the +server.ts handlers.

import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../../hooks.server';
import * as householdRoute from '../../routes/api/household/+server';
import * as recapRoute from '../../routes/api/recap/+server';
import type { SessionUser } from './auth';
import { parseRecapYear } from './recap';
import {
	TestCookies,
	createEvent,
	createTestDb,
	seedMember,
	type TestD1,
	type TestEventInit
} from './testing';

type Handler = (event: RequestEvent) => Response | Promise<Response>;

let db: TestD1;
let me: { user: SessionUser; cookies: TestCookies };
let them: { user: SessionUser; cookies: TestCookies };

beforeEach(async () => {
	db = createTestDb();
	me = await seedMember(db, 'Henry', 'henry@example.com');
	them = await seedMember(db, 'Other', 'other@example.com');
});

async function call(handler: Handler, path: string, init: TestEventInit = {}) {
	const event = createEvent(path, { db, cookies: me.cookies, ...init });
	const response = await handle({ event, resolve: (e) => handler(e) });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const body: any = await response.json();
	return { status: response.status, body };
}

function addDish(householdId: string, name: string, label: string | null = null): string {
	const id = crypto.randomUUID();
	db.sqlite
		.prepare(
			`INSERT INTO dishes (id, household_id, name, label, plate_style, plate_shape)
			 VALUES (?, ?, ?, ?, 'sage-coupe', 'coupe')`
		)
		.run(id, householdId, name, label);
	return id;
}

function addMeal(
	householdId: string,
	mealDate: string,
	dishId: string | null,
	slot = 'dinner',
	photos = 0
): string {
	const id = crypto.randomUUID();
	db.sqlite
		.prepare(
			`INSERT INTO meal_logs (id, household_id, meal_date, slot, dish_id, note)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.run(id, householdId, mealDate, slot, dishId, dishId ? null : 'Leftovers');
	for (let i = 0; i < photos; i++) {
		db.sqlite
			.prepare(
				`INSERT INTO photos (id, household_id, meal_log_id, r2_key, kind, sort_order, mime_type, byte_size)
				 VALUES (?, ?, ?, ?, 'meal', ?, 'image/webp', 10)`
			)
			.run(crypto.randomUUID(), householdId, id, `k/${id}/${i}`, i);
	}
	return id;
}

describe('GET /api/recap', () => {
	it('sums up the year for this household only', async () => {
		const pho = addDish(me.user.householdId, 'Pho', 'Soup');
		const curry = addDish(me.user.householdId, 'Curry', 'Weeknight');
		addMeal(me.user.householdId, '2026-03-01', pho, 'dinner', 2);
		addMeal(me.user.householdId, '2026-03-02', pho, 'lunch', 1);
		addMeal(me.user.householdId, '2026-03-03', curry, 'dinner');
		addMeal(me.user.householdId, '2026-07-04', null, 'snack');
		addMeal(me.user.householdId, '2025-12-31', pho, 'dinner', 3);
		// Another household's meals never show up.
		const theirs = addDish(them.user.householdId, 'Secret stew');
		addMeal(them.user.householdId, '2026-03-01', theirs, 'dinner', 4);
		addMeal(them.user.householdId, '2019-05-05', theirs);

		const res = await call(recapRoute.GET, '/api/recap?year=2026');
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			year: 2026,
			availableYears: [2026, 2025],
			totalMeals: 4,
			uniqueDays: 4,
			uniqueDishes: 2,
			totalPhotos: 3,
			slotBreakdown: { breakfast: 0, lunch: 1, dinner: 2, snack: 1 },
			busiestMonth: { month: 3, label: 'Mar', count: 3 },
			topLabels: [
				{ label: 'Soup', count: 2 },
				{ label: 'Weeknight', count: 1 }
			],
			longestStreakDays: 3
		});
		expect(res.body.topDishes[0]).toEqual({
			dishId: pho,
			name: 'Pho',
			label: 'Soup',
			plateStyle: 'sage-coupe',
			plateShape: 'coupe',
			coverUrl: null,
			coverIsCutout: false,
			count: 2
		});
		expect(JSON.stringify(res.body)).not.toContain('Secret stew');
	});

	it('filters by year and defaults to this year', async () => {
		const pho = addDish(me.user.householdId, 'Pho');
		addMeal(me.user.householdId, '2025-06-01', pho, 'dinner', 1);
		const thisYear = new Date().getFullYear();
		addMeal(me.user.householdId, `${thisYear}-01-02`, pho);

		const last = await call(recapRoute.GET, '/api/recap?year=2025');
		expect(last.body).toMatchObject({ year: 2025, totalMeals: 1, totalPhotos: 1 });

		const current = await call(recapRoute.GET, '/api/recap');
		expect(current.body).toMatchObject({ year: thisYear, totalMeals: 1, totalPhotos: 0 });
		expect(current.body.availableYears).toContain(2025);
	});

	it('returns an empty recap for a quiet year', async () => {
		const res = await call(recapRoute.GET, '/api/recap?year=2030');
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			year: 2030,
			availableYears: [2030],
			totalMeals: 0,
			topDishes: [],
			busiestMonth: null
		});
	});

	it.each(['1999', '2101', '26', 'twenty', '2026.5', '02026'])(
		'refuses year=%s with a 400',
		async (year) => {
			const res = await call(recapRoute.GET, `/api/recap?year=${year}`);
			expect(res.status).toBe(400);
			expect(res.body.error).toMatch(/year/i);
		}
	);

	it('needs a signed-in member', async () => {
		const res = await call(recapRoute.GET, '/api/recap', { cookies: new TestCookies() });
		expect(res.status).toBe(401);
	});

	it('parses the year parameter', () => {
		const now = new Date(2026, 11, 25);
		expect(parseRecapYear(null, now)).toEqual({ ok: true, value: 2026 });
		expect(parseRecapYear(' ', now)).toEqual({ ok: true, value: 2026 });
		expect(parseRecapYear('2000', now)).toEqual({ ok: true, value: 2000 });
		expect(parseRecapYear('2100', now)).toEqual({ ok: true, value: 2100 });
		expect(parseRecapYear('3000', now).ok).toBe(false);
	});
});

describe('recap covers', () => {
	function setCover(householdId: string, dishId: string, isCutout: number) {
		const id = crypto.randomUUID();
		db.sqlite
			.prepare(
				`INSERT INTO photos (id, household_id, dish_id, r2_key, kind, sort_order, mime_type, byte_size, is_cutout)
				 VALUES (?, ?, ?, ?, 'dish_cover', 0, 'image/png', 10, ?)`
			)
			.run(id, householdId, dishId, `k/${id}`, isCutout);
		db.sqlite.prepare('UPDATE dishes SET cover_photo_id = ? WHERE id = ?').run(id, dishId);
		return id;
	}

	it('says whether each top dish cover is a cutout', async () => {
		const cutout = addDish(me.user.householdId, 'Bao');
		const photo = addDish(me.user.householdId, 'Curry');
		const bare = addDish(me.user.householdId, 'Pho');
		const cutoutCover = setCover(me.user.householdId, cutout, 1);
		setCover(me.user.householdId, photo, 0);
		for (const dish of [cutout, photo, bare]) addMeal(me.user.householdId, '2026-03-01', dish);

		const res = await call(recapRoute.GET, '/api/recap?year=2026');
		expect(res.status).toBe(200);
		const byName = Object.fromEntries(res.body.topDishes.map((d: { name: string }) => [d.name, d]));
		expect(byName.Bao).toMatchObject({
			coverUrl: `/api/photos/${cutoutCover}`,
			coverIsCutout: true
		});
		expect(byName.Curry.coverIsCutout).toBe(false);
		expect(byName.Pho).toMatchObject({ coverUrl: null, coverIsCutout: false });
	});
});

describe('GET /api/household members', () => {
	it('lists members oldest first, with roles and without emails', async () => {
		const memberId = crypto.randomUUID();
		db.sqlite
			.prepare(
				`INSERT INTO users (id, household_id, email, name, password_hash, role, created_at)
				 VALUES (?, ?, 'mem@example.com', 'Mem', 'x', 'member', '2999-01-01T00:00:00.000Z')`
			)
			.run(memberId, me.user.householdId);

		const res = await call(householdRoute.GET, '/api/household');
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({
			id: me.user.householdId,
			name: "Henry's household",
			weekStart: 'mon',
			syncVersion: 1
		});
		expect(res.body.members).toEqual([
			{ id: me.user.id, name: 'Henry', role: 'owner' },
			{ id: memberId, name: 'Mem', role: 'member' }
		]);
		expect(JSON.stringify(res.body)).not.toContain('@example.com');

		const theirs = await call(householdRoute.GET, '/api/household', { cookies: them.cookies });
		expect(theirs.body.members).toEqual([{ id: them.user.id, name: 'Other', role: 'owner' }]);
	});
});
