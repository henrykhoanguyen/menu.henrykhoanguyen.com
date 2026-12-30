// The food cutout's model, pinned and checked, and the pure steps around it:
// shared by the cutout Web Worker (which runs it) and the unit tests (which
// can't). Nothing here imports the ONNX runtime.

/** U-2-Netp, a 4.6 MB salient-object model, at an immutable Hugging Face commit. */
export const MODEL_URL =
	'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx';
export const MODEL_SHA256 = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8';
export const MODEL_BYTES = 4_574_861;
/** The model sees, and answers, a square this many pixels a side. */
export const MODEL_EDGE = 320;
/** Cache Storage for the verified model; the service worker keeps `menu-cutout-*`. */
export const MODEL_CACHE = 'menu-cutout-v1';

/** Must match the installed onnxruntime-web exactly: its JS loads this WebAssembly. */
export const ORT_VERSION = '1.21.0';
export const ORT_WASM_PATHS = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/**
 * Margin around the photo in the model's square, per side, as a share of the
 * square. U-2-Netp takes the frame's edges for background, so a close-up whose
 * dish runs off the photo gets a border of plain backdrop to sit inside.
 */
export const LETTERBOX_PAD = 0.14;
/** The ImageNet mean as a colour: the margin normalises to about zero, a blank to the model. */
export const LETTERBOX_FILL = `rgb(${MEAN.map((m) => Math.round(m * 255)).join(', ')})`;

export type LetterboxRect = { x: number; y: number; width: number; height: number };

/**
 * Where a `width` x `height` photo goes in the model's `edge` square: centred,
 * aspect kept, its long side filling the square less `padShare` a side.
 */
export function letterboxRect(
	width: number,
	height: number,
	edge = MODEL_EDGE,
	padShare = LETTERBOX_PAD
): LetterboxRect {
	const inner = edge * (1 - 2 * padShare);
	const scale = inner / Math.max(width, height, 1);
	const w = Math.max(1, Math.round(width * scale));
	const h = Math.max(1, Math.round(height * scale));
	return { x: Math.round((edge - w) / 2), y: Math.round((edge - h) / 2), width: w, height: h };
}

/** Worker → page messages. */
export type WorkerReply =
	| { type: 'progress'; progress: number }
	| { type: 'cutting' }
	| { type: 'mask'; mask: ArrayBuffer }
	| { type: 'error'; message: string };

/** Page → worker: RGBA pixels of the photo, already letterboxed to a MODEL_EDGE square. */
export type WorkerRequest = { rgba: ArrayBuffer };

export async function sha256Hex(bytes: BufferSource): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Throws unless `bytes` are exactly the pinned model. */
export async function verifyModel(bytes: Uint8Array, expected = MODEL_SHA256): Promise<void> {
	const actual = await sha256Hex(bytes as Uint8Array<ArrayBuffer>);
	if (actual !== expected) {
		throw new Error(`The food finder download was corrupted (sha-256 ${actual}).`);
	}
}

/**
 * Reads `response` to the end, reporting 0..1 as it goes. The size comes from
 * Content-Length, or `expected` when a CDN leaves it out.
 */
export async function readWithProgress(
	response: Response,
	onProgress?: (progress: number) => void,
	expected = MODEL_BYTES
): Promise<Uint8Array> {
	const total = Number(response.headers.get('content-length')) || expected;
	if (!response.body) {
		const bytes = new Uint8Array(await response.arrayBuffer());
		onProgress?.(1);
		return bytes;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let received = 0;
	onProgress?.(0);
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		received += value.byteLength;
		onProgress?.(Math.min(1, received / total));
	}
	const bytes = new Uint8Array(received);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	onProgress?.(1);
	return bytes;
}

/** RGBA pixels → the model's 1x3xHxW float input, ImageNet-normalised. */
export function toTensorData(rgba: ArrayLike<number>, edge = MODEL_EDGE): Float32Array {
	const plane = edge * edge;
	const data = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		for (let c = 0; c < 3; c++) {
			data[c * plane + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
		}
	}
	return data;
}

/** Stretches the model's raw saliency to a 0..255 alpha mask. */
export function normalizeMask(raw: ArrayLike<number>): Uint8ClampedArray {
	let min = Infinity;
	let max = -Infinity;
	for (let i = 0; i < raw.length; i++) {
		if (raw[i] < min) min = raw[i];
		if (raw[i] > max) max = raw[i];
	}
	const mask = new Uint8ClampedArray(raw.length);
	const range = max - min;
	if (!(range > 0)) return mask;
	for (let i = 0; i < raw.length; i++) mask[i] = ((raw[i] - min) / range) * 255;
	return mask;
}
