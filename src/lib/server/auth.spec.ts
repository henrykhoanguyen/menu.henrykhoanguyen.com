// Integration tests: the real migration on in-memory SQLite, driven through
// the actual hook and +server.ts handlers.

import { isRedirect, type RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../../hooks.server';
import * as loginRoute from '../../routes/api/auth/login/+server';
import * as logoutRoute from '../../routes/api/auth/logout/+server';
import * as meRoute from '../../routes/api/auth/me/+server';
import * as registerRoute from '../../routes/api/auth/register/+server';
import * as setupRoute from '../../routes/api/auth/setup/+server';
import * as statusRoute from '../../routes/api/auth/status/+server';
import * as inviteRoute from '../../routes/api/invites/[key]/+server';
import * as invitesRoute from '../../routes/api/invites/+server';
import * as syncRoute from '../../routes/api/sync/+server';
import { actions as inviteActions } from '../../routes/invite/[code]/+page.server';
import { actions as loginActions } from '../../routes/login/+page.server';
import {
	INVITE_TTL_MS,
	SESSION_COOKIE,
	SESSION_TTL_MS,
	cleanIdentifier,
	createInvite,
	createSession,
	getSessionUser,
	registerWithInvite,
	setupHousehold,
	type SessionUser
} from './auth';
import { sha256Hex } from './crypto';
import { bumpHouseholdSyncVersion, getHouseholdSyncVersion } from './sync';
import { AUTH_LIMITS, resetAuthLimits } from './throttle';
import { TestCookies, createEvent, createTestDb, type TestD1, type TestEventInit } from './testing';

type Handler = (event: RequestEvent) => Response | Promise<Response>;

let db: TestD1;

beforeEach(() => {
	db = createTestDb();
	resetAuthLimits();
});

/** Runs a request through the auth hook and then the route handler. */
async function call(handler: Handler, path: string, init: TestEventInit = {}) {
	const event = createEvent(path, { db, ...init });
	const response = await handle({ event, resolve: async (e) => handler(e) });
	// Loosely typed on purpose: assertions below check the shape.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const body: any = response.headers.get('content-type')?.includes('json')
		? await response.json()
		: await response.text();
	return { response, status: response.status, body, event };
}

const OWNER = {
	householdName: 'The Nguyens',
	name: 'Henry',
	email: 'henry@example.com',
	password: 'kitchen-table'
};

async function setupOwner() {
	const cookies = new TestCookies();
	const res = await call(setupRoute.POST, '/api/auth/setup', {
		method: 'POST',
		body: OWNER,
		cookies
	});
	expect(res.status).toBe(201);
	return { cookies, user: res.body.user as SessionUser };
}

/** A second household, inserted directly (setup is locked after the first). */
async function setupHouseholdDirect(name: string, email: string) {
	const householdId = crypto.randomUUID();
	const userId = crypto.randomUUID();
	db.sqlite
		.prepare('INSERT INTO households (id, name) VALUES (?, ?)')
		.run(householdId, `${name}'s household`);
	db.sqlite
		.prepare(
			`INSERT INTO users (id, household_id, email, name, password_hash, role)
			 VALUES (?, ?, ?, ?, 'x', 'owner')`
		)
		.run(userId, householdId, email, name);
	const session = await createSession(db.d1, userId);
	const user: SessionUser = { id: userId, householdId, name, email, role: 'owner' };
	return { user, cookies: new TestCookies({ [SESSION_COOKIE]: session.token }) };
}

const sessionCount = () =>
	(db.sqlite.prepare('SELECT count(*) AS n FROM sessions').get() as { n: number }).n;

describe('schema', () => {
	it('creates every v1 table and the query indexes', () => {
		const names = (type: string) =>
			(
				db.sqlite
					.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'`)
					.all(type) as { name: string }[]
			).map((r) => r.name);
		expect(names('table').sort()).toEqual(
			[
				'dish_tags',
				'dishes',
				'households',
				'invites',
				'meal_logs',
				'photos',
				'pick_likes',
				'pick_promotions',
				'pick_shop_checks',
				'sessions',
				'user_settings',
				'users'
			].sort()
		);
		expect(names('index')).toEqual(
			expect.arrayContaining([
				'sessions_user_id',
				'dishes_household_id',
				'dish_tags_tag',
				'meal_logs_household_date',
				'photos_dish_id',
				'photos_meal_log_id'
			])
		);
	});

	it('enforces defaults, CHECK constraints, NOCASE emails and foreign keys', async () => {
		const { user } = await setupOwner();
		const household = db.sqlite
			.prepare('SELECT sync_version, week_start FROM households WHERE id = ?')
			.get(user.householdId);
		expect(household).toEqual({ sync_version: 1, week_start: 'mon' });

		const run = (sql: string, ...params: (string | number | null)[]) =>
			db.sqlite.prepare(sql).run(...params);
		expect(() => run(`UPDATE households SET week_start = 'tue'`)).toThrow(/CHECK/);
		expect(() =>
			run(
				`INSERT INTO users (id, household_id, email, name, password_hash, role)
				 VALUES ('u2', ?, 'HENRY@EXAMPLE.COM', 'Dup', 'x', 'member')`,
				user.householdId
			)
		).toThrow(/UNIQUE/);
		expect(() =>
			run(
				`INSERT INTO users (id, household_id, email, name, password_hash, role)
				 VALUES ('u3', ?, 'a@b.co', 'Admin', 'x', 'admin')`,
				user.householdId
			)
		).toThrow(/CHECK/);
		expect(() =>
			run(
				`INSERT INTO users (id, household_id, email, name, password_hash, role)
				 VALUES ('u4', 'nope', 'c@d.co', 'Ghost', 'x', 'member')`
			)
		).toThrow(/FOREIGN KEY/);
		expect(() =>
			run(
				`INSERT INTO meal_logs (id, household_id, meal_date, slot) VALUES ('m1', ?, '2026-12-25', 'brunch')`,
				user.householdId
			)
		).toThrow(/CHECK/);
		expect(() =>
			run(`INSERT INTO user_settings (user_id, theme) VALUES (?, 'neon')`, user.id)
		).toThrow(/CHECK/);
		run(`INSERT INTO user_settings (user_id) VALUES (?)`, user.id);
		expect(db.sqlite.prepare('SELECT theme FROM user_settings').get()).toEqual({ theme: 'warm' });

		run(`INSERT INTO dishes (id, household_id, name) VALUES ('d1', ?, 'Pho')`, user.householdId);
		run(`INSERT INTO dish_tags (dish_id, tag) VALUES ('d1', 'soup')`);
		expect(() => run(`INSERT INTO dish_tags (dish_id, tag) VALUES ('d1', 'soup')`)).toThrow(
			/UNIQUE|PRIMARY/
		);
		expect(() =>
			run(
				`INSERT INTO photos (id, household_id, dish_id, r2_key, kind, mime_type, byte_size)
				 VALUES ('p1', ?, 'd1', 'k1', 'selfie', 'image/jpeg', 10)`,
				user.householdId
			)
		).toThrow(/CHECK/);
		run(
			`INSERT INTO photos (id, household_id, dish_id, r2_key, kind, mime_type, byte_size)
			 VALUES ('p2', ?, 'd1', 'k2', 'dish_cover', 'image/jpeg', 10)`,
			user.householdId
		);
		run(`DELETE FROM dishes WHERE id = 'd1'`);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM dish_tags').get()).toEqual({ n: 0 });
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM photos').get()).toEqual({ n: 0 });
	});
});

describe('first-run setup', () => {
	it('reports needsSetup until the first user exists', async () => {
		const before = await call(statusRoute.GET, '/api/auth/status');
		expect(before.body).toEqual({ needsSetup: true, user: null });

		const { cookies } = await setupOwner();
		const after = await call(statusRoute.GET, '/api/auth/status', { cookies });
		expect(after.body.needsSetup).toBe(false);
		expect(after.body.user).toMatchObject({ name: 'Henry', role: 'owner' });
	});

	it('creates the household and owner, and sets a secure session cookie', async () => {
		const { cookies, user } = await setupOwner();
		expect(user).toMatchObject({ name: 'Henry', email: 'henry@example.com', role: 'owner' });

		const cookie = cookies.jar.get(SESSION_COOKIE)!;
		expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(cookie.options).toMatchObject({
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: true
		});

		// Only the hash is stored.
		const stored = db.sqlite.prepare('SELECT token_hash FROM sessions').get() as {
			token_hash: string;
		};
		expect(stored.token_hash).toBe(await sha256Hex(cookie.value));
		expect(stored.token_hash).not.toBe(cookie.value);

		const row = db.sqlite.prepare('SELECT password_hash FROM users').get() as {
			password_hash: string;
		};
		expect(row.password_hash).toMatch(/^pbkdf2_sha256\$100000\$/);
	});

	it('omits Secure on plain http (local dev)', async () => {
		const cookies = new TestCookies();
		await call(setupRoute.POST, '/api/auth/setup', {
			method: 'POST',
			body: OWNER,
			cookies,
			origin: 'http://localhost:5173'
		});
		expect(cookies.jar.get(SESSION_COOKIE)!.options).toMatchObject({ secure: false });
	});

	it('returns 403 once any user exists', async () => {
		await setupOwner();
		const again = await call(setupRoute.POST, '/api/auth/setup', {
			method: 'POST',
			body: { ...OWNER, email: 'intruder@example.com' }
		});
		expect(again.status).toBe(403);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM households').get()).toEqual({ n: 1 });
	});

	it('lets only one of two racing setups win', async () => {
		const results = await Promise.all([
			setupHousehold(db.d1, OWNER),
			setupHousehold(db.d1, { ...OWNER, email: 'other@example.com' })
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.find((r) => !r.ok)).toMatchObject({ status: 403 });
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM users').get()).toEqual({ n: 1 });
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM households').get()).toEqual({ n: 1 });
		expect(sessionCount()).toBe(1);
	});

	it.each([
		[{ ...OWNER, householdName: '  ' }, /household/i],
		[{ ...OWNER, name: '' }, /name/i],
		[{ ...OWNER, email: 'not an email' }, /email or a username/i],
		[{ ...OWNER, email: 'me@nowhere' }, /email or a username/i],
		[{ ...OWNER, password: 'short' }, /8 characters/]
	])('validates input (%#)', async (body, message) => {
		const res = await call(setupRoute.POST, '/api/auth/setup', { method: 'POST', body });
		expect(res.status).toBe(400);
		expect(res.body.error).toMatch(message);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM users').get()).toEqual({ n: 0 });
	});
});

describe('cleanIdentifier', () => {
	it.each([
		['  Henry@Example.com ', 'henry@example.com'],
		['homecook', 'homecook'],
		['  HomeCook ', 'homecook'],
		['home.cook_2-b', 'home.cook_2-b'],
		['abc', 'abc'],
		['a'.repeat(64), 'a'.repeat(64)]
	])('accepts %j', (value, expected) => {
		expect(cleanIdentifier({ email: value })).toBe(expected);
	});

	it.each([
		'ab',
		'a'.repeat(65),
		'.homecook',
		'-homecook',
		'home cook',
		'home+cook',
		'homecook@',
		'@homecook',
		'me@nowhere',
		`${'a'.repeat(250)}@x.co`,
		''
	])('rejects %j', (value) => {
		expect(cleanIdentifier({ email: value })).toBeNull();
	});

	it('rejects non-strings and falls back to a username field', () => {
		expect(cleanIdentifier({ email: 42 })).toBeNull();
		expect(cleanIdentifier({})).toBeNull();
		expect(cleanIdentifier({ username: 'HomeCook' })).toBe('homecook');
		expect(cleanIdentifier({ email: 'a@b.co', username: 'homecook' })).toBe('a@b.co');
	});
});

describe('username accounts', () => {
	it('sets up an owner with a bare username and signs in with it (case-insensitive)', async () => {
		const setup = await call(setupRoute.POST, '/api/auth/setup', {
			method: 'POST',
			body: { ...OWNER, email: 'HomeCook' }
		});
		expect(setup.status).toBe(201);
		expect(setup.body.user).toMatchObject({ email: 'homecook', role: 'owner' });

		const cookies = new TestCookies();
		const res = await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: ' HOMECOOK ', password: OWNER.password },
			cookies
		});
		expect(res.status).toBe(200);
		expect(res.body.user).toMatchObject({ email: 'homecook' });
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(true);

		const viaUsername = await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { username: 'homecook', password: OWNER.password }
		});
		expect(viaUsername.status).toBe(200);

		const wrong = await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: 'homecook', password: 'wrong-password' }
		});
		expect(wrong.status).toBe(401);
	});

	it('redeems an invite with a username and refuses a taken one', async () => {
		const owner = await setupOwner();
		const created = await call(invitesRoute.POST, '/api/invites', {
			method: 'POST',
			cookies: owner.cookies
		});
		const body = { code: created.body.code, name: 'Linh', password: 'pho-every-day' };

		const res = await call(registerRoute.POST, '/api/auth/register', {
			method: 'POST',
			body: { ...body, email: 'linh.cooks' }
		});
		expect(res.status).toBe(201);
		expect(res.body.user).toMatchObject({ email: 'linh.cooks', role: 'member' });

		const second = await call(invitesRoute.POST, '/api/invites', {
			method: 'POST',
			cookies: owner.cookies
		});
		const dup = await call(registerRoute.POST, '/api/auth/register', {
			method: 'POST',
			body: { ...body, code: second.body.code, email: 'LINH.COOKS' }
		});
		expect(dup.status).toBe(409);
		expect(dup.body.error).toMatch(/email or username already has an account/);
	});
});

describe('login, me and logout', () => {
	beforeEach(async () => {
		await setupOwner();
	});

	it('signs in with the right password (email is case-insensitive)', async () => {
		const cookies = new TestCookies();
		const res = await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: '  HENRY@Example.com ', password: OWNER.password },
			cookies
		});
		expect(res.status).toBe(200);
		expect(res.body.user).toMatchObject({ email: 'henry@example.com', role: 'owner' });
		const cookie = cookies.jar.get(SESSION_COOKIE)!;
		expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });

		const expires = (cookie.options as { expires: Date }).expires.getTime();
		expect(Math.abs(expires - (Date.now() + SESSION_TTL_MS))).toBeLessThan(5000);
	});

	it.each([
		{ email: 'henry@example.com', password: 'wrong-password' },
		{ email: 'nobody@example.com', password: OWNER.password },
		{ email: 'henry@example.com' },
		{}
	])('rejects bad credentials with one generic 401 (%#)', async (body) => {
		const cookies = new TestCookies();
		const res = await call(loginRoute.POST, '/api/auth/login', { method: 'POST', body, cookies });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe("That email or username and password don't match.");
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(false);
	});

	it('returns the user and household from /api/auth/me', async () => {
		const cookies = new TestCookies();
		await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: OWNER.email, password: OWNER.password },
			cookies
		});
		const me = await call(meRoute.GET, '/api/auth/me', { cookies });
		expect(me.status).toBe(200);
		expect(me.body.user).toMatchObject({ name: 'Henry', email: OWNER.email, role: 'owner' });
		expect(me.body.household).toMatchObject({
			name: 'The Nguyens',
			weekStart: 'mon',
			syncVersion: 1
		});
		expect(me.body.user).not.toHaveProperty('password_hash');
	});

	it('logs out: deletes the session row and clears the cookie', async () => {
		const cookies = new TestCookies();
		await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: OWNER.email, password: OWNER.password },
			cookies
		});
		const before = sessionCount();
		const out = await call(logoutRoute.POST, '/api/auth/logout', { method: 'POST', cookies });
		expect(out.status).toBe(200);
		expect(sessionCount()).toBe(before - 1);
		expect(cookies.jar.get(SESSION_COOKIE)).toMatchObject({ value: '' });
		expect((await call(meRoute.GET, '/api/auth/me', { cookies })).status).toBe(401);
	});

	it('logout without a session still succeeds', async () => {
		const out = await call(logoutRoute.POST, '/api/auth/logout', { method: 'POST' });
		expect(out.status).toBe(200);
	});
});

describe('sessions', () => {
	it('expire after 30 days', async () => {
		const { user } = await setupOwner();
		const start = new Date('2026-12-01T00:00:00Z');
		const { token, expiresAt } = await createSession(db.d1, user.id, start);
		expect(new Date(expiresAt).getTime() - start.getTime()).toBe(SESSION_TTL_MS);

		const justBefore = new Date(start.getTime() + SESSION_TTL_MS - 1000);
		const justAfter = new Date(start.getTime() + SESSION_TTL_MS + 1000);
		await expect(getSessionUser(db.d1, token, justBefore)).resolves.toMatchObject({
			id: user.id
		});
		await expect(getSessionUser(db.d1, token, justAfter)).resolves.toBeNull();
	});

	it('ignores unknown and malformed tokens without querying', async () => {
		await setupOwner();
		await expect(getSessionUser(db.d1, 'A'.repeat(43))).resolves.toBeNull();
		const before = db.queries.length;
		await expect(getSessionUser(db.d1, 'junk')).resolves.toBeNull();
		await expect(getSessionUser(db.d1, undefined)).resolves.toBeNull();
		expect(db.queries.length).toBe(before);
	});

	it('an expired session cookie gets 401 from the API', async () => {
		const { user } = await setupOwner();
		const old = await createSession(db.d1, user.id, new Date(Date.now() - SESSION_TTL_MS - 1000));
		const cookies = new TestCookies({ [SESSION_COOKIE]: old.token });
		expect((await call(meRoute.GET, '/api/auth/me', { cookies })).status).toBe(401);
	});

	it('login clears that user’s expired sessions', async () => {
		const { user } = await setupOwner();
		await createSession(db.d1, user.id, new Date(Date.now() - SESSION_TTL_MS - 1000));
		expect(sessionCount()).toBe(2);
		await call(loginRoute.POST, '/api/auth/login', {
			method: 'POST',
			body: { email: OWNER.email, password: OWNER.password }
		});
		expect(sessionCount()).toBe(2); // the stale one went, the new one arrived
		const expired = db.sqlite
			.prepare('SELECT count(*) AS n FROM sessions WHERE expires_at <= ?')
			.get(new Date().toISOString());
		expect(expired).toEqual({ n: 0 });
	});
});

describe('invites', () => {
	let owner: { cookies: TestCookies; user: SessionUser };

	beforeEach(async () => {
		owner = await setupOwner();
	});

	async function newInvite(cookies = owner.cookies) {
		const res = await call(invitesRoute.POST, '/api/invites', { method: 'POST', cookies });
		expect(res.status).toBe(201);
		return res.body as { id: string; code: string; invitePath: string; expiresAt: string };
	}

	const register = (code: string, overrides: Record<string, unknown> = {}, cookies?: TestCookies) =>
		call(registerRoute.POST, '/api/auth/register', {
			method: 'POST',
			cookies,
			body: {
				code,
				name: 'Linh',
				email: 'linh@example.com',
				password: 'pho-every-day',
				...overrides
			}
		});

	it('creates a 7-day invite and stores only its hash', async () => {
		const invite = await newInvite();
		expect(invite.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(invite.invitePath).toBe(`/invite/${invite.code}`);
		expect(
			Math.abs(new Date(invite.expiresAt).getTime() - (Date.now() + INVITE_TTL_MS))
		).toBeLessThan(5000);
		const row = db.sqlite.prepare('SELECT * FROM invites').get() as Record<string, unknown>;
		expect(row).toMatchObject({
			household_id: owner.user.householdId,
			created_by: owner.user.id,
			role: 'member',
			code_hash: await sha256Hex(invite.code),
			used_at: null
		});
		expect(JSON.stringify(row)).not.toContain(invite.code);
	});

	it('lists invite metadata without codes', async () => {
		const invite = await newInvite();
		const list = await call(invitesRoute.GET, '/api/invites', { cookies: owner.cookies });
		expect(list.status).toBe(200);
		expect(list.body.invites).toEqual([
			expect.objectContaining({
				id: invite.id,
				status: 'pending',
				role: 'member',
				createdBy: 'Henry',
				usedBy: null
			})
		]);
		expect(JSON.stringify(list.body)).not.toContain(invite.code);
		expect(JSON.stringify(list.body)).not.toContain('hash');
	});

	it('checks a code publicly without consuming it', async () => {
		const invite = await newInvite();
		for (let i = 0; i < 2; i++) {
			const check = await call(inviteRoute.GET, `/api/invites/${invite.code}`, {
				params: { key: invite.code }
			});
			expect(check.status).toBe(200);
			expect(check.body).toEqual({
				valid: true,
				householdName: 'The Nguyens',
				expiresAt: invite.expiresAt
			});
		}
		expect(db.sqlite.prepare('SELECT used_at FROM invites').get()).toEqual({ used_at: null });
	});

	it('404s an unknown code', async () => {
		const code = 'B'.repeat(43);
		const check = await call(inviteRoute.GET, `/api/invites/${code}`, { params: { key: code } });
		expect(check.status).toBe(404);
		const res = await register(code);
		expect(res.status).toBe(404);
	});

	it('redeems once: creates a member, signs them in and bumps the sync version', async () => {
		const invite = await newInvite();
		const cookies = new TestCookies();
		const res = await register(invite.code, {}, cookies);
		expect(res.status).toBe(201);
		expect(res.body.user).toMatchObject({
			name: 'Linh',
			email: 'linh@example.com',
			role: 'member',
			householdId: owner.user.householdId
		});
		expect(cookies.jar.get(SESSION_COOKIE)?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
		await expect(getHouseholdSyncVersion(db.d1, owner.user.householdId)).resolves.toBe(2);

		const me = await call(meRoute.GET, '/api/auth/me', { cookies });
		expect(me.body.household.name).toBe('The Nguyens');

		const row = db.sqlite.prepare('SELECT used_by, used_at FROM invites').get() as {
			used_by: string;
			used_at: string;
		};
		expect(row.used_by).toBe(res.body.user.id);
		expect(row.used_at).toBeTruthy();

		const reuse = await register(invite.code, { email: 'second@example.com' });
		expect(reuse.status).toBe(410);
		const check = await call(inviteRoute.GET, `/api/invites/${invite.code}`, {
			params: { key: invite.code }
		});
		expect(check.status).toBe(410);

		const list = await call(invitesRoute.GET, '/api/invites', { cookies: owner.cookies });
		expect(list.body.invites[0]).toMatchObject({ status: 'used', usedBy: 'Linh' });
	});

	it('lets only one of two racing redemptions win', async () => {
		const invite = await newInvite();
		const results = await Promise.all([
			registerWithInvite(db.d1, {
				code: invite.code,
				name: 'A',
				email: 'a@example.com',
				password: 'password-a'
			}),
			registerWithInvite(db.d1, {
				code: invite.code,
				name: 'B',
				email: 'b@example.com',
				password: 'password-b'
			})
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.find((r) => !r.ok)).toMatchObject({ status: 410 });
		expect(
			db.sqlite.prepare(`SELECT count(*) AS n FROM users WHERE role = 'member'`).get()
		).toEqual({
			n: 1
		});
		// Owner's session plus the winner's; the loser's guarded insert did nothing.
		expect(sessionCount()).toBe(2);
		await expect(getHouseholdSyncVersion(db.d1, owner.user.householdId)).resolves.toBe(2);
	});

	it('rejects expired invites with 410', async () => {
		const longAgo = new Date(Date.now() - INVITE_TTL_MS - 60_000);
		const invite = await createInvite(db.d1, owner.user, longAgo);
		const check = await call(inviteRoute.GET, `/api/invites/${invite.code}`, {
			params: { key: invite.code }
		});
		expect(check.status).toBe(410);
		expect(check.body.error).toMatch(/expired/);
		expect((await register(invite.code)).status).toBe(410);

		const list = await call(invitesRoute.GET, '/api/invites', { cookies: owner.cookies });
		expect(list.body.invites[0].status).toBe('expired');
	});

	it('validates the new account', async () => {
		const invite = await newInvite();
		expect((await register(invite.code, { password: '1234567' })).status).toBe(400);
		expect((await register(invite.code, { email: 'no' })).status).toBe(400);
		expect((await register(invite.code, { email: 'has space' })).status).toBe(400);
		expect((await register(invite.code, { name: ' ' })).status).toBe(400);
		const dup = await register(invite.code, { email: 'HENRY@example.com' });
		expect(dup.status).toBe(409);
		// Failed attempts don't burn the invite.
		expect((await register(invite.code)).status).toBe(201);
	});

	it('revokes an unused invite, but not a used one', async () => {
		const invite = await newInvite();
		const del = await call(inviteRoute.DELETE, `/api/invites/${invite.id}`, {
			method: 'DELETE',
			params: { key: invite.id },
			cookies: owner.cookies
		});
		expect(del.status).toBe(200);
		expect((await register(invite.code)).status).toBe(404);

		const used = await newInvite();
		await register(used.code);
		const delUsed = await call(inviteRoute.DELETE, `/api/invites/${used.id}`, {
			method: 'DELETE',
			params: { key: used.id },
			cookies: owner.cookies
		});
		expect(delUsed.status).toBe(409);
	});

	it('requires a session to create, list or revoke invites', async () => {
		const invite = await newInvite();
		expect((await call(invitesRoute.POST, '/api/invites', { method: 'POST' })).status).toBe(401);
		expect((await call(invitesRoute.GET, '/api/invites')).status).toBe(401);
		const del = await call(inviteRoute.DELETE, `/api/invites/${invite.id}`, {
			method: 'DELETE',
			params: { key: invite.id }
		});
		expect(del.status).toBe(401);
	});
});

describe('household isolation', () => {
	it('keeps invites, members and sync versions per household', async () => {
		const a = await setupOwner();
		const b = await setupHouseholdDirect('Mai', 'mai@example.com');

		const inviteA = (
			await call(invitesRoute.POST, '/api/invites', {
				method: 'POST',
				cookies: a.cookies
			})
		).body;

		const listB = await call(invitesRoute.GET, '/api/invites', { cookies: b.cookies });
		expect(listB.body.invites).toEqual([]);

		const delByB = await call(inviteRoute.DELETE, `/api/invites/${inviteA.id}`, {
			method: 'DELETE',
			params: { key: inviteA.id },
			cookies: b.cookies
		});
		expect(delByB.status).toBe(404);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM invites').get()).toEqual({ n: 1 });

		// Redeeming A's invite joins A's household, even from B's signed-in browser.
		const reg = await call(registerRoute.POST, '/api/auth/register', {
			method: 'POST',
			cookies: new TestCookies({ [SESSION_COOKIE]: b.cookies.get(SESSION_COOKIE)! }),
			body: {
				code: inviteA.code,
				name: 'Linh',
				email: 'linh@example.com',
				password: 'pho-every-day'
			}
		});
		expect(reg.body.user.householdId).toBe(a.user.householdId);

		const syncA = await call(syncRoute.GET, '/api/sync', { cookies: a.cookies });
		const syncB = await call(syncRoute.GET, '/api/sync', { cookies: b.cookies });
		expect(syncA.body.syncVersion).toBe(2);
		expect(syncB.body.syncVersion).toBe(1);

		const meB = await call(meRoute.GET, '/api/auth/me', { cookies: b.cookies });
		expect(meB.body.household.id).toBe(b.user.householdId);
	});
});

describe('auth hook', () => {
	const ok = async () => new Response('ok');
	const run = async (path: string, init: TestEventInit = {}) =>
		handle({ event: createEvent(path, { db, ...init }), resolve: ok });

	it.each([
		['GET', '/api/auth/me'],
		['GET', '/api/sync'],
		['GET', '/api/invites'],
		['POST', '/api/invites'],
		['DELETE', '/api/invites/some-id'],
		['GET', '/api/invites/some-code/extra'],
		['GET', '/api/anything-new'],
		['GET', '/%61pi/dishes']
	])('returns 401 JSON for %s %s when signed out', async (method, path) => {
		const res = await run(path, { method });
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: 'Sign in to continue.' });
	});

	it.each([
		['GET', '/api/auth/status'],
		['POST', '/api/auth/setup'],
		['POST', '/api/auth/login'],
		['POST', '/api/auth/logout'],
		['POST', '/api/auth/register'],
		['GET', '/api/invites/some-code']
	])('lets %s %s through when signed out', async (method, path) => {
		const res = await run(path, { method });
		expect(res.status).toBe(200);
	});

	it('returns 503 for the API when D1 is not bound', async () => {
		const res = await run('/api/auth/status', { db: null });
		expect(res.status).toBe(503);
	});

	it.each(['/', '/calendar', '/pick', '/settings', '/settings/household'])(
		'redirects signed-out visitors from %s to /login',
		async (path) => {
			const err = await run(path).then(
				() => null,
				(e: unknown) => e
			);
			expect(isRedirect(err)).toBe(true);
			expect(err).toMatchObject({ status: 303, location: '/login' });
		}
	);

	it('renders pages, and /login, when signed in', async () => {
		const { cookies } = await setupOwner();
		expect((await run('/', { cookies })).status).toBe(200);
		expect((await run('/settings', { cookies })).status).toBe(200);
		const err = await run('/login', { cookies }).catch((e: unknown) => e);
		expect(err).toMatchObject({ status: 303, location: '/' });
	});

	it('keeps public pages open when signed out', async () => {
		expect((await run('/login')).status).toBe(200);
		expect((await run('/invite/abc')).status).toBe(200);
	});

	it('keeps pages renderable without a D1 binding', async () => {
		for (const path of ['/', '/calendar', '/pick', '/settings', '/login']) {
			expect((await run(path, { db: null })).status).toBe(200);
		}
	});

	it('populates locals.user from a valid cookie', async () => {
		const { cookies, user } = await setupOwner();
		const event = createEvent('/', { db, cookies });
		await handle({ event, resolve: ok });
		expect(event.locals.user).toEqual(user);
	});
});

describe('page caching', () => {
	const html = () =>
		new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
	const run = async (path: string, resolve: () => Response, init: TestEventInit = {}) =>
		handle({ event: createEvent(path, { db, ...init }), resolve: async () => resolve() });

	it('marks HTML pages private, no-store', async () => {
		const { cookies } = await setupOwner();
		for (const res of [await run('/login', html), await run('/', html, { cookies })]) {
			expect(res.headers.get('cache-control')).toBe('private, no-store');
		}
		expect((await run('/', html, { db: null })).headers.get('cache-control')).toBe(
			'private, no-store'
		);
	});

	it('marks redirects private, no-store, e.g. the no-JS sign-in hop to /', async () => {
		const res = await run(
			'/login',
			() => new Response(null, { status: 303, headers: { location: '/' } }),
			{
				method: 'POST'
			}
		);
		expect(res.status).toBe(303);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});

	it('copies immutable headers rather than failing', async () => {
		const frozen = () => {
			const res = Response.redirect('http://localhost/', 303);
			expect(() => res.headers.set('x-probe', '1')).toThrow();
			return res;
		};
		const res = await run('/login', frozen);
		expect(res.status).toBe(303);
		expect(res.headers.get('location')).toBe('http://localhost/');
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});

	it('keeps API responses out of caches, and leaves explicit policies and assets alone', async () => {
		const cached = () =>
			new Response('<!doctype html>', {
				headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=60' }
			});
		expect((await run('/login', cached)).headers.get('cache-control')).toBe('public, max-age=60');
		const asset = () => new Response('{}', { headers: { 'content-type': 'application/json' } });
		expect((await run('/manifest.webmanifest', asset)).headers.get('cache-control')).toBeNull();
		expect((await run('/api/auth/status', asset)).headers.get('cache-control')).toBe(
			'private, no-store'
		);
		expect((await run('/api/auth/status', cached)).headers.get('cache-control')).toBe(
			'public, max-age=60'
		);
	});
});

describe('attempt limits', () => {
	const junk = (init: TestEventInit = {}) => ({ method: 'POST', body: {}, ...init });
	const loginForm = (email: string) => {
		const form = new FormData();
		form.set('email', email);
		form.set('password', 'wrong-password');
		return form;
	};

	it('limits sign-ins per address before any password work', async () => {
		for (let i = 0; i < AUTH_LIMITS.loginIp; i++) {
			expect((await call(loginRoute.POST, '/api/auth/login', junk())).status).toBe(401);
		}
		const queries = db.queries.length;
		const res = await call(loginRoute.POST, '/api/auth/login', junk({ body: OWNER }));
		expect(res.status).toBe(429);
		expect(Number(res.response.headers.get('retry-after'))).toBeGreaterThan(0);
		expect(db.queries.length).toBe(queries);
	});

	it('limits sign-ins per account across addresses, the API and the form alike', async () => {
		await setupOwner();
		const from = (i: number, init: TestEventInit) =>
			Object.assign(createEvent('/login', { db, method: 'POST', ...init }), {
				getClientAddress: () => `203.0.113.${i}`
			});
		// An oversized password is refused without hashing, which keeps this fast.
		const body = { email: ' HENRY@example.com ', password: 'x'.repeat(600) };
		for (let i = 0; i < AUTH_LIMITS.loginId; i++) {
			expect((await loginRoute.POST(from(i, { body }))).status).toBe(401);
		}
		expect((await loginRoute.POST(from(99, { body }))).status).toBe(429);
		const event = from(100, { form: loginForm(OWNER.email) });
		expect(await loginActions.default(event as never)).toMatchObject({
			status: 429,
			data: { email: OWNER.email }
		});
	});

	it('limits setup, registration and the invite form together, and invite checks', async () => {
		await setupOwner();
		for (let i = 1; i < AUTH_LIMITS.account; i++) {
			const [handler, path] =
				i % 2
					? ([setupRoute.POST, '/api/auth/setup'] as const)
					: ([registerRoute.POST, '/api/auth/register'] as const);
			expect((await call(handler, path, junk())).status).not.toBe(429);
		}
		expect((await call(setupRoute.POST, '/api/auth/setup', junk())).status).toBe(429);
		expect((await call(registerRoute.POST, '/api/auth/register', junk())).status).toBe(429);
		const event = createEvent('/invite/x', {
			db,
			method: 'POST',
			form: loginForm('a@b.co'),
			params: { code: 'x' }
		});
		expect(await inviteActions.default(event as never)).toMatchObject({ status: 429 });

		const check = () => call(inviteRoute.GET, '/api/invites/x', { params: { key: 'x' } });
		for (let i = 0; i < AUTH_LIMITS.invite; i++) expect((await check()).status).toBe(404);
		expect((await check()).status).toBe(429);
	});

	it('refuses oversized JSON and form bodies unparsed', async () => {
		await setupOwner();
		const padding = 'x'.repeat(256 * 1024);
		const body = { email: OWNER.email, password: OWNER.password, padding };
		expect((await call(loginRoute.POST, '/api/auth/login', junk({ body }))).status).toBe(401);
		const event = createEvent('/login', { db, method: 'POST', form: loginForm(padding) });
		expect(await loginActions.default(event as never)).toMatchObject({ status: 413 });
	});
});

describe('household sync', () => {
	it('bumps atomically and returns the new version', async () => {
		const { user } = await setupOwner();
		await expect(bumpHouseholdSyncVersion(db.d1, user.householdId)).resolves.toBe(2);
		const versions = await Promise.all(
			Array.from({ length: 5 }, () => bumpHouseholdSyncVersion(db.d1, user.householdId))
		);
		expect(versions.sort()).toEqual([3, 4, 5, 6, 7]);
		await expect(getHouseholdSyncVersion(db.d1, user.householdId)).resolves.toBe(7);
	});

	it('throws for an unknown household', async () => {
		await expect(bumpHouseholdSyncVersion(db.d1, 'missing')).rejects.toThrow(/not found/);
	});

	it('serves the version from /api/sync without caching', async () => {
		const { cookies, user } = await setupOwner();
		const first = await call(syncRoute.GET, '/api/sync', { cookies });
		expect(first.status).toBe(200);
		expect(first.response.headers.get('cache-control')).toBe('no-store');
		expect(first.body.syncVersion).toBe(1);
		expect(Date.parse(first.body.serverTime)).not.toBeNaN();

		await bumpHouseholdSyncVersion(db.d1, user.householdId);
		const second = await call(syncRoute.GET, '/api/sync', { cookies });
		expect(second.body.syncVersion).toBe(2);
	});

	it('requires a session', async () => {
		expect((await call(syncRoute.GET, '/api/sync')).status).toBe(401);
	});
});
