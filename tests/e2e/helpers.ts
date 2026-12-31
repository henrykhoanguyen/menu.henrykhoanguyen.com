import { crc32, deflateSync } from 'node:zlib';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

/** A token that keeps this run's records apart from earlier runs on the same D1. */
export const token = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A calendar date on this machine, the same day the browser sees. */
export function localDate(offsetDays = 0): string {
	const day = new Date();
	day.setDate(day.getDate() + offsetDays);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

export const isMobile = (testInfo: TestInfo) => testInfo.project.name === 'mobile';

/** Navigates and waits until SvelteKit has hydrated, so the first tap lands. */
export async function gotoReady(page: Page, path: string) {
	await page.goto(path);
	await expect(page.locator('html[data-hydrated]')).toBeAttached();
}

export type DishBody = {
	name: string;
	label?: string;
	tags?: string[];
	steps?: string[];
	plateStyle?: string;
};

export async function addDish(request: APIRequestContext, body: DishBody) {
	const res = await request.post('/api/dishes', { data: body });
	expect(res.status()).toBe(201);
	return (await res.json()) as { id: string; name: string };
}

export async function logMeal(
	request: APIRequestContext,
	body: { mealDate: string; slot: string; dishId: string }
) {
	const res = await request.post('/api/meals', { data: body });
	expect(res.status()).toBe(201);
	return (await res.json()) as { id: string };
}

export const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's IHDR chunk (bytes 16..23, big-endian). */
export function pngSize(bytes: Buffer): { width: number; height: number } {
	expect([...bytes.subarray(0, 8)]).toEqual(PNG_MAGIC);
	expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * Serves the Pick feed's posters locally and leaves its videos empty, which
 * makes the cards fall back to their posters. Nothing waits on the video host.
 */
export async function stubDiscoverMedia(page: Page) {
	const poster = makePng(72, 128);
	await page.route('**/api/discover/media/**', (route) =>
		route.request().url().includes('kind=poster')
			? route.fulfill({ contentType: 'image/png', body: poster })
			: route.fulfill({ contentType: 'video/mp4', body: '' })
	);
}

/** A real RGB PNG photo stand-in: a warm diagonal gradient the browser can decode. */
export function makePng(width: number, height: number): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body), body.length + 4);
		return out;
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, truecolour, no interlace
	const rows = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++) {
		const row = y * (width * 3 + 1);
		for (let x = 0; x < width; x++) {
			const t = (x + y) / (width + height);
			rows.set([200 - 60 * t, 100 + 80 * t, 70 + 40 * t], row + 1 + x * 3);
		}
	}
	return Buffer.concat([
		Buffer.from(PNG_MAGIC),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
}
