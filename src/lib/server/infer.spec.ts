// Photo inference: request validation, the upstream call and its single retry,
// the per-user rate limit, and cleaning the model's reply to the Menu limits.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MENU_LIMITS } from '$lib/menu';
import * as inferRoute from '../../routes/api/dishes/infer/+server';
import {
	INFER_LIMITS,
	INFER_MODEL,
	INFER_URL,
	handleInferRequest,
	inferDish,
	parseInferImages,
	parseInferredDish,
	resetInferState
} from './infer';
import { createEvent } from './testing';
import { createRateLimiter, createTtlCache } from './throttle';

const IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const USER = {
	id: 'user-1',
	householdId: 'house-1',
	name: 'Ana',
	email: 'ana@example.com',
	role: 'owner' as const
};

const DISH = {
	name: 'Spaghetti Carbonara',
	label: 'Dinner',
	ingredients: ['Spaghetti', 'eggs', 'pecorino'],
	ingredientLines: ['200g spaghetti', '2 eggs'],
	steps: ['1. Boil the pasta.', 'Step 2: Mix eggs and cheese.']
};

const reply = (content: unknown, status = 200) =>
	new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
		status,
		headers: { 'content-type': 'application/json' }
	});

const jsonRequest = (body: unknown) =>
	new Request('https://menu.test/api/dishes/infer', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});

const noSleep = () => Promise.resolve();

beforeEach(() => resetInferState());

describe('parseInferImages', () => {
	it('accepts one to four small JPEG, PNG or WebP data URLs', () => {
		const images = [IMAGE, 'data:image/png;base64,iVBORw0K', 'data:image/webp;base64,UklGRg=='];
		expect(parseInferImages({ images })).toEqual({ ok: true, value: images });
	});

	it('rejects missing, empty and too many images', () => {
		expect(parseInferImages({}).ok).toBe(false);
		expect(parseInferImages(null).ok).toBe(false);
		expect(parseInferImages({ images: [] }).ok).toBe(false);
		expect(parseInferImages({ images: Array(5).fill(IMAGE) }).ok).toBe(false);
	});

	it('rejects other types and malformed data URLs', () => {
		for (const image of [
			'data:image/svg+xml;base64,PHN2Zz4=',
			'data:image/gif;base64,R0lGOD',
			'https://example.com/a.jpg',
			'data:image/jpeg;base64,not base64!',
			42
		]) {
			expect(parseInferImages({ images: [image] })).toMatchObject({ ok: false, status: 400 });
		}
	});

	it('rejects an image over the size cap', () => {
		const big = `data:image/jpeg;base64,${'A'.repeat(INFER_LIMITS.imageChars + 1)}`;
		const fits = `data:image/jpeg;base64,${'A'.repeat(INFER_LIMITS.imageChars)}`;
		expect(parseInferImages({ images: [big] })).toMatchObject({ ok: false, status: 400 });
		expect(parseInferImages({ images: [fits] }).ok).toBe(true);
	});
});

describe('parseInferredDish', () => {
	it('cleans names, tags, lines and steps', () => {
		expect(parseInferredDish(JSON.stringify(DISH))).toEqual({
			name: 'Spaghetti Carbonara',
			label: 'Dinner',
			ingredients: ['spaghetti', 'eggs', 'pecorino'],
			ingredientLines: ['200g spaghetti', '2 eggs'],
			steps: ['Boil the pasta.', 'Mix eggs and cheese.']
		});
	});

	it('strips tags and control characters a photo talked the model into', () => {
		const dish = parseInferredDish(
			JSON.stringify({
				name: 'Pho<script>alert(1)</script>\u0007',
				steps: ['Simmer <img src=x onerror=alert(1)>the\u0000 bones.']
			})
		);
		expect(dish).toMatchObject({ name: 'Pho alert(1)', steps: ['Simmer the bones.'] });
	});

	it('strips a markdown fence', () => {
		const content = '```json\n' + JSON.stringify(DISH) + '\n```';
		expect(parseInferredDish(content)?.name).toBe('Spaghetti Carbonara');
	});

	it('dedupes ingredients case-insensitively and collapses whitespace', () => {
		const dish = parseInferredDish(
			JSON.stringify({ name: '  Pho \n Bo ', ingredients: ['Beef', ' beef ', 'Rice  Noodles', 7] })
		);
		expect(dish?.name).toBe('Pho Bo');
		expect(dish?.ingredients).toEqual(['beef', 'rice noodles']);
		expect(dish?.label).toBe('');
		expect(dish?.steps).toEqual([]);
	});

	it('keeps step text that only starts with a number', () => {
		const dish = parseInferredDish(
			JSON.stringify({
				name: 'Stew',
				steps: ['2-3 minutes more.', '1.5 cups stock go in.', '3) Serve']
			})
		);
		expect(dish?.steps).toEqual(['2-3 minutes more.', '1.5 cups stock go in.', 'Serve']);
	});

	it('clamps everything to the Menu limits', () => {
		const dish = parseInferredDish(
			JSON.stringify({
				name: 'n'.repeat(500),
				label: 'l'.repeat(500),
				ingredients: Array.from({ length: 50 }, (_, i) => `${'t'.repeat(60)}${i}`),
				ingredientLines: Array.from({ length: 50 }, (_, i) => `line ${i}`),
				steps: Array.from({ length: 50 }, () => 's'.repeat(900))
			})
		)!;
		expect(dish.name).toHaveLength(MENU_LIMITS.name);
		expect(dish.label).toHaveLength(MENU_LIMITS.label);
		expect(dish.ingredients.length).toBeLessThanOrEqual(MENU_LIMITS.tags);
		expect(dish.ingredients.every((tag) => tag.length <= MENU_LIMITS.tag)).toBe(true);
		expect(dish.ingredientLines).toHaveLength(MENU_LIMITS.tags);
		expect(dish.steps).toHaveLength(MENU_LIMITS.steps);
		expect(dish.steps.every((step) => step.length <= MENU_LIMITS.step)).toBe(true);
	});

	it('returns null for non-JSON, non-objects and empty names', () => {
		expect(parseInferredDish('a carbonara')).toBeNull();
		expect(parseInferredDish('[1, 2]')).toBeNull();
		expect(parseInferredDish('{"name": "  "}')).toBeNull();
		expect(parseInferredDish('{"label": "Dinner"}')).toBeNull();
	});
});

describe('inferDish', () => {
	it('calls the OpenAI-compatible endpoint with the key and images', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => reply(JSON.stringify(DISH)));
		const result = await inferDish('secret-key', [IMAGE, IMAGE], { fetchImpl, sleep: noSleep });
		expect(result.ok).toBe(true);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe(INFER_URL);
		expect(init?.method).toBe('POST');
		expect((init?.headers as Record<string, string>).authorization).toBe('Bearer secret-key');
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		const body = JSON.parse(String(init?.body));
		expect(body).toMatchObject({
			model: INFER_MODEL,
			temperature: 0.2,
			max_tokens: 1500,
			response_format: { type: 'json_object' }
		});
		expect(body.messages[0].role).toBe('system');
		const parts = body.messages[1].content;
		expect(parts[0].type).toBe('text');
		expect(parts.slice(1)).toEqual([
			{ type: 'image_url', image_url: { url: IMAGE } },
			{ type: 'image_url', image_url: { url: IMAGE } }
		]);
	});

	it.each([503, 429])('retries once after %i, waiting 1.5s', async (status) => {
		const fetchImpl = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response('busy', { status }))
			.mockResolvedValueOnce(reply(JSON.stringify(DISH)));
		const sleep = vi.fn(noSleep);
		const result = await inferDish('k', [IMAGE], { fetchImpl, sleep });
		expect(result).toMatchObject({ ok: true, value: { name: 'Spaghetti Carbonara' } });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledWith(1500);
	});

	it('gives up after one retry', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => new Response('busy', { status: 503 }));
		const result = await inferDish('k', [IMAGE], { fetchImpl, sleep: noSleep });
		expect(result).toMatchObject({ ok: false, status: 503 });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	it('never follows redirects, and lets go of the body it refuses', async () => {
		const cancel = vi.fn();
		const fetchImpl = vi.fn<typeof fetch>(
			async () => new Response(new ReadableStream({ cancel }), { status: 302 })
		);
		const result = await inferDish('key', [IMAGE], { fetchImpl, sleep: noSleep });
		expect(result).toMatchObject({ ok: false, status: 502 });
		expect(fetchImpl.mock.calls[0][1]?.redirect).toBe('manual');
		expect(cancel).toHaveBeenCalledTimes(1);
	});

	it('does not retry other failures', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => new Response('bad', { status: 400 }));
		const sleep = vi.fn(noSleep);
		const result = await inferDish('k', [IMAGE], { fetchImpl, sleep });
		expect(result).toMatchObject({ ok: false, status: 502 });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('maps network errors and timeouts', async () => {
		const down = vi.fn<typeof fetch>(async () => {
			throw new TypeError('fetch failed');
		});
		expect(await inferDish('k', [IMAGE], { fetchImpl: down })).toMatchObject({ status: 502 });
		const slow = vi.fn<typeof fetch>(async () => {
			throw new DOMException('timed out', 'TimeoutError');
		});
		expect(await inferDish('k', [IMAGE], { fetchImpl: slow })).toMatchObject({ status: 504 });
	});

	it('returns 502 for unreadable model output', async () => {
		for (const response of [
			reply('not json'),
			reply('{"name": ""}'),
			reply(null),
			new Response('<html>', { status: 200 })
		]) {
			const fetchImpl = vi.fn<typeof fetch>(async () => response);
			expect(await inferDish('k', [IMAGE], { fetchImpl })).toMatchObject({
				ok: false,
				status: 502
			});
		}
	});
});

describe('handleInferRequest', () => {
	it('rejects bad bodies before calling upstream', async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		const bad = [
			new Request('https://menu.test/x', { method: 'POST', body: 'nope' }),
			jsonRequest({ images: [] }),
			jsonRequest({ images: ['data:text/html;base64,PGI+'] }),
			jsonRequest({
				images: Array(4).fill(`data:image/png;base64,${'A'.repeat(599_000)}`),
				pad: 'x'.repeat(200_000)
			})
		];
		for (const request of bad) {
			const response = await handleInferRequest(request, 'u', 'k', { fetchImpl });
			expect(response.status).toBe(400);
		}
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('limits each member to 12 requests per 10 minutes', async () => {
		const fetchImpl = vi.fn<typeof fetch>(async () => reply(JSON.stringify(DISH)));
		let clock = 1_000_000;
		const deps = { fetchImpl, now: () => clock };
		for (let i = 0; i < 12; i++) {
			const response = await handleInferRequest(jsonRequest({ images: [IMAGE] }), 'a', 'k', deps);
			expect(response.status).toBe(200);
		}
		const limited = await handleInferRequest(jsonRequest({ images: [IMAGE] }), 'a', 'k', deps);
		expect(limited.status).toBe(429);
		expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
		// Another member is unaffected, and the window slides.
		expect(
			(await handleInferRequest(jsonRequest({ images: [IMAGE] }), 'b', 'k', deps)).status
		).toBe(200);
		clock += INFER_LIMITS.windowMs;
		expect(
			(await handleInferRequest(jsonRequest({ images: [IMAGE] }), 'a', 'k', deps)).status
		).toBe(200);
	});
});

describe('POST /api/dishes/infer', () => {
	it('requires a signed-in member', async () => {
		const event = createEvent('/api/dishes/infer', { method: 'POST', body: { images: [IMAGE] } });
		expect((await inferRoute.POST(event)).status).toBe(401);
	});

	it('is unavailable without an API key', async () => {
		for (const key of [undefined, '   ']) {
			const event = createEvent('/api/dishes/infer', {
				method: 'POST',
				body: { images: [IMAGE] },
				user: USER
			});
			if (key !== undefined) event.platform!.env.GEMINI_API_KEY = key;
			const response = await inferRoute.POST(event);
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({
				error: 'Photo inference is not configured right now.'
			});
		}
	});
});

describe('throttle helpers', () => {
	it('bounds the number of tracked keys', () => {
		const limiter = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 });
		expect(limiter.check('a', 0).allowed).toBe(true);
		expect(limiter.check('a', 1).allowed).toBe(false);
		limiter.check('b', 2);
		limiter.check('c', 3);
		// "a" was evicted as the least recently seen key.
		expect(limiter.check('a', 4).allowed).toBe(true);
	});

	it('expires and evicts cache entries', () => {
		const cache = createTtlCache<number>({ ttlMs: 100, maxEntries: 2 });
		cache.set('a', 1, 0);
		expect(cache.get('a', 99)).toBe(1);
		expect(cache.get('a', 100)).toBeUndefined();
		cache.set('a', 1, 0);
		cache.set('b', 2, 0);
		cache.set('c', 3, 0);
		expect(cache.get('a', 1)).toBeUndefined();
		expect(cache.get('c', 1)).toBe(3);
	});
});
