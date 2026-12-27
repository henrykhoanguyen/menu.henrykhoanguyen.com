// Shrinks a picked photo before upload: longest edge 1600px, WebP at 0.82
// (JPEG where the browser can't export WebP from a canvas). Phone photos drop
// from several MB to a few hundred KB, well under the server's 5 MB cap.
// Cover photos can also be cropped to a square first, framed for the plate.
// A food cutout keeps its transparency: WebP with alpha, or PNG, never JPEG.

export const MAX_EDGE = 1600;
export const WEBP_QUALITY = 0.82;
/** The server's upload cap; a transparent export shrinks until it fits. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export type CompressedImage = {
	blob: Blob;
	mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
	width: number;
	height: number;
	byteSize: number;
};

/** Scales (width, height) down so the long edge is at most `maxEdge`; never scales up. */
export function fitWithin(
	width: number,
	height: number,
	maxEdge = MAX_EDGE
): { width: number; height: number } {
	if (!(width > 0) || !(height > 0)) throw new RangeError('Image dimensions must be positive.');
	const scale = Math.min(1, maxEdge / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

export type Source = { image: CanvasImageSource; width: number; height: number; close(): void };

/** Decodes `file` upright (EXIF orientation applied); close() it when done. */
export async function decodeImage(file: Blob): Promise<Source> {
	if (typeof createImageBitmap === 'function') {
		try {
			const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
			return {
				image: bitmap,
				width: bitmap.width,
				height: bitmap.height,
				close: () => bitmap.close()
			};
		} catch {
			// Some browsers can't decode every format as a bitmap; try an <img>.
		}
	}
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.decoding = 'async';
		img.src = url;
		await img.decode();
		return {
			image: img,
			width: img.naturalWidth,
			height: img.naturalHeight,
			close: () => URL.revokeObjectURL(url)
		};
	} catch (err) {
		URL.revokeObjectURL(url);
		throw new Error('That file is not an image this browser can read.', { cause: err });
	}
}

export type Canvas = {
	context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
	encode(type: string, quality: number): Promise<Blob | null>;
};

export function makeCanvas(width: number, height: number): Canvas {
	if (typeof OffscreenCanvas !== 'undefined') {
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext('2d');
		if (context) {
			return {
				context,
				encode: (type, quality) => canvas.convertToBlob({ type, quality }).catch(() => null)
			};
		}
	}
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('This browser cannot resize photos.');
	return {
		context,
		encode: (type, quality) => new Promise((done) => canvas.toBlob(done, type, quality))
	};
}

export type EncodeOptions = { quality?: number; preserveAlpha?: boolean; maxEdge?: number };

/**
 * Encodes the canvas as WebP. Where the browser can't, an opaque photo falls
 * back to JPEG and a transparent one (`preserveAlpha`) to lossless PNG.
 */
export async function encodeCanvas(
	canvas: Canvas,
	quality: number,
	preserveAlpha = false
): Promise<{ blob: Blob; mimeType: CompressedImage['mimeType'] }> {
	// Browsers that can't export WebP quietly return PNG instead; check the type.
	const webp = await canvas.encode('image/webp', quality);
	if (webp && webp.type === 'image/webp') return { blob: webp, mimeType: 'image/webp' };
	const mimeType = preserveAlpha ? 'image/png' : 'image/jpeg';
	const blob =
		webp?.type === mimeType ? webp : await canvas.encode(mimeType, preserveAlpha ? 1 : quality);
	if (!blob) throw new Error('This browser could not compress the photo.');
	return { blob, mimeType };
}

/**
 * Draws onto a fresh canvas at `edge` and encodes it. A transparent export can
 * come out as a large PNG, so it steps down in size until it fits the upload cap.
 */
async function render(
	edge: { width: number; height: number },
	draw: (canvas: Canvas, width: number, height: number) => void,
	{ quality = WEBP_QUALITY, preserveAlpha = false }: EncodeOptions
): Promise<CompressedImage> {
	let { width, height } = edge;
	for (;;) {
		const canvas = makeCanvas(width, height);
		canvas.context.imageSmoothingQuality = 'high';
		if (preserveAlpha) canvas.context.clearRect(0, 0, width, height);
		draw(canvas, width, height);
		const { blob, mimeType } = await encodeCanvas(canvas, quality, preserveAlpha);
		if (!preserveAlpha || blob.size <= MAX_UPLOAD_BYTES || Math.max(width, height) <= 256) {
			return { blob, mimeType, width, height, byteSize: blob.size };
		}
		width = Math.max(1, Math.round(width * 0.75));
		height = Math.max(1, Math.round(height * 0.75));
	}
}

/** Resizes and re-encodes `file` for upload. */
export async function compressImage(
	file: Blob,
	{ maxEdge = MAX_EDGE, ...options }: EncodeOptions = {}
): Promise<CompressedImage> {
	const source = await decodeImage(file);
	try {
		return await render(
			fitWithin(source.width, source.height, maxEdge),
			(canvas, width, height) => canvas.context.drawImage(source.image, 0, 0, width, height),
			options
		);
	} finally {
		source.close();
	}
}

// --- Square crop --------------------------------------------------------------
//
// A crop is a square window on the photo. At zoom 1 it is the largest centred
// square (cover fit: the short edge fills the frame); zooming shrinks it. The
// offsets move the window's centre away from the photo's centre, as fractions
// of the photo's width and height, and are always clamped so the window stays
// inside the photo: the frame never shows an empty border.

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3;

export type PhotoCrop = { zoom: number; offsetX: number; offsetY: number };

export const DEFAULT_CROP: PhotoCrop = { zoom: 1, offsetX: 0, offsetY: 0 };

export type CropRect = { sx: number; sy: number; sw: number; sh: number };

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0)) || 0; // no -0

function checkSize(width: number, height: number) {
	if (!(width > 0) || !(height > 0)) throw new RangeError('Image dimensions must be positive.');
}

export const clampZoom = (zoom: number) =>
	Number.isFinite(zoom) ? clamp(zoom, MIN_ZOOM, MAX_ZOOM) : MIN_ZOOM;

/** Keeps `crop` within the zoom range and its window inside a width x height photo. */
export function clampPan(width: number, height: number, crop: PhotoCrop): PhotoCrop {
	checkSize(width, height);
	const zoom = clampZoom(crop.zoom);
	const side = Math.min(width, height) / zoom;
	const maxX = (width - side) / (2 * width);
	const maxY = (height - side) / (2 * height);
	return {
		zoom,
		offsetX: clamp(crop.offsetX, -maxX, maxX),
		offsetY: clamp(crop.offsetY, -maxY, maxY)
	};
}

/** The source square, in photo pixels, that `crop` frames. */
export function computeCropRect(width: number, height: number, crop: PhotoCrop): CropRect {
	const { zoom, offsetX, offsetY } = clampPan(width, height, crop);
	const side = Math.min(width, height) / zoom;
	return {
		sx: clamp(width / 2 + offsetX * width - side / 2, 0, width - side),
		sy: clamp(height / 2 + offsetY * height - side / 2, 0, height - side),
		sw: side,
		sh: side
	};
}

/**
 * Drags the photo by (dx, dy), measured as fractions of the frame: dragging
 * right by a whole frame width moves the window left by its own width.
 */
export function panCrop(
	width: number,
	height: number,
	crop: PhotoCrop,
	dx: number,
	dy: number
): PhotoCrop {
	const { zoom, offsetX, offsetY } = clampPan(width, height, crop);
	const side = Math.min(width, height) / zoom;
	return clampPan(width, height, {
		zoom,
		offsetX: offsetX - (dx * side) / width,
		offsetY: offsetY - (dy * side) / height
	});
}

/**
 * Zooms to `zoom` keeping the photo point under (anchorX, anchorY) still,
 * where the anchor is a fraction of the frame (0.5, 0.5 is its centre).
 */
export function zoomCrop(
	width: number,
	height: number,
	crop: PhotoCrop,
	zoom: number,
	anchorX = 0.5,
	anchorY = 0.5
): PhotoCrop {
	const before = computeCropRect(width, height, crop);
	const next = clampZoom(zoom);
	const side = Math.min(width, height) / next;
	const px = before.sx + anchorX * before.sw;
	const py = before.sy + anchorY * before.sh;
	return clampPan(width, height, {
		zoom: next,
		offsetX: (px - anchorX * side + side / 2 - width / 2) / width,
		offsetY: (py - anchorY * side + side / 2 - height / 2) / height
	});
}

/** The output square's edge: the crop's own pixels, capped at `maxEdge`, never upscaled. */
export function cropOutputSize(rect: CropRect, maxEdge = MAX_EDGE): number {
	return Math.max(1, Math.min(maxEdge, Math.round(rect.sw)));
}

/**
 * Crops `file` to the square `crop` frames, then resizes and re-encodes it for
 * upload. Pass `preserveAlpha` for a food cutout so its background stays clear.
 */
export async function cropAndCompressImage(
	file: Blob,
	crop: PhotoCrop,
	{ maxEdge = MAX_EDGE, ...options }: EncodeOptions = {}
): Promise<CompressedImage> {
	const source = await decodeImage(file);
	try {
		const rect = computeCropRect(source.width, source.height, crop);
		const size = cropOutputSize(rect, maxEdge);
		return await render(
			{ width: size, height: size },
			(canvas, width, height) =>
				canvas.context.drawImage(
					source.image,
					rect.sx,
					rect.sy,
					rect.sw,
					rect.sh,
					0,
					0,
					width,
					height
				),
			options
		);
	} finally {
		source.close();
	}
}
