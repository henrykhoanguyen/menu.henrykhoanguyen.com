import { describe, expect, it } from 'vitest';
import { MAX_EDGE, WEBP_QUALITY, fitWithin } from './image';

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
