import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadPhoto } from './dishes';

describe('uploadPhoto', () => {
	afterEach(() => vi.unstubAllGlobals());

	/** The form uploadPhoto posts for `target`. */
	async function sent(target: Parameters<typeof uploadPhoto>[1]): Promise<FormData> {
		const fetch = vi.fn(async () => Response.json({ id: 'p1' }));
		vi.stubGlobal('fetch', fetch);
		const blob = new Blob([new Uint8Array([1])], { type: 'image/webp' });
		await uploadPhoto({ blob, width: 10, height: 10 }, target);
		return (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
	}

	it('marks a cutout cover so it is served on top of the plate', async () => {
		const form = await sent({ kind: 'dish_cover', dishId: 'd1', isCutout: true });
		expect(form.get('isCutout')).toBe('1');
		expect(form.get('kind')).toBe('dish_cover');
	});

	it('leaves the flag off for a full photo', async () => {
		expect((await sent({ kind: 'dish_cover', dishId: 'd1' })).has('isCutout')).toBe(false);
		expect(
			(await sent({ kind: 'dish_cover', dishId: 'd1', isCutout: false })).has('isCutout')
		).toBe(false);
	});
});
