import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ALPHA_THRESHOLD,
	CUTOUT_PADDING,
	CutoutError,
	alphaBoundingBox,
	cutOutFood,
	cutoutErrorMessage,
	frameSubject,
	maskInWorker,
	segmentWithModel,
	setSegmenter,
	toCutoutError,
	type AlphaBox,
	type CutoutProgress,
	type MaskWorker,
	type Segmenter
} from './cutout';
import {
	MODEL_EDGE,
	MODEL_SHA256,
	MODEL_URL,
	ORT_VERSION,
	ORT_WASM_PATHS,
	normalizeMask,
	readWithProgress,
	sha256Hex,
	toTensorData,
	verifyModel,
	type WorkerReply,
	type WorkerRequest
} from './cutout-model';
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

describe('the pinned model', () => {
	it('matches the installed ONNX runtime, whose WebAssembly comes from jsDelivr', () => {
		const pkg = new URL('../../../node_modules/onnxruntime-web/package.json', import.meta.url);
		const installed = JSON.parse(readFileSync(pkg, 'utf8')).version;
		expect(ORT_VERSION).toBe(installed);
		expect(ORT_WASM_PATHS).toBe(`https://cdn.jsdelivr.net/npm/onnxruntime-web@${installed}/dist/`);
	});

	it('is fetched from an immutable commit', () => {
		expect(MODEL_URL).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//);
		expect(MODEL_SHA256).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe('sha256Hex and verifyModel', () => {
	const abc = new TextEncoder().encode('abc');
	const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

	it('hashes bytes as lowercase hex', async () => {
		expect(await sha256Hex(abc)).toBe(ABC_SHA256);
	});

	it('accepts bytes with the expected digest', async () => {
		await expect(verifyModel(abc, ABC_SHA256)).resolves.toBeUndefined();
	});

	it('rejects any other bytes, as a plain failure', async () => {
		await expect(verifyModel(new TextEncoder().encode('abd'), ABC_SHA256)).rejects.toThrow(
			/corrupted/
		);
		const err = await verifyModel(abc).catch((e) => e);
		expect(err).toBeInstanceOf(Error);
		expect(toCutoutError(err).reason).toBe('failed');
	});
});

describe('readWithProgress', () => {
	const chunked = (chunks: number[], headers: HeadersInit = {}) =>
		new Response(
			new ReadableStream<Uint8Array>({
				start(controller) {
					chunks.forEach((n, i) => controller.enqueue(new Uint8Array(n).fill(i + 1)));
					controller.close();
				}
			}),
			{ headers }
		);

	it('streams the body, reporting 0..1 against Content-Length', async () => {
		const seen: number[] = [];
		const bytes = await readWithProgress(chunked([25, 25, 50], { 'content-length': '100' }), (p) =>
			seen.push(p)
		);
		expect(bytes.length).toBe(100);
		expect([bytes[0], bytes[30], bytes[99]]).toEqual([1, 2, 3]);
		expect(seen).toEqual([0, 0.25, 0.5, 1, 1]);
	});

	it('falls back to the expected size when the length is missing', async () => {
		const seen: number[] = [];
		await readWithProgress(chunked([10, 30]), (p) => seen.push(p), 40);
		expect(seen).toEqual([0, 0.25, 1, 1]);
	});

	it('never reports past 1', async () => {
		const seen: number[] = [];
		await readWithProgress(chunked([60, 60], { 'content-length': '100' }), (p) => seen.push(p));
		expect(Math.max(...seen)).toBe(1);
	});
});

describe('toTensorData', () => {
	it('splits RGBA into ImageNet-normalised channel planes', () => {
		// A 2x2 photo: white, black, red, clear.
		const rgba = [255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0];
		const data = toTensorData(rgba, 2);
		expect(data).toBeInstanceOf(Float32Array);
		expect(data.length).toBe(12);
		const [r, g, b] = [data.subarray(0, 4), data.subarray(4, 8), data.subarray(8, 12)];
		expect(r[0]).toBeCloseTo((1 - 0.485) / 0.229);
		expect(g[0]).toBeCloseTo((1 - 0.456) / 0.224);
		expect(b[0]).toBeCloseTo((1 - 0.406) / 0.225);
		expect(r[1]).toBeCloseTo(-0.485 / 0.229);
		expect([r[2], g[2]].map((v) => v > 0)).toEqual([true, false]);
	});

	it('makes a 1x3x320x320 tensor by default', () => {
		expect(toTensorData(new Uint8ClampedArray(MODEL_EDGE * MODEL_EDGE * 4)).length).toBe(
			3 * MODEL_EDGE * MODEL_EDGE
		);
	});
});

describe('normalizeMask', () => {
	it('stretches the saliency to 0..255', () => {
		expect(Array.from(normalizeMask([0.2, 0.4, 0.6]))).toEqual([0, 128, 255]);
		expect(Array.from(normalizeMask([-3, 1]))).toEqual([0, 255]);
	});

	it('gives a clear mask when the model sees nothing to separate', () => {
		expect(Array.from(normalizeMask([0.5, 0.5, 0.5]))).toEqual([0, 0, 0]);
		expect(normalizeMask(new Float32Array(4))).toBeInstanceOf(Uint8ClampedArray);
	});
});

/** A stand-in cutout worker that answers each request with `replies`. */
class FakeWorker implements MaskWorker {
	onmessage: MaskWorker['onmessage'] = null;
	onerror: MaskWorker['onerror'] = null;
	terminate = vi.fn();
	sent: { message: WorkerRequest; transfer: Transferable[] }[] = [];
	constructor(readonly replies: (WorkerReply | { crash: string })[]) {}
	postMessage(message: WorkerRequest, transfer: Transferable[]) {
		this.sent.push({ message, transfer });
		queueMicrotask(() => {
			for (const reply of this.replies) {
				if ('crash' in reply) {
					this.onerror?.({ message: reply.crash, preventDefault: () => {} } as ErrorEvent);
				} else {
					this.onmessage?.({ data: reply } as MessageEvent<WorkerReply>);
				}
			}
		});
	}
}

describe('maskInWorker', () => {
	it('reports progress and the cut, returns the mask and terminates the worker', async () => {
		const worker = new FakeWorker([
			{ type: 'progress', progress: 0 },
			{ type: 'progress', progress: 0.5 },
			{ type: 'cutting' },
			{ type: 'mask', mask: new Uint8ClampedArray([0, 128, 255]).buffer }
		]);
		const seen: CutoutProgress[] = [];
		const rgba = new ArrayBuffer(16);
		const result = await maskInWorker(
			rgba,
			(p) => seen.push(p),
			() => worker
		);
		expect(Array.from(result)).toEqual([0, 128, 255]);
		expect(seen).toEqual([
			{ stage: 'loading', progress: 0 },
			{ stage: 'loading', progress: 0.5 },
			{ stage: 'cutting' }
		]);
		expect(worker.sent).toEqual([{ message: { rgba }, transfer: [rgba] }]);
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	it('rejects with the worker’s error, and still terminates it', async () => {
		const worker = new FakeWorker([{ type: 'error', message: 'Failed to fetch' }]);
		const err = await maskInWorker(new ArrayBuffer(4), undefined, () => worker).catch((e) => e);
		expect(err.message).toBe('Failed to fetch');
		expect(toCutoutError(err).reason).toBe('offline');
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	it('rejects when the worker itself crashes, and still terminates it', async () => {
		const worker = new FakeWorker([{ crash: 'WebAssembly.instantiate(): Out of memory' }]);
		const err = await maskInWorker(new ArrayBuffer(4), undefined, () => worker).catch((e) => e);
		expect(toCutoutError(err).reason).toBe('unsupported');
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	it('calls a browser without workers unsupported', async () => {
		vi.stubGlobal('Worker', undefined);
		try {
			const err = await maskInWorker(new ArrayBuffer(4)).catch((e) => e);
			expect(toCutoutError(err).reason).toBe('unsupported');
		} finally {
			vi.unstubAllGlobals();
		}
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
	draws: { image: unknown; args: number[]; op: string }[] = [];
	constructor(
		readonly width: number,
		readonly height: number
	) {}
	getContext() {
		const context = {
			canvas: this,
			imageSmoothingQuality: 'low',
			globalCompositeOperation: 'source-over',
			clearRect: () => {},
			createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
			putImageData: () => {},
			drawImage: (image: Fake, ...args: number[]) => {
				this.draws.push({ image, args, op: context.globalCompositeOperation });
				this.drawn = { fake: image, dx: args[0], dy: args[1] };
			},
			getImageData: () => {
				const food = this.drawn?.fake.food;
				const boxes = food
					? [{ ...food, x: food.x + this.drawn!.dx, y: food.y + this.drawn!.dy }]
					: [];
				return { data: pixels(this.width, this.height, boxes) };
			}
		};
		return context;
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

	it('cuts with the model in a worker, masking the full-size photo', async () => {
		const canvases: FakeCanvas[] = [];
		vi.stubGlobal(
			'OffscreenCanvas',
			class extends FakeCanvas {
				constructor(width: number, height: number) {
					super(width, height);
					canvases.push(this);
				}
			}
		);
		const worker = new FakeWorker([
			{ type: 'cutting' },
			{ type: 'mask', mask: new Uint8ClampedArray(MODEL_EDGE * MODEL_EDGE).fill(255).buffer }
		]);
		const seen: CutoutProgress[] = [];
		const blob = await segmentWithModel(
			fakeBlob({ width: 800, height: 600 }),
			(p) => seen.push(p),
			() => worker
		);
		expect(blob.type).toBe('image/png');
		expect(seen).toEqual([{ stage: 'loading' }, { stage: 'cutting' }]);
		// The model saw a 320px square of RGBA, handed over rather than copied.
		const { message, transfer } = worker.sent[0];
		expect(message.rgba.byteLength).toBe(MODEL_EDGE * MODEL_EDGE * 4);
		expect(transfer).toEqual([message.rgba]);
		expect(worker.terminate).toHaveBeenCalledOnce();
		// The photo, then its mask stretched over it, at full size.
		const out = canvases.find((c) => c.width === 800)!;
		expect(out.draws.map((d) => [d.op, ...d.args])).toEqual([
			['source-over', 0, 0, 800, 600],
			['destination-in', 0, 0, 800, 600]
		]);
		expect(out.draws[1].image).toBeInstanceOf(FakeCanvas);
	});

	it('terminates the worker and fails calmly when the model does', async () => {
		const worker = new FakeWorker([{ type: 'error', message: 'Failed to fetch' }]);
		const failure = cutOutFood(fakeBlob({ width: 100, height: 100 }), {
			segmenter: (image, onProgress) => segmentWithModel(image, onProgress, () => worker)
		});
		await expect(failure).rejects.toMatchObject({ reason: 'offline' });
		expect(worker.terminate).toHaveBeenCalledOnce();
	});
});
