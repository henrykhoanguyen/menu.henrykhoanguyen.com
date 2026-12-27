import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PLATE,
	DEFAULT_PLATE_ID,
	PLATES,
	PLATE_FINISHES,
	PLATE_PATTERNS,
	PLATE_RELIEFS,
	PLATE_SHAPES,
	WELL_RATIO,
	getPlate,
	isValidPlateShape,
	isValidPlateStyle,
	plateExtent,
	plateImageUrl,
	plateOutline,
	plateSpeckles
} from './plates';

const HEX = /^#[0-9A-F]{6}$/i;

describe('plate catalog', () => {
	it('has unique ids, filling whole rows of the 4-column picker', () => {
		const ids = PLATES.map((p) => p.id);
		expect(ids.length).toBeGreaterThanOrEqual(24);
		expect(ids.length % 4).toBe(0);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of ids) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
	});

	it('keeps every plate id saved dishes may already use', () => {
		for (const id of [
			'linen-round',
			'terracotta-rim',
			'speckled-oat',
			'sage-coupe',
			'celadon-oval',
			'kiln-ink',
			'raw-terracotta',
			'scalloped-cream',
			'garden-scallop',
			'crackle-bone',
			'charcoal-tile',
			'editorial-stripe',
			'honey-bowl',
			'ash-bowl',
			'clay-platter',
			'moss-crackle'
		])
			expect(isValidPlateStyle(id), id).toBe(true);
	});

	it('uses every pattern and relief, each pattern with a paint colour', () => {
		for (const plate of PLATES) {
			if (plate.pattern !== undefined) {
				expect(PLATE_PATTERNS).toContain(plate.pattern);
				expect(plate.paint, plate.id).toMatch(HEX);
			}
			if (plate.paint2 !== undefined) expect(plate.paint2).toMatch(HEX);
			if (plate.relief !== undefined) expect(PLATE_RELIEFS).toContain(plate.relief);
		}
		expect(new Set(PLATES.map((p) => p.pattern).filter(Boolean))).toEqual(new Set(PLATE_PATTERNS));
		expect(new Set(PLATES.map((p) => p.relief).filter(Boolean))).toEqual(new Set(PLATE_RELIEFS));
	});

	it('uses only known shapes and finishes, and covers all of them', () => {
		for (const plate of PLATES) {
			expect(PLATE_SHAPES).toContain(plate.shape);
			expect(PLATE_FINISHES).toContain(plate.finish);
		}
		expect(new Set(PLATES.map((p) => p.shape))).toEqual(new Set(PLATE_SHAPES));
		expect(new Set(PLATES.map((p) => p.finish))).toEqual(new Set(PLATE_FINISHES));
	});

	it('gives every plate valid hex glaze colours and a name', () => {
		for (const plate of PLATES) {
			expect(plate.name.trim()).not.toBe('');
			for (const colour of [plate.glaze, plate.rim, plate.accent]) expect(colour).toMatch(HEX);
			if (plate.speckle !== undefined) expect(plate.speckle).toMatch(HEX);
		}
	});

	it('validates ids and shapes', () => {
		expect(isValidPlateStyle('sage-coupe')).toBe(true);
		expect(isValidPlateStyle('nope')).toBe(false);
		expect(isValidPlateStyle(42)).toBe(false);
		expect(isValidPlateShape('bowl')).toBe(true);
		expect(isValidPlateShape('triangle')).toBe(false);
	});

	it('falls back to the default plate for unknown or missing ids', () => {
		expect(DEFAULT_PLATE_ID).toBe(PLATES[0].id);
		expect(getPlate('honey-bowl').id).toBe('honey-bowl');
		expect(getPlate('nope')).toBe(DEFAULT_PLATE);
		expect(getPlate(null)).toBe(DEFAULT_PLATE);
		expect(getPlate(undefined)).toBe(DEFAULT_PLATE);
	});
});

describe('plate geometry', () => {
	it('draws a closed outline inside the viewBox for every shape', () => {
		for (const shape of PLATE_SHAPES) {
			const d = plateOutline(shape, 46);
			expect(d).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+Z$/);
			const numbers = d.match(/[\d.]+/g)!.map(Number);
			for (const n of numbers) {
				expect(n).toBeGreaterThanOrEqual(0);
				expect(n).toBeLessThanOrEqual(100);
			}
			expect(WELL_RATIO[shape]).toBeGreaterThan(0.5);
			expect(WELL_RATIO[shape]).toBeLessThan(1);
		}
	});

	it('places speckles deterministically per plate', () => {
		const a = plateSpeckles('speckled-oat');
		expect(a).toEqual(plateSpeckles('speckled-oat'));
		expect(a).not.toEqual(plateSpeckles('ash-bowl'));
		for (const s of a) expect(Math.hypot(s.x - 50, s.y - 50)).toBeLessThanOrEqual(34.01);
	});
});

describe('plate photographs', () => {
	const file = (url: string) => new URL(`../../static${url}`, import.meta.url);

	it('names one image per plate and shape, defaulting to the plate’s own shape', () => {
		expect(plateImageUrl('sage-coupe')).toBe('/plates/sage-coupe/coupe.webp');
		expect(plateImageUrl('sage-coupe', 'bowl')).toBe('/plates/sage-coupe/bowl.webp');
		expect(plateImageUrl('nope')).toBe(`/plates/${DEFAULT_PLATE_ID}/${DEFAULT_PLATE.shape}.webp`);
		expect(plateImageUrl(null, null)).toBe(plateImageUrl(DEFAULT_PLATE_ID));
	});

	it('has a lean 512x512 WebP with transparency for every plate in every shape', () => {
		let total = 0;
		for (const plate of PLATES)
			for (const shape of PLATE_SHAPES) {
				const path = file(plateImageUrl(plate.id, shape));
				expect(existsSync(path), `${plate.id}/${shape}`).toBe(true);
				const bytes = readFileSync(path);
				expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
				expect(bytes.subarray(8, 16).toString('ascii')).toBe('WEBPVP8X');
				// VP8X header: flags (alpha bit) then 24-bit width-1 and height-1.
				expect(bytes[20] & 0x10).toBe(0x10);
				expect(bytes.readUIntLE(24, 3) + 1).toBe(512);
				expect(bytes.readUIntLE(27, 3) + 1).toBe(512);
				const size = statSync(path).size;
				expect(size, `${plate.id}/${shape}`).toBeLessThan(72 * 1024);
				total += size;
			}
		// About 24 KB a photograph on average; budget 32 KB.
		expect(total).toBeLessThan(PLATES.length * PLATE_SHAPES.length * 32 * 1024);
	});

	it('measures extent so the outline is 1 and the well is WELL_RATIO', () => {
		for (const shape of PLATE_SHAPES) {
			const numbers = plateOutline(shape, 46)
				.match(/[\d.]+/g)!
				.map(Number);
			for (let i = 0; i < numbers.length; i += 2) {
				const e = plateExtent(shape, (numbers[i] - 50) / 46, (numbers[i + 1] - 50) / 46);
				expect(e).toBeCloseTo(1, 2);
			}
			expect(plateExtent(shape, 0, 0)).toBe(0);
		}
	});
});
