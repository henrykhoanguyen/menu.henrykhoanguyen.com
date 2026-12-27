// The ceramic plate catalog. Every dish sits on one of these; the dish stores
// the plate id (dishes.plate_style) and shape (dishes.plate_shape), so ids are
// forever: add plates, never rename or remove one.
//
// Plates are the one place colour runs free. The One Glaze Rule keeps the UI
// chrome terracotta, but a shelf of handmade plates wants cobalt Delft, indigo
// tokusa stripes, gold kintsugi and emerald drips, painted on the rim so the
// pattern still reads with a dish photo in the well.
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
	'ink',
	'porcelain'
] as const;
export type PlateFinish = (typeof PLATE_FINISHES)[number];

/** Hand-painted (or gilded) decoration over the glaze. */
export const PLATE_PATTERNS = [
	'pinline',
	'gilt',
	'delft',
	'tokusa',
	'floral',
	'azulejo',
	'dots',
	'loops',
	'spatter',
	'kintsugi',
	'nerikomi',
	'drip'
] as const;
export type PlatePattern = (typeof PLATE_PATTERNS)[number];

/** Sculpted relief thrown or pressed into the rim. */
export const PLATE_RELIEFS = ['fluted', 'beaded'] as const;
export type PlateRelief = (typeof PLATE_RELIEFS)[number];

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
	/** Decoration over the glaze; most sit on the rim, clear of the well. */
	pattern?: PlatePattern;
	/** Main pattern colour: cobalt, gold leaf, the drip glaze. */
	paint?: string;
	/** Second pattern colour: leaves, tile centres, a reactive halo. */
	paint2?: string;
	relief?: PlateRelief;
}

export const PLATES: readonly Plate[] = [
	{
		id: 'linen-round',
		name: 'Linen Round',
		shape: 'round',
		finish: 'matte',
		glaze: '#F4ECDF',
		rim: '#C86446',
		accent: '#E8DED1',
		pattern: 'pinline',
		paint: '#C86446'
	},
	{
		id: 'delft-blue',
		name: 'Delft Blue',
		shape: 'round',
		finish: 'porcelain',
		glaze: '#F7F4EC',
		rim: '#132C66',
		accent: '#E4E2DA',
		pattern: 'delft',
		paint: '#0D2E78'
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
		id: 'wildflower',
		name: 'Wildflower',
		shape: 'round',
		finish: 'porcelain',
		glaze: '#F6EAE3',
		rim: '#D77E8C',
		accent: '#EBD7CD',
		pattern: 'floral',
		paint: '#B5304F',
		paint2: '#5D8245'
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
		id: 'cherry-dot',
		name: 'Cherry Dot',
		shape: 'round',
		finish: 'porcelain',
		glaze: '#FAF5EC',
		rim: '#B3262E',
		accent: '#EADFD2',
		pattern: 'dots',
		paint: '#A61D27'
	},
	{
		id: 'sage-coupe',
		name: 'Sage Coupe',
		shape: 'coupe',
		finish: 'matte',
		glaze: '#DCE3D3',
		rim: '#7C9070',
		accent: '#C7D1BC',
		pattern: 'spatter',
		paint: '#4E6444'
	},
	{
		id: 'indigo-tokusa',
		name: 'Tokusa Bowl',
		shape: 'bowl',
		finish: 'porcelain',
		glaze: '#F4F1EA',
		rim: '#152657',
		accent: '#E2DFD6',
		pattern: 'tokusa',
		paint: '#10296A'
	},
	{
		id: 'celadon-oval',
		name: 'Celadon Oval',
		shape: 'oval',
		finish: 'celadon',
		glaze: '#D5E0D2',
		rim: '#9CB08F',
		accent: '#BFD0BC',
		relief: 'fluted'
	},
	{
		id: 'ribbon-scallop',
		name: 'Ribbon Scallop',
		shape: 'scalloped',
		finish: 'porcelain',
		glaze: '#F7F0E4',
		rim: '#C2413A',
		accent: '#E8DCCB',
		pattern: 'loops',
		paint: '#AE2824',
		paint2: '#5E7F4E'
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
		id: 'kintsugi',
		name: 'Kintsugi',
		shape: 'soft-square',
		finish: 'matte',
		glaze: '#ECE5D8',
		rim: '#BFB09A',
		accent: '#D9CFBE',
		speckle: '#9A8B78',
		pattern: 'kintsugi',
		paint: '#D4A73C'
	},
	{
		id: 'raw-terracotta',
		name: 'Raw Terracotta',
		shape: 'round',
		finish: 'terracotta',
		glaze: '#C97A5A',
		rim: '#A85A3E',
		accent: '#D99272',
		// White slip dots, Mediterranean style.
		pattern: 'dots',
		paint: '#F1E4CF'
	},
	{
		id: 'azulejo',
		name: 'Azulejo',
		shape: 'soft-square',
		finish: 'porcelain',
		glaze: '#F5F1E6',
		rim: '#12326E',
		accent: '#E0DCCF',
		pattern: 'azulejo',
		paint: '#0F3684',
		paint2: '#D9A23A'
	},
	{
		id: 'scalloped-cream',
		name: 'Scalloped Cream',
		shape: 'scalloped',
		finish: 'rimmed',
		glaze: '#FFFBF3',
		rim: '#D9B48F',
		accent: '#F1E4D0',
		pattern: 'gilt',
		paint: '#C99A3A'
	},
	{
		id: 'indigo-spatter',
		name: 'Indigo Spatter',
		shape: 'round',
		finish: 'porcelain',
		glaze: '#F2E3DA',
		rim: '#1B2B5E',
		accent: '#E6D2C6',
		pattern: 'spatter',
		paint: '#0E1D4C'
	},
	{
		id: 'garden-scallop',
		name: 'Garden Scallop',
		shape: 'scalloped',
		finish: 'striped',
		glaze: '#F3F1E7',
		rim: '#7C9070',
		accent: '#9DB091',
		pattern: 'floral',
		paint: '#E39A2E',
		paint2: '#5F7D4F'
	},
	{
		id: 'nerikomi',
		name: 'Nerikomi Swirl',
		shape: 'coupe',
		finish: 'porcelain',
		glaze: '#EFE3D2',
		rim: '#9E5B3F',
		accent: '#E2D2BD',
		pattern: 'nerikomi',
		paint: '#B76A4A',
		paint2: '#4A3B33'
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
		id: 'emerald-drip',
		name: 'Emerald Drip',
		shape: 'coupe',
		finish: 'porcelain',
		glaze: '#E8DFCC',
		rim: '#5B3A26',
		accent: '#D6CBB4',
		pattern: 'drip',
		paint: '#1E5E4B',
		paint2: '#6FA48A'
	},
	{
		id: 'charcoal-tile',
		name: 'Charcoal Tile',
		shape: 'soft-square',
		finish: 'matte',
		glaze: '#3A342E',
		rim: '#26221E',
		accent: '#4A433C',
		relief: 'beaded'
	},
	{
		id: 'blush-fluted',
		name: 'Blush Fluted',
		shape: 'bowl',
		finish: 'matte',
		glaze: '#EFCFC6',
		rim: '#C9918A',
		accent: '#E4BDB3',
		relief: 'fluted'
	},
	{
		id: 'editorial-stripe',
		name: 'Editorial Stripe',
		shape: 'round',
		finish: 'striped',
		// Off-white rather than #FFF, so the softbox highlight keeps its detail.
		glaze: '#F6F5F1',
		rim: '#111111',
		accent: '#D6D6D6'
	},
	{
		id: 'pearl-gilt',
		name: 'Pearl Gilt',
		shape: 'oval',
		finish: 'porcelain',
		glaze: '#F8F5EF',
		rim: '#D8CFC0',
		accent: '#E9E4DA',
		pattern: 'gilt',
		paint: '#C99A3A',
		relief: 'beaded'
	},
	{
		id: 'honey-bowl',
		name: 'Honey Bowl',
		shape: 'bowl',
		finish: 'rimmed',
		glaze: '#E8C68E',
		rim: '#B8863F',
		accent: '#F1D9AE',
		relief: 'fluted'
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
