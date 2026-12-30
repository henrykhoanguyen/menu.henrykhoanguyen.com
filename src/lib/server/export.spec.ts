// The household backup's privacy guarantees: signed-in only, one household
// only, and never an email, password hash, session or invite.

import { beforeEach, describe, expect, it } from 'vitest';
import { GET } from '../../routes/api/household/export/+server';
import { SESSION_COOKIE, createInvite } from './auth';
import { createDish } from './dishes';
import type { HouseholdExport } from './export';
import { createEvent, createTestDb, seedMember, type TestD1 } from './testing';

type Member = Awaited<ReturnType<typeof seedMember>>;

let db: TestD1;
let me: Member;
let them: Member;

async function addDish(member: Member, name: string, tag: string): Promise<string> {
	const result = await createDish(db.d1, member.user, { name, tags: [tag], steps: ['Cook it'] });
	if (!result.ok) throw new Error(result.message);
	return result.value.id;
}

function addMeal(member: Member, dishId: string, note: string) {
	db.sqlite
		.prepare(
			`INSERT INTO meal_logs (id, household_id, meal_date, slot, dish_id, note)
			 VALUES (?, ?, '2026-12-25', 'dinner', ?, ?)`
		)
		.run(crypto.randomUUID(), member.user.householdId, dishId, note);
}

const exportAs = async (user: Member['user'] | null) =>
	GET(createEvent('/api/household/export', { db, user }));

beforeEach(async () => {
	db = createTestDb();
	me = await seedMember(db, 'Henry', 'henry@example.com');
	them = await seedMember(db, 'Stranger', 'stranger@example.com');
});

describe('GET /api/household/export', () => {
	it('refuses a signed-out request', async () => {
		expect((await exportAs(null)).status).toBe(401);
	});

	it("exports the caller's household and nothing of another's", async () => {
		const mine = await addDish(me, 'Pho', 'noodles');
		const theirs = await addDish(them, 'Secret stew', 'turnip');
		addMeal(me, mine, 'Christmas dinner');
		addMeal(them, theirs, 'Their private note');
		// A stale cross-household reference must not reveal the other dish.
		addMeal(me, theirs, 'Stale link');

		const response = await exportAs(me.user);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
		expect(response.headers.get('cache-control')).toBe('no-store');
		const text = await response.text();
		const backup = JSON.parse(text) as HouseholdExport;

		expect(response.headers.get('content-disposition')).toBe(
			`attachment; filename="menu-backup-${backup.exportedAt.slice(0, 10)}.json"`
		);
		expect(backup.schemaVersion).toBe(1);
		expect(backup.household).toEqual({
			name: "Henry's household",
			weekStart: 'mon',
			createdAt: expect.any(String)
		});
		expect(backup.members).toEqual([{ displayName: 'Henry', role: 'owner' }]);
		expect(backup.dishes).toHaveLength(1);
		expect(backup.dishes[0]).toMatchObject({
			id: mine,
			name: 'Pho',
			ingredients: ['noodles'],
			steps: ['Cook it']
		});
		expect(backup.meals).toHaveLength(2);
		expect(backup.meals).toContainEqual({
			date: '2026-12-25',
			slot: 'dinner',
			dishId: mine,
			dishName: 'Pho',
			notes: 'Christmas dinner',
			createdAt: expect.any(String)
		});
		expect(backup.meals.find((meal) => meal.notes === 'Stale link')).toMatchObject({
			dishId: null,
			dishName: null
		});
		for (const leak of ['Stranger', 'Secret stew', 'turnip', 'Their private note', theirs]) {
			expect(text).not.toContain(leak);
		}
	});

	it('contains no emails, password hashes, sessions or invites', async () => {
		db.sqlite.prepare('UPDATE users SET password_hash = ?').run('pbkdf2-hash-sentinel');
		const invite = await createInvite(db.d1, me.user);
		await addDish(me, 'Pho', 'noodles');

		const text = await (await exportAs(me.user)).text();
		const column = (sql: string) =>
			db.sqlite
				.prepare(sql)
				.all()
				.map((row) => String(Object.values(row)[0]));
		const secrets = [
			me.user.email,
			them.user.email,
			'pbkdf2-hash-sentinel',
			me.cookies.get(SESSION_COOKIE)!,
			invite.code,
			invite.id,
			...column('SELECT token_hash FROM sessions'),
			...column('SELECT code_hash FROM invites')
		];
		for (const secret of secrets) expect(text).not.toContain(secret);
		expect(text).not.toMatch(/email|password|token|session|invite/i);
	});
});
