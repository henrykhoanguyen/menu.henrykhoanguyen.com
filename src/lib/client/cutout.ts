// Cuts the food out of a cover photo, on the device, so it can sit straight on
// the plate's glaze. The segmentation model (IS-Net via transformers.js) only
// loads when someone taps "Cut out food": the library is a lazy chunk, and its
// weights and WebAssembly runtime come from the Hugging Face and jsDelivr CDNs
// into the browser's Cache Storage, so later dishes cut out without a download.
// Nothing is bundled into static/ or the Worker.
//
// The cutout comes back as a transparent PNG padded to a square, plus a
// PhotoCrop that centres the food in the plate's well with room to spare.
//
// Tests swap the model for a stand-in with setSegmenter, or, in the browser,
// by defining window.__MENU_CUTOUT_SEGMENTER__ before the page loads.

import {
	clampPan,
	clampZoom,
	decodeImage,
	fitWithin,
	makeCanvas,
	type PhotoCrop,
	type Source
} from './image';

/** The model runs at 1024px; anything much larger only costs memory. */
export const CUTOUT_EDGE = 1600;
/** Alpha below this (of 255) is the model's haze, not food. */
export const ALPHA_THRESHOLD = 32;
/** A row or column needs this share of solid pixels to count as food, not a speck. */
export const NOISE_SHARE = 0.004;
/**
 * Room around the food, per side, as a share of its larger edge. A cutout is
 * served across the whole plate, so this sets the food at about 77% of the
 * plate's width: it fills the well and can overhang the rim without reaching
 * the plate's edge.
 */
export const CUTOUT_PADDING = 0.15;

export const CUTOUT_MODEL = 'imgly/isnet-general-onnx';

export type CutoutProgress = {
	stage: 'loading' | 'cutting';
	/** 0..1 while the model downloads, when the size is known. */
	progress?: number;
};

/** Turns a photo into the same photo with its background made transparent. */
export type Segmenter = (
	image: Blob,
	onProgress?: (progress: CutoutProgress) => void
) => Promise<Blob>;

export type AlphaBox = { x: number; y: number; width: number; height: number };

export type CutoutResult = {
	/** A transparent PNG, square, with the food somewhere inside. */
	blob: Blob;
	width: number;
	height: number;
	box: AlphaBox;
	crop: PhotoCrop;
};

// --- Finding the food -----------------------------------------------------------

/**
 * The tight box around the solid pixels in RGBA `data`, or null if there are
 * none. Faint alpha is ignored, and so are rows and columns with only a few
 * stray pixels, so specks the model leaves behind don't stretch the box.
 */
export function alphaBoundingBox(
	data: ArrayLike<number>,
	width: number,
	height: number,
	threshold = ALPHA_THRESHOLD
): AlphaBox | null {
	const rows = new Uint32Array(height);
	const cols = new Uint32Array(width);
	for (let y = 0; y < height; y++) {
		const start = y * width * 4 + 3;
		for (let x = 0; x < width; x++) {
			if (data[start + x * 4] >= threshold) {
				rows[y]++;
				cols[x]++;
			}
		}
	}
	const minRow = Math.max(1, Math.ceil(width * NOISE_SHARE));
	const minCol = Math.max(1, Math.ceil(height * NOISE_SHARE));
	const y0 = rows.findIndex((n) => n >= minRow);
	const x0 = cols.findIndex((n) => n >= minCol);
	if (y0 < 0 || x0 < 0) return null;
	const y1 = rows.findLastIndex((n) => n >= minRow);
	const x1 = cols.findLastIndex((n) => n >= minCol);
	return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * The crop that centres `box` in the plate's well, its larger edge filling
 * the well less `padding` a side, so the rim never clips the food.
 */
export function frameSubject(
	width: number,
	height: number,
	box: AlphaBox,
	padding = CUTOUT_PADDING
): PhotoCrop {
	const side = Math.max(box.width, box.height, 1) * (1 + 2 * padding);
	return clampPan(width, height, {
		zoom: clampZoom(Math.min(width, height) / side),
		offsetX: (box.x + box.width / 2 - width / 2) / width,
		offsetY: (box.y + box.height / 2 - height / 2) / height
	});
}

// --- Errors ---------------------------------------------------------------------

export type CutoutFailure = 'offline' | 'unsupported' | 'no-food' | 'failed';

const MESSAGES: Record<CutoutFailure, string> = {
	offline: 'Couldn’t download the food finder. Check your connection and try again.',
	unsupported: 'This browser can’t cut out food. Your full photo is still here.',
	'no-food': 'Couldn’t find the food in this photo. Try one where the dish fills more of it.',
	failed: 'Couldn’t cut out the food this time. Your full photo is still here.'
};

export class CutoutError extends Error {
	constructor(
		readonly reason: CutoutFailure,
		options?: { cause?: unknown }
	) {
		super(MESSAGES[reason], options);
		this.name = 'CutoutError';
	}
}

/** Sorts any failure into one of the calm messages above. */
export function toCutoutError(err: unknown): CutoutError {
	if (err instanceof CutoutError) return err;
	const text = String((err as Error)?.message ?? err).toLowerCase();
	const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
	if (offline || /failed to fetch|networkerror|network error|load failed|err_internet/.test(text)) {
		return new CutoutError('offline', { cause: err });
	}
	if (/webgl|webgpu|wasm|webassembly|backend|out of memory|not supported/.test(text)) {
		return new CutoutError('unsupported', { cause: err });
	}
	return new CutoutError('failed', { cause: err });
}

// --- The model --------------------------------------------------------------------

type Remover = (image: Blob) => Promise<Blob>;
type Loader = (onProgress?: (progress: CutoutProgress) => void) => Promise<Remover>;

/**
 * A Segmenter that loads its model on first use and keeps it. A load that
 * fails is forgotten, so the next tap tries again.
 */
export function createLazySegmenter(load: Loader): Segmenter {
	let loading: Promise<Remover> | null = null;
	return async (image, onProgress) => {
		onProgress?.({ stage: 'loading' });
		loading ??= load(onProgress).catch((err) => {
			loading = null;
			throw err;
		});
		const remove = await loading;
		onProgress?.({ stage: 'cutting' });
		return remove(image);
	};
}

/** Folds transformers.js download events into one 0..1 progress. */
export function modelProgress(
	onProgress?: (progress: CutoutProgress) => void
): (info: { status: string; progress?: number }) => void {
	return (info) => {
		if (info.status === 'progress_total' && typeof info.progress === 'number') {
			onProgress?.({ stage: 'loading', progress: Math.min(1, Math.max(0, info.progress / 100)) });
		}
	};
}

const loadModel: Loader = async (onProgress) => {
	if (import.meta.env.SSR) throw new Error('Cutouts run in the browser.');
	const { env, pipeline, RawImage } = await import('@huggingface/transformers');
	// Weights from the Hugging Face CDN, cached in Cache Storage after the first time.
	env.allowLocalModels = false;
	env.useBrowserCache = true;
	const open = (device: 'webgpu' | 'wasm') =>
		pipeline('background-removal', CUTOUT_MODEL, {
			device,
			dtype: 'fp16',
			progress_callback: modelProgress(onProgress)
		});
	const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
	const remover = gpu ? await open('webgpu').catch(() => open('wasm')) : await open('wasm');
	return async (image) => {
		const result = await remover(await RawImage.fromBlob(image));
		return (await result.toBlob('image/png')) as Blob;
	};
};

const defaultSegmenter = createLazySegmenter(loadModel);
let override: Segmenter | null = null;

/** Replaces the model, for tests; pass null to restore it. */
export function setSegmenter(segmenter: Segmenter | null): void {
	override = segmenter;
}

declare global {
	interface Window {
		/** End-to-end tests plant a stand-in model here. */
		__MENU_CUTOUT_SEGMENTER__?: Segmenter;
	}
}

function currentSegmenter(): Segmenter {
	if (override) return override;
	if (typeof window !== 'undefined' && typeof window.__MENU_CUTOUT_SEGMENTER__ === 'function') {
		return window.__MENU_CUTOUT_SEGMENTER__;
	}
	return defaultSegmenter;
}

// --- Cutting out --------------------------------------------------------------------

/**
 * Removes the background from `file` and frames what's left. Every failure
 * rejects with a CutoutError; `file` itself is never touched.
 */
export async function cutOutFood(
	file: Blob,
	{
		segmenter = currentSegmenter(),
		onProgress
	}: { segmenter?: Segmenter; onProgress?: (progress: CutoutProgress) => void } = {}
): Promise<CutoutResult> {
	let source: Source | null = null;
	let mask: Source | null = null;
	try {
		// The model sees an upright, sensibly sized copy.
		source = await decodeImage(file);
		const fit = fitWithin(source.width, source.height, CUTOUT_EDGE);
		const input = makeCanvas(fit.width, fit.height);
		input.context.imageSmoothingQuality = 'high';
		input.context.drawImage(source.image, 0, 0, fit.width, fit.height);
		source.close();
		source = null;
		const upright = await input.encode('image/png', 1);
		if (!upright) throw new Error('This browser could not read the photo.');

		mask = await decodeImage(await segmenter(upright, onProgress));

		// Pad to a square with clear margins, so any food fits the well at zoom 1.
		const side = Math.max(mask.width, mask.height);
		const canvas = makeCanvas(side, side);
		canvas.context.clearRect(0, 0, side, side);
		canvas.context.drawImage(
			mask.image,
			Math.round((side - mask.width) / 2),
			Math.round((side - mask.height) / 2)
		);
		mask.close();
		mask = null;
		const box = alphaBoundingBox(canvas.context.getImageData(0, 0, side, side).data, side, side);
		if (!box) throw new CutoutError('no-food');
		const blob = await canvas.encode('image/png', 1);
		if (!blob) throw new Error('This browser could not save the cutout.');
		return { blob, width: side, height: side, box, crop: frameSubject(side, side, box) };
	} catch (err) {
		throw toCutoutError(err);
	} finally {
		source?.close();
		mask?.close();
	}
}

/** A friendly line for the cropper when a cutout fails. */
export const cutoutErrorMessage = (err: unknown) => toCutoutError(err).message;
