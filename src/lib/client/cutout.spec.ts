import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ALPHA_THRESHOLD,
	CUTOUT_PADDING,
	CutoutError,
	alphaBoundingBox,
	createLazySegmenter,
	cutOutFood,
	cutoutErrorMessage,
	frameSubject,
	modelProgress,
	setSegmenter,
	toCutoutError,
	type AlphaBox,
	type CutoutProgress,
	type Segmenter
} from './cutout';
import { computeCropRect } from './image';

/** RGBA pixels, clear except for `boxes` painted at `alpha`. */
function pixels(width: number, height: number, boxes: (AlphaBox & { alpha?: number })[]) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (const { x, y, width: w, height: h, alpha = 255 } of boxes) {
		for (let j = y; j < y + h; j++) {
			for (let i = x; i < x + w; i++) data[(j * width + i) * 4 + 3] = alpha;
		}
	}
	return data;
}

describe('alphaBoundingBox', () => {
	it('finds the tight box around solid pixels', () => {
		const data = pixels(100, 80, [{ x: 20, y: 10, width: 30, height: 40 }]);
		expect(alphaBoundingBox(data, 100, 80)).toEqual({ x: 20, y: 10, width: 30, height: 40 });
	});

	it('spans every solid region', () => {
		const data = pixels(100, 100, [
			{ x: 10, y: 10, width: 20, height: 20 },
			{ x: 60, y: 50, width: 30, height: 40 }
		]);
		expect(alphaBoundingBox(data, 100, 100)).toEqual({ x: 10, y: 10, width: 80, height: 80 });
	});

	it('ignores faint alpha haze below the threshold', () => {
		const data = pixels(100, 100, [
			{ x: 0, y: 0, width: 100, height: 100, alpha: ALPHA_THRESHOLD - 1 },
			{ x: 40, y: 30, width: 20, height: 10 }
		]);
		expect(alphaBoundingBox(data, 100, 100)).toEqual({ x: 40, y: 30, width: 20, height: 10 });
	});

	it('ignores stray specks far from the food', () => {
		const data = pixels(1000, 1000, [
			{ x: 300, y: 300, width: 400, height: 400 },
			{ x: 2, y: 3, width: 2, height: 2 },
			{ x: 990, y: 995, width: 1, height: 1 }
		]);
		expect(alphaBoundingBox(data, 1000, 1000)).toEqual({ x: 300, y: 300, width: 400, height: 400 });
	});

	it('returns null when nothing is solid', () => {
		expect(alphaBoundingBox(pixels(50, 50, []), 50, 50)).toBeNull();
		const haze = pixels(50, 50, [{ x: 0, y: 0, width: 50, height: 50, alpha: 10 }]);
		expect(alphaBoundingBox(haze, 50, 50)).toBeNull();
	});

	it('honours a custom threshold', () => {
		const data = pixels(10, 10, [{ x: 2, y: 2, width: 3, height: 3, alpha: 100 }]);
		expect(alphaBoundingBox(data, 10, 10, 101)).toBeNull();
		expect(alphaBoundingBox(data, 10, 10, 100)).toEqual({ x: 2, y: 2, width: 3, height: 3 });
	});
});

describe('frameSubject', () => {
	it('sets the food across about three quarters of the plate', () => {
		// A cutout's crop square is served over the whole 100-unit plate.
		const box = { x: 300, y: 300, width: 400, height: 400 };
		const rect = computeCropRect(1000, 1000, frameSubject(1000, 1000, box));
		const share = box.width / rect.sw;
		expect(share).toBeGreaterThanOrEqual(0.75);
		expect(share).toBeLessThanOrEqual(0.8);
	});

	it('centres the food in the frame with padding all round', () => {
		const box = { x: 250, y: 300, width: 400, height: 320 };
		const crop = frameSubject(1000, 1000, box);
		const rect = computeCropRect(1000, 1000, crop);
		expect(rect.sw).toBeCloseTo(400 * (1 + 2 * CUTOUT_PADDING));
		expect(rect.sx + rect.sw / 2).toBeCloseTo(450);
		expect(rect.sy + rect.sh / 2).toBeCloseTo(460);
		// The food sits wholly inside the frame, clear of its edges.
		expect(rect.sx).toBeLessThan(box.x);
		expect(rect.sy).toBeLessThan(box.y);
		expect(rect.sx + rect.sw).toBeGreaterThan(box.x + box.width);
		expect(rect.sy + rect.sh).toBeGreaterThan(box.y + box.height);
	});

	it('frames by the larger edge, so tall food fits too', () => {
		const crop = frameSubject(1000, 1000, { x: 450, y: 100, width: 100, height: 500 });
		expect(computeCropRect(1000, 1000, crop).sw).toBeCloseTo(500 * (1 + 2 * CUTOUT_PADDING));
	});

	it('stops at the zoom range for tiny food', () => {
		expect(frameSubject(1000, 1000, { x: 495, y: 495, width: 10, height: 10 }).zoom).toBe(3);
	});

	it('never zooms out past the whole photo for food that fills it', () => {
		expect(frameSubject(1000, 1000, { x: 0, y: 0, width: 1000, height: 1000 })).toEqual({
			zoom: 1,
			offsetX: 0,
			offsetY: 0
		});
	});

	it('keeps the frame inside the photo for food near an edge', () => {
		const crop = frameSubject(1000, 1000, { x: 0, y: 0, width: 100, height: 100 });
		const rect = computeCropRect(1000, 1000, crop);
		expect(rect.sx).toBe(0);
		expect(rect.sy).toBe(0);
	});
});

describe('toCutoutError', () => {
	it('reads network failures as offline', () => {
		expect(toCutoutError(new TypeError('Failed to fetch')).reason).toBe('offline');
		expect(toCutoutError(new Error('NetworkError when attempting to fetch')).reason).toBe(
			'offline'
		);
	});

	it('reads missing WebGL, WebGPU or WASM as unsupported', () => {
		expect(toCutoutError(new Error('no available backend found. ERR: wasm')).reason).toBe(
			'unsupported'
		);
		expect(toCutoutError(new Error('WebGL context lost')).reason).toBe('unsupported');
	});

	it('keeps an existing CutoutError and calls anything else a failure', () => {
		const err = new CutoutError('no-food');
		expect(toCutoutError(err)).toBe(err);
		const other = toCutoutError('boom');
		expect(other.reason).toBe('failed');
		expect(other.cause).toBe('boom');
	});

	it('gives a calm message that the full photo is safe', () => {
		expect(cutoutErrorMessage(new Error('???'))).toMatch(/full photo is still here/);
		expect(cutoutErrorMessage(new TypeError('Failed to fetch'))).toMatch(/connection/);
	});
});

describe('createLazySegmenter', () => {
	const blob = new Blob(['x']);

	it('loads the model once and reuses it', async () => {
		const remove = vi.fn(async (b: Blob) => b);
		const load = vi.fn(async () => remove);
		const segment = createLazySegmenter(load);
		const stages: CutoutProgress[] = [];
		await segment(blob, (p) => stages.push(p));
		await segment(blob);
		expect(load).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledTimes(2);
		expect(stages).toEqual([{ stage: 'loading' }, { stage: 'cutting' }]);
	});

	it('forgets a failed load so the next try starts over', async () => {
		const load = vi
			.fn()
			.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			.mockResolvedValueOnce(async (b: Blob) => b);
		const segment = createLazySegmenter(load);
		await expect(segment(blob)).rejects.toThrow('Failed to fetch');
		await expect(segment(blob)).resolves.toBe(blob);
		expect(load).toHaveBeenCalledTimes(2);
	});
});

describe('modelProgress', () => {
	it('reports total download progress from 0 to 1', () => {
		const seen: CutoutProgress[] = [];
		const callback = modelProgress((p) => seen.push(p));
		callback({ status: 'initiate' });
		callback({ status: 'progress', progress: 80 });
		callback({ status: 'progress_total', progress: 42 });
		callback({ status: 'progress_total', progress: 140 });
		expect(seen).toEqual([
			{ stage: 'loading', progress: 0.42 },
			{ stage: 'loading', progress: 1 }
		]);
	});
});

// --- cutOutFood, with a stand-in canvas -------------------------------------------
//
// Node has no canvas, so these fakes stand in: a "bitmap" is a blob holding its
// own size as JSON, and getImageData paints the food where the segmenter said
// it was, offset by wherever drawImage put the mask.

type Fake = { width: number; height: number; food?: AlphaBox | null };
const fakeBlob = (fake: Fake, type = 'image/png') => new Blob([JSON.stringify(fake)], { type });

class FakeCanvas {
	drawn: { fake: Fake; dx: number; dy: number } | null = null;
	constructor(
		readonly width: number,
		readonly height: number
	) {}
	getContext() {
		return {
			imageSmoothingQuality: 'low',
			clearRect: () => {},
			drawImage: (image: Fake, dx: number, dy: number) => (this.drawn = { fake: image, dx, dy }),
			getImageData: () => {
				const food = this.drawn?.fake.food;
				const boxes = food
					? [{ ...food, x: food.x + this.drawn!.dx, y: food.y + this.drawn!.dy }]
					: [];
				return { data: pixels(this.width, this.height, boxes) };
			}
		};
	}
	async convertToBlob({ type = 'image/png' } = {}) {
		return fakeBlob({ width: this.width, height: this.height, food: null }, type);
	}
}

describe('cutOutFood', () => {
	beforeEach(() => {
		vi.stubGlobal('OffscreenCanvas', FakeCanvas);
		vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({
			...(JSON.parse(await blob.text()) as Fake),
			close: () => {}
		}));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		setSegmenter(null);
	});

	/** A stand-in model that finds `food` (in its input's pixels). */
	const finds =
		(food: AlphaBox | null): Segmenter =>
		async (image) => {
			const { width, height } = JSON.parse(await image.text()) as Fake;
			return fakeBlob({ width, height, food });
		};

	it('pads the cutout to a square and frames the food in the well', async () => {
		const result = await cutOutFood(fakeBlob({ width: 800, height: 600 }, 'image/jpeg'), {
			segmenter: finds({ x: 250, y: 150, width: 300, height: 300 })
		});
		expect(result.blob.type).toBe('image/png');
		expect([result.width, result.height]).toEqual([800, 800]);
		// The 600px-tall photo sits 100px down in the 800px square.
		expect(result.box).toEqual({ x: 250, y: 250, width: 300, height: 300 });
		const rect = computeCropRect(800, 800, result.crop);
		expect(rect.sx + rect.sw / 2).toBeCloseTo(400);
		expect(rect.sy + rect.sh / 2).toBeCloseTo(400);
		expect(rect.sw).toBeCloseTo(300 * (1 + 2 * CUTOUT_PADDING));
	});

	it('hands the model a copy no larger than 1600px', async () => {
		const segmenter = vi.fn(finds({ x: 0, y: 0, width: 10, height: 10 }));
		await cutOutFood(fakeBlob({ width: 4000, height: 3000 }), { segmenter });
		const input = segmenter.mock.calls[0][0];
		expect(JSON.parse(await input.text())).toMatchObject({ width: 1600, height: 1200 });
	});

	it('passes progress through', async () => {
		const seen: CutoutProgress[] = [];
		await cutOutFood(fakeBlob({ width: 100, height: 100 }), {
			segmenter: async (image, onProgress) => {
				onProgress?.({ stage: 'loading', progress: 0.5 });
				return finds({ x: 10, y: 10, width: 50, height: 50 })(image);
			},
			onProgress: (p) => seen.push(p)
		});
		expect(seen).toEqual([{ stage: 'loading', progress: 0.5 }]);
	});

	it('uses the segmenter set for tests by default', async () => {
		const segmenter = vi.fn(finds({ x: 10, y: 10, width: 20, height: 20 }));
		setSegmenter(segmenter);
		await cutOutFood(fakeBlob({ width: 100, height: 100 }));
		expect(segmenter).toHaveBeenCalledOnce();
	});

	it('says so when no food is found', async () => {
		const failure = cutOutFood(fakeBlob({ width: 100, height: 100 }), { segmenter: finds(null) });
		await expect(failure).rejects.toBeInstanceOf(CutoutError);
		await expect(failure).rejects.toMatchObject({ reason: 'no-food' });
	});

	it('turns an offline model download into a calm offline error', async () => {
		const failure = cutOutFood(fakeBlob({ width: 100, height: 100 }), {
			segmenter: () => Promise.reject(new TypeError('Failed to fetch'))
		});
		await expect(failure).rejects.toMatchObject({ reason: 'offline' });
	});

	it('turns a missing WebAssembly backend into an unsupported error', async () => {
		const failure = cutOutFood(fakeBlob({ width: 100, height: 100 }), {
			segmenter: () => Promise.reject(new Error('no available backend found. ERR: [wasm]'))
		});
		await expect(failure).rejects.toMatchObject({ reason: 'unsupported' });
	});

	it('fails gracefully on a photo the browser cannot read', async () => {
		vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad image')));
		vi.stubGlobal('Image', undefined);
		const failure = cutOutFood(new Blob(['nope']), { segmenter: finds(null) });
		await expect(failure).rejects.toMatchObject({ reason: 'failed' });
	});
});
