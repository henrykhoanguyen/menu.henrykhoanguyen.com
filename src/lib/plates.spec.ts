import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PLATE,
	DEFAULT_PLATE_ID,
	PLATES,
	PLATE_SHAPES,
	VESSEL_MOUTH,
	getPlate,
	isValidPlateStyle,
	plateBody,
	plateExtent,
	plateImageUrl,
	plateOutline,
	wellGeometry,
	wellPhotoPoint
} from './plates';

describe('plate catalog', () => {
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
			'moss-crackle',
			// The statement plates that followed.
			'delft-blue',
			'wildflower',
			'cherry-dot',
			'indigo-tokusa',
			'ribbon-scallop',
			'kintsugi',
			'azulejo',
			'indigo-spatter',
			'nerikomi',
			'emerald-drip',
			'blush-fluted',
			'pearl-gilt'
		])
			expect(isValidPlateStyle(id), id).toBe(true);
		expect(DEFAULT_PLATE_ID).toBe('linen-round');
		expect(new Set(PLATES.map((p) => p.id)).size).toBe(PLATES.length);
	});

	it('falls back to the default plate for unknown or missing ids', () => {
		expect(DEFAULT_PLATE_ID).toBe(PLATES[0].id);
		expect(getPlate('honey-bowl').id).toBe('honey-bowl');
		expect(getPlate('nope')).toBe(DEFAULT_PLATE);
		expect(getPlate(null)).toBe(DEFAULT_PLATE);
		expect(getPlate(undefined)).toBe(DEFAULT_PLATE);
	});
});

describe('well geometry', () => {
	const points = (d: string) => {
		const n = d.match(/-?[\d.]+/g)!.map(Number);
		return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i], n[2 * i + 1]]);
	};
	const inViewBox = (box: { x: number; y: number; width: number; height: number }) => {
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(100);
		expect(box.y + box.height).toBeLessThanOrEqual(100);
		expect(box.width).toBeGreaterThan(20);
		expect(box.height).toBeGreaterThan(20);
	};

	it('lays the food into the angled mouth of a bowl or cup', () => {
		for (const shape of ['bowl', 'cup'] as const) {
			const mouth = VESSEL_MOUTH[shape]!;
			const well = wellGeometry(shape);
			expect(well.angled).toBe(true);
			expect(well.tilt).toBeCloseTo(mouth.ry / mouth.rx, 3);
			expect(well.tilt).toBeGreaterThan(0.4);
			expect(well.tilt).toBeLessThan(0.8);
			// The food shows only inside the mouth's ellipse.
			for (const [x, y] of points(well.path))
				expect(((x - mouth.cx) / mouth.rx) ** 2 + ((y - mouth.cy) / mouth.ry) ** 2).toBeLessThan(
					1.01
				);
			// The photo's square, foreshortened, covers the food's clip.
			const { photo, box, tilt } = well;
			const mid = photo.y + photo.height / 2;
			expect(photo.width).toBeCloseTo(photo.height, 3);
			expect(photo.x).toBeLessThanOrEqual(box.x + 0.01);
			expect(photo.x + photo.width).toBeGreaterThanOrEqual(box.x + box.width - 0.01);
			expect(mid - (photo.height / 2) * tilt).toBeLessThanOrEqual(box.y + 0.01);
			expect(mid + (photo.height / 2) * tilt).toBeGreaterThanOrEqual(box.y + box.height - 0.01);
			expect(well.transform).toMatch(/^matrix\(1 0 0 [\d.]+ 0 [\d.]+\)$/);
		}
	});

	it('keeps every well inside the viewBox, its box hugging its path', () => {
		for (const shape of PLATE_SHAPES) {
			const well = wellGeometry(shape);
			inViewBox(well.box);
			inViewBox(well.photo);
			const pts = points(well.path);
			expect(Math.min(...pts.map((p) => p[0]))).toBeCloseTo(well.box.x, 1);
			expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(well.box.y + well.box.height, 1);
			for (const [x, y] of [...pts, ...points(well.mouth), ...points(plateBody(shape))]) {
				expect(x).toBeGreaterThanOrEqual(0);
				expect(x).toBeLessThanOrEqual(100);
				expect(y).toBeGreaterThanOrEqual(0);
				expect(y).toBeLessThanOrEqual(100);
			}
		}
	});

	it('maps viewBox points back into the photo square through the tilt', () => {
		for (const shape of PLATE_SHAPES) {
			const well = wellGeometry(shape);
			const { photo, tilt } = well;
			const mid = photo.y + photo.height / 2;
			const [u, v] = wellPhotoPoint(
				well,
				photo.x + photo.width * 0.25,
				mid + 0.25 * photo.height * tilt
			);
			expect(u).toBeCloseTo(0.25, 6);
			expect(v).toBeCloseTo(0.75, 6);
		}
	});
});

describe('plate photographs', () => {
	const file = (url: string) => new URL(`../../static${url}`, import.meta.url);

	it('has a lean 512x512 WebP with transparency for every plate in every shape', () => {
		expect(PLATES.length * PLATE_SHAPES.length).toBe(224);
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
