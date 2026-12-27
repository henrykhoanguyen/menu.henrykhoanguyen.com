// The ceramic plate catalog. Every dish sits on one of these; the dish stores
// the plate id (dishes.plate_style) and shape (dishes.plate_shape). Colours
// are drawn from the clay, sage and charcoal of DESIGN.md so a plate reads well
// on Warm Ceramic, Dark Kiln and Monochrome grounds. Glazes stay earthy (the
// One Glaze Rule): no blues or purples.
//
// Shared by the server (validation) and CeramicPlate.svelte (rendering), so
// keep this file free of DOM and server imports.

export const PLATE_SHAPES = ['round', 'coupe', 'oval', 'scalloped', 'soft-square', 'bowl'] as const;
export type PlateShape = (typeof PLATE_SHAPES)[number];

export const PLATE_FINISHES = [
	'matte',
	'speckled',
	'rimmed',
	'striped',
	'crackle',
	'terracotta',
	'celadon',
	'ink'
] as const;
export type PlateFinish = (typeof PLATE_FINISHES)[number];

export interface Plate {
	id: string;
	name: string;
	shape: PlateShape;
	finish: PlateFinish;
	/** Base glaze filling the well. */
	glaze: string;
	/** Rim colour: the outer band and its edge stroke. */
	rim: string;
	/** Secondary glaze: inner ring, stripes, crackle lines. */
	accent: string;
	/** Fleck colour for speckled clays. */
	speckle?: string;
}

export const PLATES: readonly Plate[] = [
	{
		id: 'linen-round',
		name: 'Linen Round',
		shape: 'round',
		finish: 'matte',
		glaze: '#F4ECDF',
		rim: '#C86446',
		accent: '#E8DED1'
	},
	{
		id: 'terracotta-rim',
		name: 'Terracotta Rim',
		shape: 'round',
		finish: 'rimmed',
		glaze: '#FBF4EA',
		rim: '#C86446',
		accent: '#E9C7B5'
	},
	{
		id: 'speckled-oat',
		name: 'Speckled Oat',
		shape: 'coupe',
		finish: 'speckled',
		glaze: '#EFE5D4',
		rim: '#B9A68C',
		accent: '#E3D5BF',
		speckle: '#8C7A64'
	},
	{
		id: 'sage-coupe',
		name: 'Sage Coupe',
		shape: 'coupe',
		finish: 'matte',
		glaze: '#DCE3D3',
		rim: '#7C9070',
		accent: '#C7D1BC'
	},
	{
		id: 'celadon-oval',
		name: 'Celadon Oval',
		shape: 'oval',
		finish: 'celadon',
		glaze: '#D5E0D2',
		rim: '#9CB08F',
		accent: '#BFD0BC'
	},
	{
		id: 'kiln-ink',
		name: 'Kiln Ink',
		shape: 'round',
		finish: 'ink',
		glaze: '#2E2924',
		rim: '#1B1815',
		accent: '#3A342E',
		speckle: '#B3A89C'
	},
	{
		id: 'raw-terracotta',
		name: 'Raw Terracotta',
		shape: 'round',
		finish: 'terracotta',
		glaze: '#C97A5A',
		rim: '#A85A3E',
		accent: '#D99272'
	},
	{
		id: 'scalloped-cream',
		name: 'Scalloped Cream',
		shape: 'scalloped',
		finish: 'rimmed',
		glaze: '#FFFBF3',
		rim: '#D9B48F',
		accent: '#F1E4D0'
	},
	{
		id: 'garden-scallop',
		name: 'Garden Scallop',
		shape: 'scalloped',
		finish: 'striped',
		glaze: '#F3F1E7',
		rim: '#7C9070',
		accent: '#A9B89E'
	},
	{
		id: 'crackle-bone',
		name: 'Crackle Bone',
		shape: 'soft-square',
		finish: 'crackle',
		glaze: '#F2EADB',
		rim: '#CDBCA3',
		accent: '#B5A48C'
	},
	{
		id: 'charcoal-tile',
		name: 'Charcoal Tile',
		shape: 'soft-square',
		finish: 'matte',
		glaze: '#3A342E',
		rim: '#26221E',
		accent: '#4A433C'
	},
	{
		id: 'editorial-stripe',
		name: 'Editorial Stripe',
		shape: 'round',
		finish: 'striped',
		glaze: '#FFFFFF',
		rim: '#111111',
		accent: '#DDDDDD'
	},
	{
		id: 'honey-bowl',
		name: 'Honey Bowl',
		shape: 'bowl',
		finish: 'rimmed',
		glaze: '#E8C68E',
		rim: '#B8863F',
		accent: '#F1D9AE'
	},
	{
		id: 'ash-bowl',
		name: 'Ash Bowl',
		shape: 'bowl',
		finish: 'speckled',
		glaze: '#D9D3CB',
		rim: '#8F857A',
		accent: '#E6E1DA',
		speckle: '#5E554C'
	},
	{
		id: 'clay-platter',
		name: 'Clay Platter',
		shape: 'oval',
		finish: 'terracotta',
		glaze: '#B86A4C',
		rim: '#8E4C34',
		accent: '#CF8A6C',
		speckle: '#7A3F2A'
	},
	{
		id: 'moss-crackle',
		name: 'Moss Crackle',
		shape: 'coupe',
		finish: 'crackle',
		glaze: '#A7B497',
		rim: '#6D7F62',
		accent: '#8A9A7C'
	}
];

export const DEFAULT_PLATE: Plate = PLATES[0];
export const DEFAULT_PLATE_ID = DEFAULT_PLATE.id;

const BY_ID = new Map(PLATES.map((plate) => [plate.id, plate]));

export function isValidPlateStyle(id: unknown): id is string {
	return typeof id === 'string' && BY_ID.has(id);
}

export function isValidPlateShape(shape: unknown): shape is PlateShape {
	return typeof shape === 'string' && (PLATE_SHAPES as readonly string[]).includes(shape);
}

/** The plate with this id, or the default plate for unknown/missing ids. */
export function getPlate(id: string | null | undefined): Plate {
	return (id && BY_ID.get(id)) || DEFAULT_PLATE;
}

// --- Geometry (100 x 100 viewBox, centred on 50,50) -------------------------

/** How much of the plate's radius is the food well; the rest is rim. */
export const WELL_RATIO: Record<PlateShape, number> = {
	round: 0.72,
	coupe: 0.86,
	oval: 0.74,
	scalloped: 0.72,
	'soft-square': 0.76,
	bowl: 0.64
};

const SAMPLES = 120;

/** Distance from centre to the outline at angle `t`, as a fraction of the radius. */
function radial(shape: PlateShape, t: number): [number, number] {
	switch (shape) {
		case 'oval':
			return [Math.cos(t), 0.76 * Math.sin(t)];
		case 'scalloped': {
			const r = 0.955 + 0.045 * Math.cos(14 * t);
			return [r * Math.cos(t), r * Math.sin(t)];
		}
		case 'soft-square': {
			// Superellipse |x|^4 + |y|^4 = 1: a square with thrown, softened corners.
			const c = Math.cos(t);
			const s = Math.sin(t);
			const r = 1 / Math.pow(Math.pow(Math.abs(c), 4) + Math.pow(Math.abs(s), 4), 0.25);
			return [0.9 * r * c, 0.9 * r * s];
		}
		default:
			return [Math.cos(t), Math.sin(t)];
	}
}

/**
 * How far (x, y) sits from the centre, measured in plate outlines: 1 on the
 * outline itself, WELL_RATIO[shape] on the well's edge. (x, y) are fractions
 * of the radius. The plate renderer (scripts/generate-plates.mjs) shades by
 * this, so the rendered well lines up with the well clip in CeramicPlate.
 */
export function plateExtent(shape: PlateShape, x: number, y: number): number {
	const t = Math.atan2(y, x);
	const r = Math.hypot(x, y);
	switch (shape) {
		case 'oval':
			return Math.hypot(x, y / 0.76);
		case 'scalloped':
			return r / (0.955 + 0.045 * Math.cos(14 * t));
		case 'soft-square':
			return Math.pow(Math.pow(Math.abs(x), 4) + Math.pow(Math.abs(y), 4), 0.25) / 0.9;
		default:
			return r;
	}
}

/** The photographic plate image for a plate (in its own shape unless overridden). */
export function plateImageUrl(
	plateId: string | null | undefined,
	shape?: PlateShape | null
): string {
	const plate = getPlate(plateId);
	return `/plates/${plate.id}/${isValidPlateShape(shape) ? shape : plate.shape}.webp`;
}

/** SVG path data for a plate outline of radius `r` around (cx, cy). */
export function plateOutline(shape: PlateShape, r: number, cx = 50, cy = 50): string {
	const points: string[] = [];
	for (let i = 0; i < SAMPLES; i++) {
		const [x, y] = radial(shape, (i / SAMPLES) * Math.PI * 2);
		points.push(`${(cx + x * r).toFixed(2)} ${(cy + y * r).toFixed(2)}`);
	}
	return `M${points.join('L')}Z`;
}

export type Speckle = { x: number; y: number; r: number };

/** Deterministic flecks inside the well, so a plate looks the same on every render. */
export function plateSpeckles(id: string, count = 28, radius = 34): Speckle[] {
	let seed = 2166136261;
	for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
	const next = () => {
		seed =
			Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909);
		return ((seed >>> 0) % 10000) / 10000;
	};
	return Array.from({ length: count }, () => {
		const angle = next() * Math.PI * 2;
		const dist = Math.sqrt(next()) * radius;
		return {
			x: +(50 + Math.cos(angle) * dist).toFixed(2),
			y: +(50 + Math.sin(angle) * dist).toFixed(2),
			r: +(0.35 + next() * 0.6).toFixed(2)
		};
	});
}
