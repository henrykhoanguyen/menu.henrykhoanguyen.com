// Renders every plate in $lib/plates, in every shape, as a studio photograph
// seen from straight above: static/plates/<plate-id>/<shape>.webp, 512x512
// with a transparent ground and a soft contact shadow.
//
// Each plate is a heightfield (well floor, thrown wall, rim, rounded lip)
// with throwing rings, glaze orange-peel and clay grain, lit by a large
// top-left softbox and a white fill card: wrapped Lambert diffuse, soft
// ray-marched shadows, cavity ambient occlusion, and a GGX-style glaze
// reflection of the softbox. Glazes pool in the well, thin and break on the
// lip, and carry their finish (iron speckle, crazing, painted bands, raw
// terracotta). Over the glaze go hand-painted patterns (Delft, tokusa,
// florals, tiles, spatter, gold leaf) and clay effects (nerikomi, kiln drips),
// and sculpted rims (flutes, beads) are thrown into the heightfield itself.
// Rendered at 2x and box-filtered down.
//
// Run: node scripts/generate-plates.mjs [plate-id ...]   (needs devDependency sharp)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PLATES, PLATE_SHAPES, WELL_RATIO, plateExtent } from '../src/lib/plates.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'static', 'plates');
const SIZE = 512;
const SS = 2;
const N = SIZE * SS;
/** Plate radius in pixels: 46 of the 100-unit viewBox CeramicPlate uses. */
const RPX = N * 0.46;
const PX = 1 / RPX; // one pixel, in plate radii

// Key softbox up and to the left of the camera; the camera looks straight down.
const KEY = norm([-0.42, -0.5, 0.76]);
const FILL = norm([0.55, 0.6, 0.58]);
const TABLE = -0.03;

// --- Small maths ---------------------------------------------------------------

function norm(v) {
	const l = Math.hypot(v[0], v[1], v[2]);
	return [v[0] / l, v[1] / l, v[2] / l];
}
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
	const t = clamp((x - a) / (b - a));
	return t * t * (3 - 2 * t);
};
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hex = (h) => [1, 3, 5].map((i) => toLin(parseInt(h.slice(i, i + 2), 16) / 255));
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

function seedOf(text) {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return h >>> 0;
}

function hash2(x, y, seed) {
	let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2246822519);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	const xf = x - xi;
	const yf = y - yi;
	const u = xf * xf * (3 - 2 * xf);
	const v = yf * yf * (3 - 2 * yf);
	const a = hash2(xi, yi, seed);
	const b = hash2(xi + 1, yi, seed);
	const c = hash2(xi, yi + 1, seed);
	const d = hash2(xi + 1, yi + 1, seed);
	return mix(mix(a, b, u), mix(c, d, u), v) * 2 - 1;
}

function fbm(x, y, seed, octaves = 4) {
	let sum = 0;
	let amp = 0.5;
	let f = 1;
	for (let o = 0; o < octaves; o++) {
		sum += amp * valueNoise(x * f, y * f, seed + o * 1013);
		f *= 2.03;
		amp *= 0.5;
	}
	return sum;
}

/** Distance to the nearest Voronoi edge (F2 - F1), for glaze crazing. */
function voronoiEdge(x, y, seed) {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	let f1 = 9;
	let f2 = 9;
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			const cx = xi + i + hash2(xi + i, yi + j, seed);
			const cy = yi + j + hash2(xi + i, yi + j, seed + 77);
			const d = Math.hypot(cx - x, cy - y);
			if (d < f1) {
				f2 = f1;
				f1 = d;
			} else if (d < f2) f2 = d;
		}
	return f2 - f1;
}

// --- Decoration ----------------------------------------------------------------

const OCHRE = hex('#C9962E');
const WHITE = [1, 1, 1];

/** Coverage of a signed distance (negative inside), antialiased over about a pixel. */
const fill = (d, aa = PX * 1.2) => 1 - smooth(-aa, aa, d);
const ellipse = (x, y, a, b) => (Math.hypot(x / a, y / b) - 1) * Math.min(a, b);

/** Where a plate's rim decoration sits, in extent. */
function bandOf(shape) {
	const w = WELL_RATIO[shape];
	const wallEnd = shape === 'bowl' ? 0.94 : w + Math.min(0.11, (1 - w) * 0.45);
	// Just outside the well clip, so a dish photo never hides the pattern. A
	// coupe's rim is narrow, so its decoration reaches a little into the well.
	return { w, wallEnd, r0: Math.min(w + 0.02, 0.8) };
}

/** An even repeat count for motifs about `size` radii apart at extent e. */
const repeats = (e, size) => Math.max(4, 2 * Math.round((Math.PI * e) / size));

/** Motif `k` of `n` around the plate, and the point's offset from its centre (radii). */
function cell(ang, e, n, offset = 0) {
	const t = (ang / (2 * Math.PI)) * n + offset;
	const k = Math.round(t);
	return { k: ((k % n) + n) % n, lx: ((t - k) * 2 * Math.PI * e) / n };
}

/** Gold-filled cracks, as coverage 0..1. Shared by the paint and the heightfield. */
function kintsugiVein(px, py, seed) {
	const wx = px + fbm(px * 3, py * 3, seed + 91, 3) * 0.12;
	const wy = py + fbm(px * 3, py * 3, seed + 93, 3) * 0.12;
	const mask = smooth(-0.12, 0.12, fbm(px * 1.4, py * 1.4, seed + 97, 2) + 0.05);
	const big = voronoiEdge(wx * 2.4 + 7, wy * 2.4 + 3, seed + 95);
	const w1 = 0.05 * (0.75 + 0.5 * valueNoise(px * 7, py * 7, seed + 103));
	const fine = voronoiEdge(wx * 6 + 1, wy * 6 + 5, seed + 99);
	const maskF = smooth(0.05, 0.25, fbm(px * 2.3, py * 2.3, seed + 101, 2)) * mask;
	return Math.max(
		(1 - smooth(w1 * 0.55, w1, big)) * mask,
		(1 - smooth(0.035, 0.06, fine)) * maskF * 0.9
	);
}

/** Height added by a sculpted rim (flutes, beads) or proud kintsugi gold. */
function reliefHeight(plate, band, e, ang, px, py, seed) {
	let h = 0;
	if (plate.relief === 'fluted') {
		// Concave flutes meeting in crisp ridges, fading out before the lip.
		const a = band.r0 + 0.005;
		const m = smooth(a, a + 0.04, e) * (1 - smooth(0.93, 0.962, e));
		const t = (ang / (2 * Math.PI)) * repeats(0.85, 0.075);
		const s = t - Math.round(t);
		h += m * 0.0045 * (4 * s * s - 0.33);
	} else if (plate.relief === 'beaded') {
		// A string of pressed pearls just inside the lip.
		const at = 0.926;
		const br = 0.017;
		const { lx } = cell(ang, e, repeats(at, br * 2.3));
		const d2 = br * br - lx * lx - (e - at) ** 2;
		if (d2 > 0) h += Math.sqrt(d2) * 0.6;
	}
	if (plate.pattern === 'kintsugi') h += kintsugiVein(px, py, seed) * 0.0007;
	return h;
}

/**
 * Paints the plate's pattern over its glaze. Returns the new albedo and how
 * much of the point is gold leaf (shaded as metal).
 */
function decorate(plate, c) {
	const { px, py, e, ang, band, seed, P, P2 } = c;
	const { r0, wallEnd } = band;
	let base = c.base;
	let metal = 0;
	// Brushwork: wavering edges, and pigment laid on thicker in some strokes
	// than others (a tone change, not a thinner coat, so cobalt stays deep).
	const wob = fbm(px * 55, py * 55, seed + 73, 2) * 0.0035;
	const brush = 1 + 0.28 * fbm(px * 26, py * 26, seed + 71, 2);
	const paint = (col, amt) => {
		if (amt > 0) base = mix3(base, scale3(col, brush), clamp(amt) * 0.96);
	};
	const gild = (amt) => {
		if (amt <= 0) return;
		base = mix3(base, P, clamp(amt));
		metal = Math.max(metal, clamp(amt));
	};
	const ring = (at, half) => fill(Math.abs(e - at + wob) - half);
	const wash = mix3(P, WHITE, 0.4);

	switch (plate.pattern) {
		case 'pinline':
			paint(P, ring(0.957, 0.009) + ring(wallEnd + 0.018, 0.003));
			break;
		case 'gilt':
			gild(
				smooth(0.946, 0.954, e + wob * 0.3) + ring(Math.max(r0 + 0.01, wallEnd + 0.012), 0.0024)
			);
			break;
		case 'delft': {
			paint(P, ring(0.952, 0.016) + ring(0.922, 0.0032) + ring(r0 + 0.006, 0.0038));
			const a = r0 + 0.024;
			const b = 0.906;
			const rm = (a + b) / 2;
			const hh = (b - a) / 2;
			if (hh < 0.01) break;
			const { k, lx } = cell(ang, e, repeats(rm, hh * 2.1));
			const ly = e - rm;
			if (k % 2 === 0) {
				// Four-petalled flower: a pale wash, outlined in full cobalt.
				let d = 9;
				for (let j = 0; j < 4; j++) {
					const phi = ((j + 0.5) * Math.PI) / 2;
					const u = lx * Math.cos(phi) + ly * Math.sin(phi);
					const v = -lx * Math.sin(phi) + ly * Math.cos(phi);
					d = Math.min(d, ellipse(u - hh * 0.5, v, hh * 0.5, hh * 0.26));
				}
				paint(wash, fill(d + wob) * 0.85);
				paint(P, fill(Math.abs(d + wob) - 0.0036));
				paint(P, fill(Math.hypot(lx, ly) - hh * 0.18 + wob));
			} else {
				// A sprig: three berries on a curling stem.
				const stem = Math.abs(lx - Math.sin((ly / hh) * 2.2) * hh * 0.18) - 0.0032;
				paint(P, fill(stem + wob) * (1 - smooth(hh * 0.7, hh * 0.75, Math.abs(ly))));
				for (const [bx, by] of [
					[0.34, -0.42],
					[-0.36, 0.05],
					[0.3, 0.5]
				])
					paint(P, fill(Math.hypot(lx - bx * hh, ly - by * hh) - hh * 0.17 + wob));
			}
			break;
		}
		case 'tokusa': {
			// Japanese horsetail stripes: alternating bold and fine radial lines.
			paint(P, ring(0.955, 0.013) + ring(r0 + 0.004, 0.0035));
			const a = r0 + 0.02;
			const b = 0.934;
			const zone = smooth(a, a + 0.004, e) * (1 - smooth(b - 0.004, b, e));
			const n = repeats(0.8, 0.034);
			const t =
				(ang / (2 * Math.PI)) * n +
				fbm(e * 6 + Math.cos(ang) * 3, Math.sin(ang) * 3, seed + 81, 2) * 0.12;
			const k = Math.round(t);
			const lx = ((t - k) * 2 * Math.PI * e) / n;
			const half = k % 2 === 0 ? 0.009 : 0.0034;
			paint(P, fill(Math.abs(lx) - half + wob) * zone);
			break;
		}
		case 'floral': {
			paint(P, ring(0.958, 0.008));
			const a = r0 + 0.006;
			const b = 0.94;
			const rm = (a + b) / 2;
			const hh = (b - a) / 2;
			if (hh < 0.01) break;
			const { k, lx } = cell(ang, e, repeats(rm, hh * 2));
			const ly = e - rm;
			if (k % 2 === 0) {
				// Five round petals, deeper towards the heart, with an ochre eye.
				const r = Math.hypot(lx, ly);
				let d = 9;
				for (let j = 0; j < 5; j++) {
					const phi = (j * 2 * Math.PI) / 5 + k * 0.7;
					d = Math.min(
						d,
						Math.hypot(lx - Math.cos(phi) * hh * 0.5, ly - Math.sin(phi) * hh * 0.5) - hh * 0.42
					);
				}
				const petal = mix3(scale3(P, 0.78), mix3(P, WHITE, 0.3), clamp(r / (hh * 0.85)));
				paint(petal, fill(d + wob) * 0.95);
				paint(OCHRE, fill(r - hh * 0.2 + wob));
			} else {
				// A pair of leaves with pale veins.
				for (const side of [-1, 1]) {
					const ca = Math.cos(side * 0.55);
					const sa = Math.sin(side * 0.55);
					const x0 = lx - side * hh * 0.42;
					const u = x0 * ca + ly * sa;
					const v = -x0 * sa + ly * ca;
					const leaf = ellipse(u, v, hh * 0.56, hh * 0.24);
					paint(P2, fill(leaf + wob) * 0.95);
					paint(mix3(P2, WHITE, 0.45), fill(Math.abs(v) - 0.0012) * fill(leaf + hh * 0.06) * 0.7);
				}
				paint(P, fill(Math.hypot(lx, ly) - hh * 0.08 + wob));
			}
			break;
		}
		case 'azulejo': {
			// A border of painted tiles: cobalt corners and diamond, ochre heart.
			paint(P, ring(0.957, 0.011) + ring(r0 + 0.004, 0.0035));
			const a = r0 + 0.017;
			const b = 0.936;
			const rm = (a + b) / 2;
			const hh = (b - a) / 2;
			if (hh < 0.01) break;
			const n = repeats(rm, hh * 2);
			const { k, lx } = cell(ang, e, n);
			const u = lx / ((Math.PI * e) / n);
			const v = (e - rm) / hh;
			if (Math.abs(v) >= 1) break;
			const tile = 1 - smooth(0.89, 0.92, Math.max(Math.abs(u), Math.abs(v)));
			const corner = Math.hypot(1 - Math.abs(u), 1 - Math.abs(v)) - 0.48;
			const diamond = Math.abs(Math.abs(u) + Math.abs(v) - 0.64) - 0.07;
			const inner = Math.abs(u) + Math.abs(v) - 0.5;
			const dot = Math.hypot(u, v) - 0.22;
			// Tile space is about 1/hh units per radius; widen the edge to match.
			const tileFill = (d) => fill(d * hh + wob);
			paint(wash, tileFill(inner) * 0.6 * tile);
			paint(P, Math.max(tileFill(corner), tileFill(diamond)) * tile);
			paint(k % 2 ? OCHRE : P2, tileFill(dot) * tile);
			break;
		}
		case 'dots': {
			// Fat brushed dots wrapping over the lip, with seed dots between.
			const at = 0.9;
			const rad = 0.085;
			const n = repeats(at, rad * 2.9);
			const { k, lx } = cell(ang, e, n);
			const jit = (hash2(k, 1, seed + 121) - 0.5) * 0.012;
			const d =
				Math.hypot(lx, e - at - jit) -
				rad * (0.95 + 0.1 * hash2(k, 2, seed + 121)) +
				fbm(px * 30, py * 30, seed + 123, 2) * 0.006;
			// Paint pools at the dot's edge and reads deeper there.
			const edge = 1 - smooth(0, 0.014, -d);
			paint(mix3(P, scale3(P, 0.72), edge * 0.6), fill(d));
			const { lx: lx2 } = cell(ang, e, n, 0.5);
			const seedAt = Math.min(r0 + 0.03, at - rad - 0.025);
			paint(P, fill(Math.hypot(lx2, e - seedAt) - 0.012 + wob));
			break;
		}
		case 'loops': {
			// A red ribbon waving round the rim, curling into a loop at each dip,
			// with a green seed in every lobe.
			paint(P, ring(0.958, 0.007));
			const n = 14;
			const rc = Math.max(r0 + 0.12, 0.87);
			const A = 0.022;
			const lr = 0.032;
			const eL = rc + A * Math.cos(n * ang);
			const slope = (A * n * Math.sin(n * ang)) / e;
			const line = Math.abs(e - eL + wob) / Math.sqrt(1 + slope * slope) - 0.01;
			const { lx } = cell(ang, e, n, 0.5);
			const loop = Math.abs(Math.hypot(lx, e - (rc - A - lr + 0.004)) - lr + wob) - 0.0095;
			paint(P, fill(Math.min(line, loop)));
			const { lx: lx2 } = cell(ang, e, n);
			paint(P2, fill(Math.hypot(lx2, e - (rc - 0.006)) - 0.012 + wob));
			break;
		}
		case 'spatter': {
			// Flicked from a loaded brush: blots, drops and mist, thickest at the rim.
			const dens = 0.3 + 0.7 * smooth(0.4, 0.95, e);
			let amt = 0;
			for (const [size, density, sz, s0] of [
				[0.09, 0.3, 0.026, 131],
				[0.035, 0.42, 0.011, 137],
				[0.016, 0.5, 0.0045, 141]
			]) {
				const cx = Math.floor(px / size);
				const cy = Math.floor(py / size);
				for (let j = -1; j <= 1; j++)
					for (let i = -1; i <= 1; i++) {
						const hx = cx + i;
						const hy = cy + j;
						if (hash2(hx, hy, seed + s0) > density * dens) continue;
						const sx = (hx + hash2(hx, hy, seed + s0 + 1)) * size;
						const sy = (hy + hash2(hx, hy, seed + s0 + 2)) * size;
						const r = sz * (0.35 + hash2(hx, hy, seed + s0 + 3) ** 2 * 0.9);
						const ragged = 1 + 0.28 * valueNoise((px - sx) / r, (py - sy) / r, seed + s0 + 4);
						amt = Math.max(amt, fill(Math.hypot(px - sx, py - sy) - r * ragged));
					}
			}
			paint(P, amt * 0.95);
			break;
		}
		case 'kintsugi':
			gild(kintsugiVein(px, py, seed));
			break;
		case 'nerikomi': {
			// Coloured clays wedged together and thrown: the layers spiral with the wheel.
			const sw = ang + 2.4 * e;
			const xr = e * Math.cos(sw);
			const yr = e * Math.sin(sw);
			const q =
				xr * 1.6 +
				yr * 0.4 +
				fbm(xr * 1.7, yr * 1.7, seed + 111, 4) * 1.1 +
				fbm(xr * 7, yr * 7, seed + 113, 2) * 0.08;
			const f = q * 2.4 - Math.floor(q * 2.4);
			const clay = smooth(0, 0.03, f) * (1 - smooth(0.24, 0.27, f));
			const dark = smooth(0.3, 0.32, f) * (1 - smooth(0.37, 0.39, f));
			base = mix3(base, scale3(P, 0.92 + c.mottle * 0.1), clay);
			base = mix3(base, P2, dark);
			break;
		}
		case 'drip': {
			// A reactive glaze poured over the rim, running down into the well in
			// tongues, with a pale halo where it thins and breaking to iron on the lip.
			const m = 30;
			const t = (ang / (2 * Math.PI)) * m;
			const k0 = Math.floor(t);
			let drip = 0;
			for (let j = -1; j <= 1; j++) {
				const kk = k0 + j;
				const k = ((kk % m) + m) % m;
				const pos = kk + 0.2 + hash2(k, 3, seed + 131) * 0.6;
				const dx = ((t - pos) * 2 * Math.PI * e) / m;
				const width = 0.012 + hash2(k, 5, seed + 131) * 0.018;
				const len = 0.02 + hash2(k, 7, seed + 131) ** 2 * 0.17;
				const x = dx / width;
				if (Math.abs(x) < 1) drip = Math.max(drip, len * Math.sqrt(1 - x * x));
			}
			const edge =
				wallEnd - 0.005 - drip + fbm(Math.cos(ang) * 8, Math.sin(ang) * 8, seed + 133, 3) * 0.012;
			const cov = smooth(edge - 0.004, edge + 0.004, e);
			const halo = 1 - smooth(0, 0.03, e - edge);
			const vari = clamp(halo * 0.8 + fbm(px * 12, py * 12, seed + 135, 3) * 0.6 + 0.1);
			base = mix3(base, mix3(P, P2, vari * 0.6), cov);
			base = mix3(base, c.rimC, c.edgeBand * 0.6);
			break;
		}
	}
	return { base, metal };
}

/** Separable box blur, run three times: close to a gaussian. */
function blur(src, radius) {
	let a = Float32Array.from(src);
	const b = new Float32Array(src.length);
	const w = 2 * radius + 1;
	for (let pass = 0; pass < 3; pass++) {
		for (let y = 0; y < N; y++) {
			const row = y * N;
			let acc = 0;
			for (let x = -radius; x <= radius; x++) acc += a[row + clamp(x, 0, N - 1)];
			for (let x = 0; x < N; x++) {
				b[row + x] = acc / w;
				acc += a[row + Math.min(x + radius + 1, N - 1)] - a[row + Math.max(x - radius, 0)];
			}
		}
		for (let x = 0; x < N; x++) {
			let acc = 0;
			for (let y = -radius; y <= radius; y++) acc += b[clamp(y, 0, N - 1) * N + x];
			for (let y = 0; y < N; y++) {
				a[y * N + x] = acc / w;
				acc += b[Math.min(y + radius + 1, N - 1) * N + x] - b[Math.max(y - radius, 0) * N + x];
			}
		}
	}
	return a;
}

// --- Plate form ----------------------------------------------------------------

/**
 * Cross-section of the plate: height (in plate radii) at extent e, where
 * 0 is the centre, WELL_RATIO the foot of the wall and 1 the outer lip.
 */
function profile(shape, e) {
	const w = WELL_RATIO[shape];
	// Rounded lip: the last few percent fall away like a thrown, bevelled edge.
	const lipStart = 0.965;
	const lip = e > lipStart ? Math.sqrt(Math.max(0, 1 - ((e - lipStart) / (1 - lipStart)) ** 2)) : 1;
	const lipDrop = (1 - lip) * 0.03;
	if (shape === 'bowl') {
		const floor = 0.42;
		const k = clamp((e - floor) / (0.94 - floor));
		const wall = 0.34 * Math.pow(k, 1.7);
		const rim = 0.012 * smooth(0.94, 0.975, e);
		return 0.004 * e * e + wall + rim - lipDrop * 1.3;
	}
	if (shape === 'coupe') {
		// No rim: one continuous curve from a slightly dished floor up to the lip.
		const k = clamp((e - w * 0.72) / (1 - w * 0.72));
		return 0.006 * e * e + 0.075 * Math.pow(k, 1.6) - lipDrop;
	}
	// Rimmed plates: flat well, a thrown wall, then a broad, gently rising rim.
	const wallEnd = w + Math.min(0.11, (1 - w) * 0.45);
	const wall = 0.055 * smooth(w - 0.01, wallEnd, e);
	const rim = 0.012 * clamp((e - wallEnd) / (1 - wallEnd));
	return 0.004 * e * e + wall + rim - lipDrop;
}

// --- Glaze ---------------------------------------------------------------------

const FINISH = {
	matte: { rough: 0.6, spec: 0.22 },
	speckled: { rough: 0.42, spec: 0.4 },
	rimmed: { rough: 0.26, spec: 0.75 },
	striped: { rough: 0.26, spec: 0.75 },
	crackle: { rough: 0.2, spec: 0.85 },
	terracotta: { rough: 0.85, spec: 0.06 },
	celadon: { rough: 0.14, spec: 1 },
	ink: { rough: 0.12, spec: 1 },
	porcelain: { rough: 0.2, spec: 0.7 }
};

/** Brightness of the softbox (plus a dim studio) seen along reflected ray r. */
function softbox(r, rough) {
	const w = r[0] * KEY[0] + r[1] * KEY[1] + r[2] * KEY[2];
	let box = 0;
	if (w > 0.2) {
		// Project onto the softbox plane: a rounded rectangle, blurred by roughness.
		const ux = norm([KEY[2], 0, -KEY[0]]);
		const vy = norm([
			KEY[1] * ux[2] - KEY[2] * ux[1],
			KEY[2] * ux[0] - KEY[0] * ux[2],
			KEY[0] * ux[1] - KEY[1] * ux[0]
		]);
		const px = (r[0] * ux[0] + r[1] * ux[1] + r[2] * ux[2]) / w / 0.42;
		const py = (r[0] * vy[0] + r[1] * vy[1] + r[2] * vy[2]) / w / 0.3;
		const d = Math.pow(px ** 4 + py ** 4, 0.25);
		const soft = 0.08 + rough * 0.9;
		box = 1 - smooth(1 - soft, 1 + soft, d);
	}
	const glow = Math.exp(-((1 - w) / (0.12 + rough * 0.5)));
	const card = Math.max(0, r[0] * FILL[0] + r[1] * FILL[1] + r[2] * FILL[2]) ** 6 * 0.25;
	return box * (1.6 - rough) + glow * 0.35 + card + 0.06;
}

function render(plate, shape) {
	const seed = seedOf(plate.id);
	const fin = FINISH[plate.finish];
	const band = bandOf(shape);
	const { w, wallEnd } = band;

	const glaze = hex(plate.glaze);
	const rimC = hex(plate.rim);
	const accent = hex(plate.accent);
	const speck = plate.speckle ? hex(plate.speckle) : rimC;
	const P = hex(plate.paint ?? plate.rim);
	const P2 = hex(plate.paint2 ?? plate.accent);
	const glossy = fin.spec > 0.5;

	// 1. Heightfield and coverage.
	const height = new Float32Array(N * N);
	const extent = new Float32Array(N * N);
	const inside = new Float32Array(N * N);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = y * N + x;
			const px = (x + 0.5 - N / 2) * PX;
			const py = (y + 0.5 - N / 2) * PX;
			const e = plateExtent(shape, px, py);
			extent[i] = e;
			// Edge coverage from the extent gradient: a one-pixel antialiased lip.
			const de = Math.max(1e-6, plateExtent(shape, px + PX, py) - e);
			const cover = clamp((1 - e) / Math.hypot(de, plateExtent(shape, px, py + PX) - e) + 0.5);
			inside[i] = cover;
			if (cover <= 0) {
				height[i] = TABLE;
				continue;
			}
			const ec = Math.min(e, 1);
			let h = profile(shape, ec);
			// Throwing rings: faint spiralling ridges left by the potter's fingers,
			// strongest on the wall where the clay was pulled up.
			const ang = Math.atan2(py, px);
			const ringMask = 0.35 + smooth(w * 0.6, wallEnd, ec) * (1 - smooth(wallEnd, 1, ec)) * 1.4;
			const phase = fbm(ec * 6, ang * 1.2, seed + 5, 2) * 2.2;
			h += Math.sin(ec * 150 + phase + ang * 0.5) * 0.00022 * ringMask;
			// Glaze orange-peel and clay grain.
			h += fbm(px * 90, py * 90, seed + 11, 2) * (glossy ? 0.0005 : 0.0009);
			h +=
				valueNoise(px * 420, py * 420, seed + 13) *
				(plate.finish === 'terracotta' ? 0.00045 : 0.00012);
			h += reliefHeight(plate, band, ec, ang, px, py, seed);
			height[i] = mix(TABLE, h, Math.min(1, cover));
		}

	// 2. Cavity ambient occlusion: how far each point sits below its surroundings.
	const wide = blur(height, Math.round(N * 0.022));
	const tight = blur(height, Math.round(N * 0.006));

	// 3. Soft ray-marched shadow towards the softbox.
	const lxy = Math.hypot(KEY[0], KEY[1]);
	const dirX = KEY[0] / lxy;
	const dirY = KEY[1] / lxy;
	const rise = KEY[2] / lxy; // height gained per radius travelled towards the light
	const steps = 40;
	const maxDist = shape === 'bowl' ? 0.6 : 0.22;
	const shadow = new Float32Array(N * N);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = y * N + x;
			const h0 = height[i];
			let lit = 1;
			for (let s = 1; s <= steps; s++) {
				const dist = (maxDist * s * s) / (steps * steps) + PX;
				const sx = Math.round(x + (dirX * dist) / PX);
				const sy = Math.round(y + (dirY * dist) / PX);
				if (sx < 0 || sy < 0 || sx >= N || sy >= N) break;
				// The table sees a squat occluder, so tall bowls keep their shadow in frame.
				const hs = height[sy * N + sx];
				const gap = h0 + dist * rise - (inside[i] > 0 ? hs : Math.min(hs, 0.07));
				// Penumbra widens with distance, like a large softbox.
				lit = Math.min(lit, clamp((gap / dist) * 9 + 0.5));
				if (lit <= 0) break;
			}
			shadow[i] = lit;
		}

	// The softbox is big: on the table its shadow is all penumbra.
	const groundShadow = blur(
		shadow.map((v) => 1 - v),
		Math.round(N * 0.012)
	);

	// 4. Shade.
	const rgba = new Float32Array(N * N * 4);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = y * N + x;
			const cover = inside[i];
			const o = i * 4;
			const cavity = Math.max(0, wide[i] - height[i]);
			const crease = Math.max(0, tight[i] - height[i]);

			// Tabletop: only the plate's shadow and contact occlusion remain.
			const groundShade = clamp(groundShadow[i] * 0.3 + cavity * 4 + crease * 14, 0, 0.5);
			const edgeFade = smooth(0, N * 0.025, Math.min(x, y, N - 1 - x, N - 1 - y));
			const groundA = groundShade * edgeFade;
			if (cover <= 0) {
				const g = [0.07, 0.05, 0.035];
				rgba.set([g[0] * groundA, g[1] * groundA, g[2] * groundA, groundA], o);
				continue;
			}

			const px = (x + 0.5 - N / 2) * PX;
			const py = (y + 0.5 - N / 2) * PX;
			const e = Math.min(extent[i], 1);
			const xm = Math.max(x - 1, 0);
			const xp = Math.min(x + 1, N - 1);
			const ym = Math.max(y - 1, 0);
			const yp = Math.min(y + 1, N - 1);
			const gx = (height[y * N + xp] - height[y * N + xm]) / ((xp - xm) * PX);
			const gy = (height[yp * N + x] - height[ym * N + x]) / ((yp - ym) * PX);
			const n = norm([-gx, -gy, 1]);

			// Albedo: the glaze, varied the way a hand-dipped glaze varies.
			const mottle = fbm(px * 5, py * 5, seed + 21, 4);
			let base = mix3(glaze, accent, clamp(0.3 + mottle * 0.5) * 0.22);
			base = scale3(base, 1 + fbm(px * 22, py * 22, seed + 23, 3) * 0.02);
			// Thick glaze pools in the hollows and reads deeper.
			const pool = clamp(cavity * 22 + crease * 40);
			base = mix3(base, scale3(accent, 0.86), pool * 0.35);

			let rough = fin.rough;
			let spec = fin.spec;
			const edgeBand = smooth(0.968, 0.995, e);
			const angle = Math.atan2(py, px);
			const wobble = fbm(angle * 3, 0.5, seed + 31, 3) * 0.012;

			switch (plate.finish) {
				case 'rimmed': {
					// A dipped rim band with a soft, uneven inner edge.
					const band = smooth(wallEnd + 0.01 + wobble, wallEnd + 0.03 + wobble, e);
					base = mix3(base, mix3(rimC, accent, 0.12 + mottle * 0.1), band);
					break;
				}
				case 'striped': {
					const bandA = 1 - smooth(0.015, 0.024, Math.abs(e - 0.912 - wobble * 0.4));
					const bandB = 1 - smooth(0.006, 0.011, Math.abs(e - 0.85 - wobble * 0.4));
					const brush = 0.75 + 0.25 * fbm(angle * 40, e * 8, seed + 33, 2);
					base = mix3(base, scale3(accent, 0.95), bandA * brush);
					base = mix3(base, rimC, bandB * brush);
					break;
				}
				case 'crackle': {
					const wx = px + fbm(px * 9, py * 9, seed + 41, 3) * 0.07;
					const wy = py + fbm(px * 9, py * 9, seed + 43, 3) * 0.07;
					const big = voronoiEdge(wx * 7, wy * 7, seed + 45);
					const fine = voronoiEdge(wx * 19, wy * 19, seed + 47);
					const line =
						(1 - smooth(0.0, 0.035, big)) * clamp(fbm(px * 6, py * 6, seed + 48, 2) + 0.8) +
						(1 - smooth(0.0, 0.045, fine)) * 0.45 * clamp(fbm(px * 4, py * 4, seed + 49, 2) + 0.4);
					base = mix3(base, scale3(accent, 0.78), clamp(line) * 0.55);
					break;
				}
				case 'terracotta': {
					// Raw clay: sandy grain and grog, a satin slip in the well.
					const grain = valueNoise(px * 260, py * 260, seed + 51) * 0.06;
					const grog = hash2(x >> 2, y >> 2, seed + 53) > 0.985 ? -0.12 : 0;
					const slip = 1 - smooth(w + 0.02, wallEnd, e);
					base = mix3(glaze, accent, slip * 0.65 + mottle * 0.15);
					base = scale3(base, 1 + grain + grog + mottle * 0.05);
					rough = mix(0.85, 0.5, slip);
					spec = mix(0.06, 0.2, slip);
					break;
				}
				case 'celadon': {
					// Translucent glaze: deeper and greener where it runs thick.
					const thick = clamp(pool * 1.6 + smooth(w - 0.02, w + 0.06, e) * 0.3);
					base = mix3(base, scale3(mix3(accent, rimC, 0.5), 0.8), thick * 0.55);
					break;
				}
				case 'ink': {
					// Tenmoku: breaks to rust where the glaze runs thin over the lip.
					base = mix3(base, hex('#6E4B32'), edgeBand * 0.55);
					break;
				}
			}

			// Iron specks bleeding through the glaze.
			if (plate.finish === 'speckled' || plate.speckle) {
				const density = plate.finish === 'speckled' ? 0.035 : 0.012;
				const cell = 0.012;
				const cx = Math.floor(px / cell);
				const cy = Math.floor(py / cell);
				for (let j = -1; j <= 1; j++)
					for (let k = -1; k <= 1; k++) {
						const hx = cx + k;
						const hy = cy + j;
						if (hash2(hx, hy, seed + 61) > density) continue;
						const sx = (hx + hash2(hx, hy, seed + 62)) * cell;
						const sy = (hy + hash2(hx, hy, seed + 63)) * cell;
						const size = (0.0012 + hash2(hx, hy, seed + 64) ** 3 * 0.004) * (0.8 + mottle * 0.3);
						const d = Math.hypot(px - sx, py - sy);
						const core = 1 - smooth(size * 0.6, size, d);
						const halo = (1 - smooth(size, size * 2.4, d)) * 0.25;
						const ink = plate.finish === 'ink';
						base = mix3(
							base,
							ink ? speck : scale3(speck, 0.9),
							clamp(core + halo) * (ink ? 0.6 : 0.85)
						);
					}
			}

			// The lip: glaze thins over the edge and the clay body shows through.
			if (plate.finish !== 'rimmed' && plate.finish !== 'ink')
				base = mix3(base, mix3(rimC, base, 0.25), edgeBand * (0.75 + wobble * 10));

			let metal = 0;
			if (plate.pattern) {
				const painted = decorate(plate, {
					px,
					py,
					e,
					ang: angle,
					band,
					seed,
					P,
					P2,
					rimC,
					base,
					mottle,
					edgeBand
				});
				base = painted.base;
				metal = painted.metal;
			}

			// Lighting.
			const ndl = n[0] * KEY[0] + n[1] * KEY[1] + n[2] * KEY[2];
			const ndf = Math.max(0, n[0] * FILL[0] + n[1] * FILL[1] + n[2] * FILL[2]);
			const wrap = clamp((ndl + 0.2) / 1.2);
			const ao = clamp(1 - cavity * 6 - crease * 18, 0.35, 1);
			const sh = mix(0.28, 1, shadow[i]);
			const diffuse = wrap * 0.82 * sh + ndf * 0.12 + 0.36 * ao;

			// Glaze reflection: the softbox mirrored in the surface, Schlick fresnel.
			const r = [2 * n[2] * n[0], 2 * n[2] * n[1], 2 * n[2] * n[2] - 1];
			const fres = 0.04 + 0.96 * Math.pow(1 - n[2], 5);
			const refl = softbox(r, rough) * spec * (fres * 6 + 0.12) * mix(0.5, 1, shadow[i]) * ao;

			// Gold leaf: a dim, coloured diffuse and a sharp, coloured reflection.
			const goldRefl = metal > 0 ? softbox(r, 0.2) * mix(0.5, 1, shadow[i]) * ao : 0;

			for (let c = 0; c < 3; c++) {
				let v = base[c] * diffuse * ao + refl;
				if (metal > 0) v = mix(v, base[c] * (diffuse * ao * 0.55 + goldRefl * 0.9 + 0.12), metal);
				// Gentle highlight shoulder, like a well-exposed studio frame, rolling
				// off smoothly so white glazes keep their highlight detail.
				const t = (v / (1 + v * 0.18)) * 1.12;
				rgba[o + c] = t < 0.82 ? t : 0.82 + 0.18 * (1 - Math.exp(-(t - 0.82) / 0.18));
			}
			// Antialiased lip over the ground shadow (premultiplied).
			for (let c = 0; c < 3; c++) rgba[o + c] = rgba[o + c] * cover;
			if (cover < 1) {
				const g = [0.07, 0.05, 0.035];
				for (let c = 0; c < 3; c++) rgba[o + c] += g[c] * groundA * (1 - cover);
			}
			rgba[o + 3] = cover + groundA * (1 - cover);
		}

	// 5. Downsample (premultiplied box filter), un-premultiply, encode sRGB.
	const out = Buffer.alloc(SIZE * SIZE * 4);
	for (let y = 0; y < SIZE; y++)
		for (let x = 0; x < SIZE; x++) {
			const acc = [0, 0, 0, 0];
			for (let j = 0; j < SS; j++)
				for (let k = 0; k < SS; k++) {
					const o = ((y * SS + j) * N + x * SS + k) * 4;
					for (let c = 0; c < 4; c++) acc[c] += rgba[o + c];
				}
			const a = acc[3] / (SS * SS);
			const o = (y * SIZE + x) * 4;
			for (let c = 0; c < 3; c++) {
				const lin = a > 0 ? acc[c] / (SS * SS) / a : 0;
				out[o + c] = Math.round(clamp(toSrgb(clamp(lin))) * 255);
			}
			out[o + 3] = Math.round(clamp(a) * 255);
		}
	return out;
}

const only = new Set(process.argv.slice(2));
let total = 0;
for (const plate of PLATES) {
	if (only.size && !only.has(plate.id)) continue;
	for (const shape of PLATE_SHAPES) {
		const pixels = render(plate, shape);
		const file = join(OUT, plate.id, `${shape}.webp`);
		mkdirSync(dirname(file), { recursive: true });
		const webp = await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } })
			.webp({ quality: 80, alphaQuality: 80, effort: 6, smartSubsample: true })
			.toBuffer();
		writeFileSync(file, webp);
		total += webp.length;
		console.log(`${plate.id}/${shape}.webp  ${(webp.length / 1024).toFixed(1)} KB`);
	}
}
console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB`);
