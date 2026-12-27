import { describe, expect, it } from 'vitest';
import {
	DEFAULT_CROP,
	MAX_EDGE,
	MAX_ZOOM,
	WEBP_QUALITY,
	clampPan,
	clampZoom,
	computeCropRect,
	cropOutputSize,
	fitWithin,
	panCrop,
	zoomCrop,
	type CropRect
} from './image';

describe('fitWithin', () => {
	it('defaults to a 1600px long edge at WebP quality 0.82', () => {
		expect(MAX_EDGE).toBe(1600);
		expect(WEBP_QUALITY).toBe(0.82);
	});

	it('scales landscape and portrait photos by their long edge', () => {
		expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
		expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
		expect(fitWithin(5000, 5000)).toEqual({ width: 1600, height: 1600 });
	});

	it('never scales up small images', () => {
		expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
		expect(fitWithin(1600, 900)).toEqual({ width: 1600, height: 900 });
	});

	it('keeps extreme panoramas at least 1px tall', () => {
		expect(fitWithin(100000, 10)).toEqual({ width: 1600, height: 1 });
	});

	it('honours a custom edge', () => {
		expect(fitWithin(1000, 500, 400)).toEqual({ width: 400, height: 200 });
	});

	it('rejects non-positive dimensions', () => {
		expect(() => fitWithin(0, 10)).toThrow(RangeError);
		expect(() => fitWithin(10, Number.NaN)).toThrow(RangeError);
	});
});

/** The window stays inside the photo: no empty border in the frame. */
function expectInside(rect: CropRect, width: number, height: number) {
	expect(rect.sw).toBeCloseTo(rect.sh);
	expect(rect.sx).toBeGreaterThanOrEqual(0);
	expect(rect.sy).toBeGreaterThanOrEqual(0);
	expect(rect.sx + rect.sw).toBeLessThanOrEqual(width + 1e-9);
	expect(rect.sy + rect.sh).toBeLessThanOrEqual(height + 1e-9);
}

describe('computeCropRect', () => {
	it('cover-fits a centred square at zoom 1', () => {
		expect(computeCropRect(4032, 3024, DEFAULT_CROP)).toEqual({
			sx: 504,
			sy: 0,
			sw: 3024,
			sh: 3024
		});
		expect(computeCropRect(3024, 4032, DEFAULT_CROP)).toEqual({
			sx: 0,
			sy: 504,
			sw: 3024,
			sh: 3024
		});
		expect(computeCropRect(800, 800, DEFAULT_CROP)).toEqual({ sx: 0, sy: 0, sw: 800, sh: 800 });
	});

	it('shrinks the window around the centre as it zooms', () => {
		expect(computeCropRect(800, 800, { zoom: 2, offsetX: 0, offsetY: 0 })).toEqual({
			sx: 200,
			sy: 200,
			sw: 400,
			sh: 400
		});
		expect(computeCropRect(1200, 600, { zoom: 3, offsetX: 0, offsetY: 0 })).toEqual({
			sx: 500,
			sy: 200,
			sw: 200,
			sh: 200
		});
	});

	it('clamps offsets so the window never leaves the photo', () => {
		// Landscape at zoom 1 can only slide sideways.
		expect(computeCropRect(1200, 600, { zoom: 1, offsetX: 5, offsetY: 5 })).toEqual({
			sx: 600,
			sy: 0,
			sw: 600,
			sh: 600
		});
		expect(computeCropRect(600, 1200, { zoom: 1, offsetX: -5, offsetY: -5 })).toEqual({
			sx: 0,
			sy: 0,
			sw: 600,
			sh: 600
		});
		for (const [w, h] of [
			[4032, 3024],
			[3024, 4032],
			[1000, 1000],
			[5000, 40]
		]) {
			for (const zoom of [0.2, 1, 1.7, 3, 10]) {
				for (const offset of [-1, -0.3, 0, 0.3, 1]) {
					expectInside(computeCropRect(w, h, { zoom, offsetX: offset, offsetY: -offset }), w, h);
				}
			}
		}
	});

	it('rejects non-positive dimensions', () => {
		expect(() => computeCropRect(0, 10, DEFAULT_CROP)).toThrow(RangeError);
	});
});

describe('clampZoom and clampPan', () => {
	it('keeps zoom between cover fit and 3x', () => {
		expect(clampZoom(0.5)).toBe(1);
		expect(clampZoom(2.25)).toBe(2.25);
		expect(clampZoom(9)).toBe(MAX_ZOOM);
		expect(clampZoom(Number.NaN)).toBe(1);
	});

	it('limits offsets to the slack left at that zoom', () => {
		expect(clampPan(1000, 1000, { zoom: 1, offsetX: 0.4, offsetY: -0.4 })).toEqual({
			zoom: 1,
			offsetX: 0,
			offsetY: 0
		});
		expect(clampPan(1000, 1000, { zoom: 2, offsetX: 0.4, offsetY: -0.4 })).toEqual({
			zoom: 2,
			offsetX: 0.25,
			offsetY: -0.25
		});
		expect(clampPan(2000, 1000, { zoom: 1, offsetX: 0.1, offsetY: 0.1 })).toEqual({
			zoom: 1,
			offsetX: 0.1,
			offsetY: 0
		});
	});
});

describe('panCrop', () => {
	it('moves the window against the drag, measured in frames', () => {
		// Dragging right shows more of the left side; dragging up, more of the bottom.
		const crop = panCrop(1000, 1000, { zoom: 2, offsetX: 0, offsetY: 0 }, 0.4, -0.25);
		expect(computeCropRect(1000, 1000, crop)).toEqual({ sx: 50, sy: 375, sw: 500, sh: 500 });
	});

	it('stops at the photo edge', () => {
		const crop = panCrop(1600, 900, DEFAULT_CROP, -10, 10);
		expect(computeCropRect(1600, 900, crop)).toEqual({ sx: 700, sy: 0, sw: 900, sh: 900 });
	});
});

describe('zoomCrop', () => {
	it('zooms around the centre by default', () => {
		const crop = zoomCrop(1000, 1000, DEFAULT_CROP, 2);
		expect(crop).toEqual({ zoom: 2, offsetX: 0, offsetY: 0 });
	});

	it('keeps the point under the anchor still', () => {
		const start = { zoom: 1.5, offsetX: 0, offsetY: 0 };
		const before = computeCropRect(1200, 1200, start);
		const crop = zoomCrop(1200, 1200, start, 2, 0.25, 0.75);
		const after = computeCropRect(1200, 1200, crop);
		expect(after.sw).toBe(600);
		expect(after.sx + 0.25 * after.sw).toBeCloseTo(before.sx + 0.25 * before.sw);
		expect(after.sy + 0.75 * after.sh).toBeCloseTo(before.sy + 0.75 * before.sh);
	});

	it('re-clamps when zooming back out near an edge', () => {
		const zoomed = panCrop(1000, 1000, { zoom: 3, offsetX: 0, offsetY: 0 }, 10, 10);
		const crop = zoomCrop(1000, 1000, zoomed, 1);
		expect(crop).toEqual({ zoom: 1, offsetX: 0, offsetY: 0 });
		expect(zoomCrop(1000, 1000, zoomed, 0.4).zoom).toBe(1);
	});
});

describe('cropOutputSize', () => {
	it('exports the crop at its own resolution up to the max edge', () => {
		expect(cropOutputSize(computeCropRect(4032, 3024, DEFAULT_CROP))).toBe(MAX_EDGE);
		expect(cropOutputSize(computeCropRect(640, 480, DEFAULT_CROP))).toBe(480);
		expect(cropOutputSize(computeCropRect(640, 480, { zoom: 3, offsetX: 0, offsetY: 0 }))).toBe(
			160
		);
		expect(cropOutputSize(computeCropRect(4000, 4000, DEFAULT_CROP), 1200)).toBe(1200);
		expect(cropOutputSize({ sx: 0, sy: 0, sw: 0.2, sh: 0.2 })).toBe(1);
	});
});
