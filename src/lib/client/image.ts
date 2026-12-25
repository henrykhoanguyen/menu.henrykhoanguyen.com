// Shrinks a picked photo before upload: longest edge 1600px, WebP at 0.82
// (JPEG where the browser can't export WebP from a canvas). Phone photos drop
// from several MB to a few hundred KB, well under the server's 5 MB cap.

export const MAX_EDGE = 1600;
export const WEBP_QUALITY = 0.82;

export type CompressedImage = {
	blob: Blob;
	mimeType: 'image/webp' | 'image/jpeg';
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

type Source = { image: CanvasImageSource; width: number; height: number; close(): void };

async function decode(file: Blob): Promise<Source> {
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

type Canvas = {
	context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
	encode(type: string, quality: number): Promise<Blob | null>;
};

function makeCanvas(width: number, height: number): Canvas {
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

/** Resizes and re-encodes `file` for upload. */
export async function compressImage(
	file: Blob,
	{ maxEdge = MAX_EDGE, quality = WEBP_QUALITY } = {}
): Promise<CompressedImage> {
	const source = await decode(file);
	try {
		const { width, height } = fitWithin(source.width, source.height, maxEdge);
		const canvas = makeCanvas(width, height);
		canvas.context.imageSmoothingQuality = 'high';
		canvas.context.drawImage(source.image, 0, 0, width, height);

		// Browsers that can't export WebP quietly return PNG instead; check the type.
		let blob = await canvas.encode('image/webp', quality);
		let mimeType: CompressedImage['mimeType'] = 'image/webp';
		if (!blob || blob.type !== 'image/webp') {
			blob = await canvas.encode('image/jpeg', quality);
			mimeType = 'image/jpeg';
		}
		if (!blob) throw new Error('This browser could not compress the photo.');
		return { blob, mimeType, width, height, byteSize: blob.size };
	} finally {
		source.close();
	}
}
