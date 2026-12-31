// Integration tests for the discover API: real migrations on in-memory SQLite,
// driven through the auth hook and the +server.ts handlers, plus the media
// proxy with a mocked upstream.

import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../../hooks.server';
import * as discoverRoute from '../../routes/api/discover/+server';
import * as likesRoute from '../../routes/api/discover/likes/+server';
import * as mediaRoute from '../../routes/api/discover/media/[postId]/+server';
import * as promoteRoute from '../../routes/api/discover/promote/+server';
import * as shopRoute from '../../routes/api/discover/shop/+server';
import { getDiscoverPost } from '$lib/discover';
import { SESSION_COOKIE, createSession, type SessionUser } from './auth';
import { promoteDiscoverPost, serveDiscoverMedia, type DiscoverMediaKind } from './discover';
import { deleteDish, listDishes } from './dishes';
import { getHouseholdSyncVersion } from './sync';
import {
	TestCookies,
	createEvent,
	createTestDb,
	createTestR2,
	seedMember,
	type TestD1,
	type TestEventInit
} from './testing';

type Handler = (event: RequestEvent) => Response | Promise<Response>;
type Member = { user: SessionUser; cookies: TestCookies };

let db: TestD1;
let me: Member;
let partner: Member;
let them: Member;

beforeEach(async () => {
	db = createTestDb();
	me = await seedMember(db, 'Henry', 'henry@example.com');
	partner = await addMember(me.user.householdId, 'Sam', 'sam@example.com');
	them = await seedMember(db, 'Other', 'other@example.com');
});

/** A second member of an existing household. */
async function addMember(householdId: string, name: string, email: string): Promise<Member> {
	const id = crypto.randomUUID();
	db.sqlite
		.prepare(
			`INSERT INTO users (id, household_id, email, name, password_hash, role)
			 VALUES (?, ?, ?, ?, 'x', 'member')`
		)
		.run(id, householdId, email, name);
	const { token } = await createSession(db.d1, id);
	return {
		user: { id, householdId, name, email, role: 'member' },
		cookies: new TestCookies({ [SESSION_COOKIE]: token })
	};
}

async function call(handler: Handler, path: string, init: TestEventInit = {}) {
	const event = createEvent(path, { db, cookies: me.cookies, ...init });
	const response = await handle({ event, resolve: async (e) => handler(e) });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return { status: response.status, body: (await response.json()) as any };
}

const post = (handler: Handler, path: string, body: unknown, who = me) =>
	call(handler, `/api/discover/${path}`, { method: 'POST', body, cookies: who.cookies });
const like = (postId: string, liked: unknown = true, who = me) =>
	post(likesRoute.POST, 'likes', { postId, liked }, who);
const promote = (postId: string, who = me) => post(promoteRoute.POST, 'promote', { postId }, who);
const shop = (body: unknown, who = me) => post(shopRoute.POST, 'shop', body, who);
const state = async (who = me) =>
	(await call(discoverRoute.GET, '/api/discover', { cookies: who.cookies })).body;
const version = (who = me) =>
	getHouseholdSyncVersion(db.d1, who.user.householdId) as Promise<number>;

describe('discover API', () => {
	it('needs a signed-in member on every route', async () => {
		const cookies = new TestCookies();
		const routes: [Handler, string, string][] = [
			[discoverRoute.GET, 'GET', ''],
			[likesRoute.POST, 'POST', '/likes'],
			[promoteRoute.POST, 'POST', '/promote'],
			[shopRoute.POST, 'POST', '/shop'],
			[mediaRoute.GET, 'GET', '/media/shoyu-ramen']
		];
		for (const [handler, method, path] of routes) {
			const res = await call(handler, `/api/discover${path}`, { method, cookies });
			expect(res.status, path).toBe(401);
		}
	});

	it('keeps likes, promotions and checkoffs inside the household', async () => {
		const before = await version(them);
		await like('shoyu-ramen');
		await promote('shoyu-ramen');
		await shop({ itemKey: 'garlic', checked: true });

		expect(await state(them)).toMatchObject({
			saved: [],
			matches: [],
			shopChecks: [],
			memberCount: 1
		});
		expect(await version(them)).toBe(before);

		// The other household's like is its own, and doesn't make a match here.
		expect((await like('shoyu-ramen', true, them)).body).toMatchObject({
			likedBy: [{ id: them.user.id, name: 'Other' }],
			isMatch: false
		});
		await shop({ action: 'clear_checked' }, them);
		const mine = await state();
		expect(mine.posts).toHaveLength(10);
		expect(mine.memberCount).toBe(2);
		expect(mine.shopChecks).toEqual(['garlic']);
		expect(mine.saved).toHaveLength(1);
		expect(mine.saved[0].likedBy).toEqual([{ id: me.user.id, name: 'Henry' }]);
	});
});

describe('likes', () => {
	it('reports the match once, to the member who made it', async () => {
		const before = await version();
		expect((await like('street-tacos')).body).toEqual({
			postId: 'street-tacos',
			likedBy: [{ id: me.user.id, name: 'Henry' }],
			likedByMe: true,
			isMatch: false,
			justMatched: false
		});
		expect(await version()).toBe(before + 1);
		// Liking twice is still one like.
		expect((await like('street-tacos')).body.isMatch).toBe(false);

		expect((await like('street-tacos', true, partner)).body).toMatchObject({
			isMatch: true,
			justMatched: true
		});
		expect((await like('street-tacos', true, partner)).body).toMatchObject({
			isMatch: true,
			justMatched: false
		});
		const { saved, matches } = await state();
		expect(saved[0]).toMatchObject({ id: 'street-tacos', likedByMe: true, isMatch: true });
		expect(matches).toEqual(saved);

		expect((await like('street-tacos', false)).body).toMatchObject({
			likedBy: [{ id: partner.user.id, name: 'Sam' }],
			likedByMe: false,
			isMatch: false,
			justMatched: false
		});
	});

	it('refuses unknown posts and a missing choice', async () => {
		const before = await version();
		expect((await like('nope')).status).toBe(404);
		expect((await like('street-tacos', 'yes')).status).toBe(400);
		expect(await version()).toBe(before);
	});
});

describe('promote', () => {
	it('adds the recipe to the menu once', async () => {
		const before = await version();
		const recipe = getDiscoverPost('noodle-soup')!;
		const first = await promote(recipe.id);
		expect(first.status).toBe(201);
		expect(first.body.alreadyPromoted).toBe(false);
		expect(first.body.dish).toMatchObject({
			name: recipe.name,
			label: recipe.cuisine,
			steps: recipe.steps,
			tags: [...recipe.ingredients].sort(),
			plateStyle: recipe.plateStyle,
			plateShape: recipe.plateShape
		});
		expect(await version()).toBeGreaterThan(before);

		const again = await promote(recipe.id, partner);
		expect(again.status).toBe(200);
		expect(again.body).toMatchObject({ alreadyPromoted: true, dish: { id: first.body.dish.id } });
		expect(await listDishes(db.d1, me.user.householdId)).toHaveLength(1);

		await like(recipe.id);
		expect((await state()).saved[0].promotedDishId).toBe(first.body.dish.id);
		expect((await promote('nope')).status).toBe(404);
	});

	it('can promote again after the dish is deleted', async () => {
		const { dish } = (await promote('noodle-soup')).body;
		await like('noodle-soup');
		await deleteDish(db.d1, null, me.user.householdId, dish.id);
		expect((await state()).saved[0].promotedDishId).toBeNull();
		expect((await promote('noodle-soup')).body.alreadyPromoted).toBe(false);
	});

	it('leaves one dish when two members promote at the same time', async () => {
		const results = await Promise.all([
			promoteDiscoverPost(db.d1, me.user, 'noodle-soup'),
			promoteDiscoverPost(db.d1, partner.user, 'noodle-soup')
		]);
		const dishes = await listDishes(db.d1, me.user.householdId);
		expect(dishes).toHaveLength(1);
		expect(results.map((r) => r.ok && r.value.dish.id)).toEqual([dishes[0].id, dishes[0].id]);
		expect(results.filter((r) => r.ok && !r.value.alreadyPromoted)).toHaveLength(1);
	});
});

describe('shopping checkoffs', () => {
	it('checks, unchecks and clears items for the whole household', async () => {
		const before = await version();
		expect((await shop({ itemKey: '  Soy   Sauce ', checked: true })).body).toEqual({
			itemKey: 'soy sauce',
			checked: true
		});
		await shop({ itemKey: 'garlic', checked: true }, partner);
		await shop({ itemKey: 'limes', checked: true });
		await shop({ itemKey: 'limes', checked: false });
		expect((await state()).shopChecks).toEqual(['garlic', 'soy sauce']);

		expect((await shop({ action: 'clear_checked' })).body).toEqual({ cleared: 2 });
		expect((await state()).shopChecks).toEqual([]);
		expect(await version()).toBe(before + 5);
	});

	it.each([
		{ itemKey: '   ', checked: true },
		{ itemKey: 'x'.repeat(61), checked: true },
		{ itemKey: 'garlic' },
		{ action: 'drop_everything' }
	])('refuses %j', async (body) => {
		expect((await shop(body)).status).toBe(400);
	});
});

describe('serveDiscoverMedia', () => {
	const VIDEO = 'https://assets.mixkit.co/videos/3084/3084-720.mp4';
	const POSTER = 'https://assets.mixkit.co/videos/3084/3084-thumb-720-0.jpg';

	const upstream = (body: BodyInit | null, status: number, headers: Record<string, string>) =>
		vi.fn<typeof fetch>(async () => new Response(body, { status, headers }));
	const video = () => upstream('video', 200, { 'content-type': 'video/mp4' });

	type Asked = { id?: string; kind?: DiscoverMediaKind; range?: string | null };

	async function serve(
		fetchImpl: typeof fetch,
		{ id = 'shoyu-ramen', kind = 'video', range = null }: Asked = {},
		r2 = createTestR2()
	): Promise<Response> {
		const result = await serveDiscoverMedia(r2.bucket, id, kind, range, fetchImpl);
		return result.ok ? result.value : new Response(result.message, { status: result.status });
	}

	it.each(['nope', '', '../3084', '3084', 'https://evil.test/x.mp4', '__proto__'])(
		'never fetches for the unknown id %j',
		async (id) => {
			const fetchImpl = video();
			expect((await serve(fetchImpl, { id })).status).toBe(404);
			expect(fetchImpl).not.toHaveBeenCalled();
		}
	);

	it('streams the pinned file with its own headers only', async () => {
		const fetchImpl = upstream('poster', 200, {
			'content-type': 'image/jpeg',
			'content-length': '6',
			'content-disposition': 'attachment'
		});
		// Posters are small, so ranges only apply to the video.
		const res = await serve(fetchImpl, { kind: 'poster', range: 'bytes=0-1' });
		expect(res.status).toBe(200);
		expect(Object.fromEntries(res.headers)).toEqual({
			'content-type': 'image/jpeg',
			'content-length': '6',
			'cache-control': 'private, max-age=86400',
			'x-content-type-options': 'nosniff'
		});
		expect(await res.text()).toBe('poster');
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe(POSTER);
		expect(init).toMatchObject({ redirect: 'manual', headers: { accept: 'image/jpeg' } });
		expect(init?.headers).not.toHaveProperty('range');
	});

	it('passes a byte range on and answers 206', async () => {
		const fetchImpl = upstream('vi', 206, {
			'content-type': 'video/mp4',
			'content-length': '2',
			'content-range': 'bytes 0-1/100'
		});
		const res = await serve(fetchImpl, { range: 'bytes=0-1' });
		expect(res.status).toBe(206);
		expect(res.headers.get('accept-ranges')).toBe('bytes');
		expect(res.headers.get('content-range')).toBe('bytes 0-1/100');
		expect(res.headers.get('content-length')).toBe('2');
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe(VIDEO);
		expect(init?.headers).toMatchObject({ range: 'bytes=0-1' });
	});

	it.each(['bytes=0-1,5-6', 'bytes=9-1', 'bytes=-', 'items=0-1', 'bytes=a-b'])(
		'sends the whole file for the unusable range %j',
		async (range) => {
			const fetchImpl = video();
			expect((await serve(fetchImpl, { range })).status).toBe(200);
			expect(fetchImpl.mock.calls[0][1]?.headers).not.toHaveProperty('range');
		}
	);

	it('passes on a 416', async () => {
		const fetchImpl = upstream('<Error/>', 416, { 'content-range': 'bytes */100' });
		const res = await serve(fetchImpl, { range: 'bytes=500-' });
		expect(res.status).toBe(416);
		expect(res.headers.get('content-range')).toBe('bytes */100');
	});

	it.each([
		['a redirect', 302, 'video/mp4'],
		['an error', 403, 'video/mp4'],
		['an unrequested partial', 206, 'video/mp4'],
		['the wrong type', 200, 'text/html']
	])('refuses %s and cancels its body', async (_what, status, type) => {
		const cancel = vi.fn();
		const fetchImpl = vi.fn<typeof fetch>(
			async () =>
				new Response(new ReadableStream({ cancel }), {
					status,
					headers: { 'content-type': type, location: 'https://evil.test/' }
				})
		);
		const res = await serve(fetchImpl);
		expect(res.status).toBe(502);
		expect(cancel).toHaveBeenCalled();
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it('answers 502 when the upstream is unreachable', async () => {
		const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')));
		expect((await serve(fetchImpl)).status).toBe(502);
	});

	it.each([
		[null, 200, '0123456789', null],
		['bytes=2-4', 206, '234', 'bytes 2-4/10'],
		['bytes=7-', 206, '789', 'bytes 7-9/10'],
		['bytes=-3', 206, '789', 'bytes 7-9/10'],
		['bytes=8-99', 206, '89', 'bytes 8-9/10'],
		['bytes=10-', 416, '', 'bytes */10']
	])('prefers the R2 override (range %j)', async (range, status, body, contentRange) => {
		const fetchImpl = video();
		const r2 = createTestR2();
		await r2.put('discover/shoyu-ramen.mp4', '0123456789');
		const res = await serve(fetchImpl, { range }, r2);
		expect(res.status).toBe(status);
		expect(res.headers.get('content-range')).toBe(contentRange);
		if (status !== 416) expect(res.headers.get('content-length')).toBe(String(body.length));
		expect(await res.text()).toBe(body);
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});
