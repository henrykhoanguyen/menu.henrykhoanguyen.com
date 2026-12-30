// Cuts the food out of a cover photo, on the device, so it can sit straight on
// the plate's glaze. The segmentation model (U-2-Netp on ONNX Runtime Web) only
// runs when someone taps "Cut out food", in a Web Worker made for that one
// cutout and terminated after it, so its memory never stays with the tab. The
// 4.6 MB model comes from Hugging Face, checked against a pinned SHA-256 and
// kept in Cache Storage, and the WebAssembly runtime from jsDelivr; nothing is
// bundled into static/ or the Cloudflare Worker. See cutout.worker.ts.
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
import {
	LETTERBOX_FILL,
	MODEL_EDGE,
	letterboxRect,
	type WorkerReply,
	type WorkerRequest
} from './cutout-model';

/**
 * The photo the cutout keeps, at most this many pixels on its long edge. The
 * model itself reads a 320px copy; its mask is scaled back up to this size.
 */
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

export const CUTOUT_MODEL = 'BritishWerewolf/U-2-Netp';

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

/** Less of the photo than this left solid, and the model kept only a scrap of the dish. */
export const MIN_FOOD_SHARE = 0.01;
/** A mask is hollow when its middle third is almost clear (below this share solid)... */
export const HOLLOW_CENTRE_SHARE = 0.05;
/** ...and what's left is thin scraps (below this share of their box solid)... */
export const HOLLOW_FILL_SHARE = 0.3;
/** ...strung across at least this share of the photo's width and height. */
export const HOLLOW_SPAN = 0.6;

/**
 * Whether the mask in RGBA `data` is what the model leaves of an extreme
 * close-up rather than food: almost nothing solid, or the photo's middle
 * erased with only scraps around its edges. `box` is the mask's alphaBoundingBox
 * and `frame` the photo within `data`. Small or off-centre food passes: it is
 * either a solid share of the photo or compact within its box.
 */
export function looksMangled(
	data: ArrayLike<number>,
	width: number,
	height: number,
	box: AlphaBox,
	frame: AlphaBox = { x: 0, y: 0, width, height },
	threshold = ALPHA_THRESHOLD
): boolean {
	const cx0 = frame.x + Math.floor(frame.width / 3);
	const cx1 = frame.x + Math.ceil((frame.width * 2) / 3);
	const cy0 = frame.y + Math.floor(frame.height / 3);
	const cy1 = frame.y + Math.ceil((frame.height * 2) / 3);
	let solid = 0;
	let centre = 0;
	for (let y = frame.y; y < frame.y + frame.height; y++) {
		const start = y * width * 4 + 3;
		for (let x = frame.x; x < frame.x + frame.width; x++) {
			if (data[start + x * 4] < threshold) continue;
			solid++;
			if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) centre++;
		}
	}
	if (solid < frame.width * frame.height * MIN_FOOD_SHARE) return true;
	return (
		centre < (cx1 - cx0) * (cy1 - cy0) * HOLLOW_CENTRE_SHARE &&
		solid < box.width * box.height * HOLLOW_FILL_SHARE &&
		box.width >= frame.width * HOLLOW_SPAN &&
		box.height >= frame.height * HOLLOW_SPAN
	);
}

// --- Errors ---------------------------------------------------------------------

export type CutoutFailure = 'offline' | 'unsupported' | 'no-food' | 'too-close' | 'failed';

const MESSAGES: Record<CutoutFailure, string> = {
	offline: 'Couldn’t download the food finder. Check your connection and try again.',
	unsupported: 'This browser can’t cut out food. Your full photo is still here.',
	'no-food': 'Couldn’t find the food in this photo. Try one where the dish fills more of it.',
	'too-close': 'This photo is too close up to cut out cleanly. Your full photo is still here.',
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

/** The part of a Worker the cutout talks to, so tests can stand one in. */
export type MaskWorker = {
	onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	postMessage(message: WorkerRequest, transfer: Transferable[]): void;
	terminate(): void;
};

function spawnWorker(): MaskWorker {
	if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
		throw new Error('Web Workers or WebAssembly are not supported.');
	}
	// Keeps the worker, and the runtime inside it, out of the server build.
	if (import.meta.env.SSR) throw new Error('Cutouts run in the browser.');
	return new Worker(new URL('./cutout.worker.ts', import.meta.url), {
		type: 'module',
		name: 'menu-cutout'
	}) as MaskWorker;
}

/**
 * Asks a fresh worker for the food's MODEL_EDGE-square alpha mask of `rgba`,
 * then terminates it whatever happens, so its memory goes straight back.
 */
export async function maskInWorker(
	rgba: ArrayBuffer,
	onProgress?: (progress: CutoutProgress) => void,
	spawn: () => MaskWorker = spawnWorker
): Promise<Uint8ClampedArray> {
	const worker = spawn();
	try {
		return await new Promise<Uint8ClampedArray>((resolve, reject) => {
			worker.onmessage = ({ data }) => {
				if (data.type === 'progress') onProgress?.({ stage: 'loading', progress: data.progress });
				else if (data.type === 'cutting') onProgress?.({ stage: 'cutting' });
				else if (data.type === 'mask') resolve(new Uint8ClampedArray(data.mask));
				else reject(new Error(data.message));
			};
			worker.onerror = (event) => {
				event.preventDefault?.();
				reject(new Error(event.message || 'The food finder stopped unexpectedly.'));
			};
			worker.postMessage({ rgba }, [rgba]);
		});
	} finally {
		worker.terminate();
	}
}

/**
 * The real Segmenter: the model reads a MODEL_EDGE-square copy of the photo,
 * letterboxed in a neutral margin so it's neither stretched nor jammed against
 * the frame, and the mask's letterboxed part, smoothly scaled back up, becomes
 * the alpha of the full photo, so the food keeps every pixel of detail.
 */
export async function segmentWithModel(
	image: Blob,
	onProgress?: (progress: CutoutProgress) => void,
	spawn?: () => MaskWorker
): Promise<Blob> {
	onProgress?.({ stage: 'loading' });
	const photo = await decodeImage(image);
	try {
		const rect = letterboxRect(photo.width, photo.height);
		const small = makeCanvas(MODEL_EDGE, MODEL_EDGE);
		small.context.fillStyle = LETTERBOX_FILL;
		small.context.fillRect(0, 0, MODEL_EDGE, MODEL_EDGE);
		small.context.imageSmoothingQuality = 'high';
		small.context.drawImage(photo.image, rect.x, rect.y, rect.width, rect.height);
		const rgba = small.context.getImageData(0, 0, MODEL_EDGE, MODEL_EDGE).data.buffer;
		const alpha = await maskInWorker(rgba as ArrayBuffer, onProgress, spawn);

		const mask = makeCanvas(MODEL_EDGE, MODEL_EDGE);
		const pixels = mask.context.createImageData(MODEL_EDGE, MODEL_EDGE);
		for (let i = 0; i < alpha.length; i++) pixels.data[i * 4 + 3] = alpha[i];
		mask.context.putImageData(pixels, 0, 0);

		const out = makeCanvas(photo.width, photo.height);
		out.context.drawImage(photo.image, 0, 0, photo.width, photo.height);
		out.context.globalCompositeOperation = 'destination-in';
		out.context.imageSmoothingEnabled = true;
		out.context.imageSmoothingQuality = 'high';
		out.context.drawImage(
			mask.context.canvas,
			rect.x,
			rect.y,
			rect.width,
			rect.height,
			0,
			0,
			photo.width,
			photo.height
		);
		const blob = await out.encode('image/png', 1);
		if (!blob) throw new Error('This browser could not save the cutout.');
		return blob;
	} finally {
		photo.close();
	}
}

const defaultSegmenter: Segmenter = (image, onProgress) => segmentWithModel(image, onProgress);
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
		const frame = {
			x: Math.round((side - mask.width) / 2),
			y: Math.round((side - mask.height) / 2),
			width: mask.width,
			height: mask.height
		};
		const canvas = makeCanvas(side, side);
		canvas.context.clearRect(0, 0, side, side);
		canvas.context.drawImage(mask.image, frame.x, frame.y);
		mask.close();
		mask = null;
		const data = canvas.context.getImageData(0, 0, side, side).data;
		const box = alphaBoundingBox(data, side, side);
		if (!box) throw new CutoutError('no-food');
		if (looksMangled(data, side, side, box, frame)) throw new CutoutError('too-close');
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
