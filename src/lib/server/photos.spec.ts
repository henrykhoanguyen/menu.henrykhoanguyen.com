// Integration tests for the photo pipeline: magic-byte sniffing, limits, and
// upload/serve/delete through the hook and handlers with an in-memory R2.

import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../../hooks.server';
import * as dishRoute from '../../routes/api/dishes/[id]/+server';
import * as dishesRoute from '../../routes/api/dishes/+server';
import * as photoRoute from '../../routes/api/photos/[id]/+server';
import * as photosRoute from '../../routes/api/photos/+server';
import type { SessionUser } from './auth';
import { MAX_PHOTO_BYTES, detectImageType, parseUpload, validateImageBytes } from './photos';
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

// Smallest real files of each type: a 1x1 lossless WebP, a JPEG header, a PNG header.
const WEBP = new Uint8Array([
	0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
	0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe,
	0x07, 0x00
]);
const JPEG = new Uint8Array([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01
]);
const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]);
const text = (s: string) => new TextEncoder().encode(s);

let db: TestD1;
let r2: TestR2;
let me: { user: SessionUser; cookies: TestCookies };
let them: { user: SessionUser; cookies: TestCookies };
let dishId: string;

async function call(handler: Handler, path: string, init: TestEventInit = {}) {
	const event = createEvent(path, { db, r2, cookies: me.cookies, ...init });
	const response = await handle({ event, resolve: async (e) => handler(e) });
	const type = response.headers.get('content-type') ?? '';
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const body: any = type.includes('json')
		? await response.json()
		: type.startsWith('image/')
			? new Uint8Array(await response.arrayBuffer())
			: await response.text();
	return { response, status: response.status, body };
}

async function newDish(cookies = me.cookies) {
	const res = await call(dishesRoute.POST, '/api/dishes', {
		method: 'POST',
		body: { name: 'Pho' },
		cookies
	});
	return res.body.id as string;
}

function form(
	fields: Record<string, string>,
	bytes: Uint8Array<ArrayBuffer> = WEBP,
	type = 'image/webp'
) {
	const data = new FormData();
	data.set('file', new File([bytes], 'photo', { type }));
	for (const [key, value] of Object.entries(fields)) data.set(key, value);
	return data;
}

const upload = (data: FormData, cookies = me.cookies) =>
	call(photosRoute.POST, '/api/photos', { method: 'POST', form: data, cookies });

const getPhoto = (id: string, cookies = me.cookies) =>
	call(photoRoute.GET, `/api/photos/${id}`, { params: { id }, cookies });

const deletePhoto = (id: string, cookies = me.cookies) =>
	call(photoRoute.DELETE, `/api/photos/${id}`, { method: 'DELETE', params: { id }, cookies });

const dishDetail = async (id = dishId) =>
	(await call(dishRoute.GET, `/api/dishes/${id}`, { params: { id } })).body;

const version = () => getHouseholdSyncVersion(db.d1, me.user.householdId) as Promise<number>;

function logMeal(householdId = me.user.householdId) {
	const id = crypto.randomUUID();
	db.sqlite
		.prepare(
			`INSERT INTO meal_logs (id, household_id, meal_date, slot) VALUES (?, ?, '2026-12-25', 'dinner')`
		)
		.run(id, householdId);
	return id;
}

beforeEach(async () => {
	db = createTestDb();
	r2 = createTestR2();
	me = await seedMember(db, 'Henry', 'henry@example.com');
	them = await seedMember(db, 'Other', 'other@example.com');
	dishId = await newDish();
});

describe('magic bytes', () => {
	it('detects WebP, JPEG and PNG from their leading bytes', () => {
		expect(detectImageType(WEBP)).toEqual({ mimeType: 'image/webp', ext: 'webp' });
		expect(detectImageType(JPEG)).toEqual({ mimeType: 'image/jpeg', ext: 'jpg' });
		expect(detectImageType(PNG)).toEqual({ mimeType: 'image/png', ext: 'png' });
	});

	it('rejects everything else', () => {
		const riffWave = new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text('WAVE')]);
		for (const bytes of [
			text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
			text('<!doctype html><script>alert(1)</script>'),
			text('GIF89a\x01\x00\x01\x00'),
			riffWave,
			new Uint8Array([0xff, 0xd8]),
			new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
			crypto.getRandomValues(new Uint8Array(64)).map((b, i) => (i === 0 ? 0 : b))
		]) {
			expect(detectImageType(bytes)).toBeNull();
		}
	});

	it('checks size before type', () => {
		expect(validateImageBytes(new Uint8Array())).toMatchObject({ ok: false, status: 400 });
		const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
		big.set(JPEG);
		expect(validateImageBytes(big)).toMatchObject({ ok: false, status: 413 });
		const exact = new Uint8Array(MAX_PHOTO_BYTES);
		exact.set(JPEG);
		expect(validateImageBytes(exact)).toMatchObject({ ok: true });
		expect(validateImageBytes(text('<svg/>'))).toMatchObject({ ok: false, status: 415 });
	});
});

describe('POST /api/photos', () => {
	it('stores a cover in R2 and D1, sets the dish cover and bumps the version', async () => {
		const before = await version();
		const res = await upload(form({ kind: 'dish_cover', dishId, width: '1600', height: '1200' }));
		expect(res.status, JSON.stringify(res.body)).toBe(201);
		const photo = res.body;
		expect(photo).toMatchObject({
			kind: 'dish_cover',
			dishId,
			mealLogId: null,
			mimeType: 'image/webp',
			byteSize: WEBP.byteLength,
			width: 1600,
			height: 1200,
			url: `/api/photos/${photo.id}`
		});
		const key = `households/${me.user.householdId}/dish_cover/${photo.id}.webp`;
		expect([...r2.objects.keys()]).toEqual([key]);
		expect(r2.objects.get(key)!.bytes).toEqual(WEBP);
		expect(await version()).toBe(before + 1);
		const dish = await dishDetail();
		expect(dish).toMatchObject({ coverPhotoId: photo.id, coverUrl: photo.url });
		expect(dish.photos.map((p: { id: string }) => p.id)).toEqual([photo.id]);
	});

	it('stores whether a photo is a cutout, defaulting to not', async () => {
		const plain = await upload(form({ kind: 'dish_step', dishId }));
		expect(plain.status, JSON.stringify(plain.body)).toBe(201);
		expect(plain.body.isCutout).toBe(false);
		for (const value of ['1', 'true', ' TRUE ']) {
			const res = await upload(form({ kind: 'dish_cover', dishId, isCutout: value }, PNG));
			expect(res.status, value).toBe(201);
			expect(res.body.isCutout, value).toBe(true);
		}
		for (const value of ['', '0', 'false', 'False']) {
			const res = await upload(form({ kind: 'dish_cover', dishId, isCutout: value }));
			expect(res.status, value).toBe(201);
			expect(res.body.isCutout, value).toBe(false);
		}
		const stored = db.sqlite
			.prepare('SELECT is_cutout FROM photos WHERE id = ?')
			.get(plain.body.id) as { is_cutout: number };
		expect(stored.is_cutout).toBe(0);
	});

	it('rejects a cutout flag that is not true or false', async () => {
		const res = await upload(form({ kind: 'dish_step', dishId, isCutout: 'yes' }));
		expect(res.status).toBe(400);
		expect(r2.objects.size).toBe(0);
	});

	it('says whether the dish cover is a cutout', async () => {
		const listed = async () =>
			(await call(dishesRoute.GET, '/api/dishes')).body.dishes.find(
				(d: { id: string }) => d.id === dishId
			);
		expect(await dishDetail()).toMatchObject({ coverUrl: null, coverIsCutout: false });
		expect(await listed()).toMatchObject({ coverIsCutout: false });

		const cutout = await upload(form({ kind: 'dish_cover', dishId, isCutout: '1' }, PNG));
		expect(cutout.status).toBe(201);
		const detail = await dishDetail();
		expect(detail).toMatchObject({ coverPhotoId: cutout.body.id, coverIsCutout: true });
		expect(detail.photos[0]).toMatchObject({ id: cutout.body.id, isCutout: true });
		expect(await listed()).toMatchObject({ coverIsCutout: true });

		const plain = await upload(form({ kind: 'dish_cover', dishId }));
		expect(plain.status).toBe(201);
		expect(await dishDetail()).toMatchObject({ coverPhotoId: plain.body.id, coverIsCutout: false });
		expect(await listed()).toMatchObject({ coverIsCutout: false });
	});

	it('uses magic bytes, not the declared type', async () => {
		const jpegAsWebp = await upload(form({ kind: 'dish_step', dishId }, JPEG, 'image/webp'));
		expect(jpegAsWebp.status).toBe(201);
		expect(jpegAsWebp.body.mimeType).toBe('image/jpeg');
		expect([...r2.objects.keys()][0]).toMatch(/\.jpg$/);

		const png = await upload(form({ kind: 'dish_step', dishId }, PNG, 'application/octet-stream'));
		expect(png.body.mimeType).toBe('image/png');

		for (const [bytes, type] of [
			[
				text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
				'image/svg+xml'
			],
			[text('<html><body>hi</body></html>'), 'image/jpeg'],
			[text('GIF89a....'), 'image/gif'],
			[crypto.getRandomValues(new Uint8Array(100)).map((b, i) => (i === 0 ? 1 : b)), 'image/png']
		] as const) {
			const res = await upload(form({ kind: 'dish_step', dishId }, bytes, type));
			expect(res.status, type).toBe(415);
		}
		expect(r2.objects.size).toBe(2);
	});

	it('rejects empty, oversize and non-multipart uploads', async () => {
		expect((await upload(form({ kind: 'dish_cover', dishId }, new Uint8Array()))).status).toBe(400);

		const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
		big.set(WEBP);
		const oversize = await upload(form({ kind: 'dish_cover', dishId }, big));
		expect(oversize.status).toBe(413);

		const missingFile = new FormData();
		missingFile.set('kind', 'dish_cover');
		missingFile.set('dishId', dishId);
		expect((await upload(missingFile)).status).toBe(400);

		const json = await call(photosRoute.POST, '/api/photos', {
			method: 'POST',
			body: { kind: 'dish_cover', dishId }
		});
		expect(json.status).toBe(415);

		const huge = await call(photosRoute.POST, '/api/photos', {
			method: 'POST',
			raw: {
				body: 'x',
				headers: {
					'content-type': 'multipart/form-data; boundary=x',
					'content-length': String(MAX_PHOTO_BYTES * 2)
				}
			}
		});
		expect(huge.status).toBe(413);
		expect(r2.objects.size).toBe(0);
	});

	it('stops reading an oversized upload that declares no length', async () => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (++sent > 50) controller.close();
				else controller.enqueue(chunk);
			}
		});
		const request = new Request('https://menu.test/api/photos', {
			method: 'POST',
			headers: { 'content-type': 'multipart/form-data; boundary=x' },
			body,
			duplex: 'half'
		} as RequestInit);
		expect(await parseUpload(request)).toMatchObject({ ok: false, status: 413 });
		expect(sent).toBeLessThan(10);
	});

	it('validates kind, target and numeric fields', async () => {
		expect((await upload(form({ kind: 'avatar', dishId }))).status).toBe(400);
		expect((await upload(form({ kind: 'dish_step' }))).status).toBe(400);
		expect((await upload(form({ kind: 'meal', dishId }))).status).toBe(400);
		expect((await upload(form({ kind: 'dish_step', dishId, width: '-5' }))).status).toBe(400);
		expect((await upload(form({ kind: 'dish_step', dishId, sortOrder: 'abc' }))).status).toBe(400);
		expect((await upload(form({ kind: 'dish_step', dishId: 'nope' }))).status).toBe(404);
		expect((await upload(form({ kind: 'meal', mealLogId: 'nope' }))).status).toBe(404);
		expect(r2.objects.size).toBe(0);
	});

	it("404s for another household's dish or meal", async () => {
		const theirDish = await newDish(them.cookies);
		const theirMeal = logMeal(them.user.householdId);
		expect((await upload(form({ kind: 'dish_cover', dishId: theirDish }))).status).toBe(404);
		expect((await upload(form({ kind: 'meal', mealLogId: theirMeal }))).status).toBe(404);
		expect(r2.objects.size).toBe(0);
	});

	it('replaces the previous cover in D1 and R2', async () => {
		const first = (await upload(form({ kind: 'dish_cover', dishId }))).body;
		const second = (await upload(form({ kind: 'dish_cover', dishId }, PNG))).body;
		expect(second.id).not.toBe(first.id);
		const dish = await dishDetail();
		expect(dish.coverPhotoId).toBe(second.id);
		expect(dish.photos.map((p: { id: string }) => p.id)).toEqual([second.id]);
		expect([...r2.objects.keys()]).toEqual([
			`households/${me.user.householdId}/dish_cover/${second.id}.png`
		]);
		expect((await getPhoto(first.id)).status).toBe(404);
	});

	it('allows five step photos per dish, numbering them in order', async () => {
		for (let i = 0; i < 5; i++) {
			const res = await upload(form({ kind: 'dish_step', dishId }));
			expect(res.status).toBe(201);
			expect(res.body.sortOrder).toBe(i);
		}
		const sixth = await upload(form({ kind: 'dish_step', dishId }));
		expect(sixth.status).toBe(400);
		expect(sixth.body.error).toContain('5');
		expect(r2.objects.size).toBe(5);
		// A cover doesn't count against the step limit.
		expect((await upload(form({ kind: 'dish_cover', dishId }))).status).toBe(201);
		const dish = await dishDetail();
		expect(dish.stepPhotoCount).toBe(5);
		expect(dish.photos.map((p: { kind: string }) => p.kind)).toEqual([
			'dish_cover',
			...Array(5).fill('dish_step')
		]);
	});

	it('allows five photos per meal', async () => {
		const meal = logMeal();
		for (let i = 0; i < 5; i++) {
			const res = await upload(form({ kind: 'meal', mealLogId: meal }));
			expect(res.status).toBe(201);
			expect(res.body).toMatchObject({ kind: 'meal', mealLogId: meal, dishId: null });
		}
		expect((await upload(form({ kind: 'meal', mealLogId: meal }))).status).toBe(400);
		expect((await upload(form({ kind: 'meal', mealLogId: logMeal() }))).status).toBe(201);
		expect([...r2.objects.keys()].every((k) => k.includes('/meal/'))).toBe(true);
	});

	it('requires a session and photo storage', async () => {
		const anon = await upload(form({ kind: 'dish_cover', dishId }), new TestCookies());
		expect(anon.status).toBe(401);
		const noBucket = await call(photosRoute.POST, '/api/photos', {
			method: 'POST',
			form: form({ kind: 'dish_cover', dishId }),
			r2: null
		});
		expect(noBucket.status).toBe(503);
	});
});

describe('GET /api/photos/[id]', () => {
	it('streams the exact bytes with safe headers', async () => {
		const photo = (await upload(form({ kind: 'dish_cover', dishId }))).body;
		const res = await getPhoto(photo.id);
		expect(res.status).toBe(200);
		expect(res.response.headers.get('content-type')).toBe('image/webp');
		expect(res.response.headers.get('content-length')).toBe(String(WEBP.byteLength));
		expect(res.response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
		expect(res.body).toEqual(WEBP);
	});

	it('404s across households, for unknown ids, and when signed out it 401s', async () => {
		const photo = (await upload(form({ kind: 'dish_cover', dishId }))).body;
		expect((await getPhoto(photo.id, them.cookies)).status).toBe(404);
		expect((await getPhoto('nope')).status).toBe(404);
		expect((await getPhoto(photo.id, new TestCookies())).status).toBe(401);
	});
});

describe('DELETE /api/photos/[id]', () => {
	it('removes the row and object, clears the cover and bumps the version', async () => {
		const photo = (await upload(form({ kind: 'dish_cover', dishId }))).body;
		const before = await version();
		const res = await deletePhoto(photo.id);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ deleted: true });
		expect(r2.objects.size).toBe(0);
		expect(await version()).toBe(before + 1);
		const dish = await dishDetail();
		expect(dish).toMatchObject({ coverPhotoId: null, coverUrl: null, photos: [] });
		expect((await deletePhoto(photo.id)).status).toBe(404);
	});

	it('clears a step photo that was chosen as cover via PATCH', async () => {
		const step = (await upload(form({ kind: 'dish_step', dishId }))).body;
		const patched = await call(dishRoute.PATCH, `/api/dishes/${dishId}`, {
			method: 'PATCH',
			params: { id: dishId },
			body: { coverPhotoId: step.id }
		});
		expect(patched.body.coverPhotoId).toBe(step.id);
		await deletePhoto(step.id);
		expect((await dishDetail()).coverPhotoId).toBeNull();
	});

	it("cannot delete another household's photo", async () => {
		const photo = (await upload(form({ kind: 'dish_cover', dishId }))).body;
		expect((await deletePhoto(photo.id, them.cookies)).status).toBe(404);
		expect(r2.objects.size).toBe(1);
		expect((await getPhoto(photo.id)).status).toBe(200);
	});
});

describe('dish deletion', () => {
	it('cleans up the R2 objects of every dish photo', async () => {
		await upload(form({ kind: 'dish_cover', dishId }));
		await upload(form({ kind: 'dish_step', dishId }));
		await upload(form({ kind: 'dish_step', dishId }, JPEG));
		const meal = logMeal();
		await upload(form({ kind: 'meal', mealLogId: meal }));
		const otherDish = await newDish();
		await upload(form({ kind: 'dish_cover', dishId: otherDish }));
		expect(r2.objects.size).toBe(5);

		const res = await call(dishRoute.DELETE, `/api/dishes/${dishId}`, {
			method: 'DELETE',
			params: { id: dishId }
		});
		expect(res.status).toBe(200);
		const keys = [...r2.objects.keys()];
		expect(keys).toHaveLength(2);
		expect(keys.some((k) => k.includes('/meal/'))).toBe(true);
		expect(
			db.sqlite.prepare('SELECT count(*) AS n FROM photos WHERE dish_id = ?').get(dishId)
		).toEqual({
			n: 0
		});
	});

	it('still deletes the dish when R2 cleanup fails', async () => {
		await upload(form({ kind: 'dish_cover', dishId }));
		r2.delete = async () => {
			throw new Error('R2 is down');
		};
		const errors: unknown[] = [];
		const original = console.error;
		console.error = (...args: unknown[]) => errors.push(args);
		try {
			const res = await call(dishRoute.DELETE, `/api/dishes/${dishId}`, {
				method: 'DELETE',
				params: { id: dishId }
			});
			expect(res.status).toBe(200);
		} finally {
			console.error = original;
		}
		expect(errors).toHaveLength(1);
		expect(db.sqlite.prepare('SELECT count(*) AS n FROM dishes WHERE id = ?').get(dishId)).toEqual({
			n: 0
		});
	});
});

describe('PATCH coverPhotoId', () => {
	it("only accepts this dish's own photos", async () => {
		const otherDish = await newDish();
		const foreign = (await upload(form({ kind: 'dish_step', dishId: otherDish }))).body;
		const res = await call(dishRoute.PATCH, `/api/dishes/${dishId}`, {
			method: 'PATCH',
			params: { id: dishId },
			body: { coverPhotoId: foreign.id }
		});
		expect(res.status).toBe(400);
		const cleared = await call(dishRoute.PATCH, `/api/dishes/${dishId}`, {
			method: 'PATCH',
			params: { id: dishId },
			body: { coverPhotoId: null }
		});
		expect(cleared.status).toBe(200);
	});
});
