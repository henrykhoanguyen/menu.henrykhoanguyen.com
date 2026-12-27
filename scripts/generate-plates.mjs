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
// Run: node scripts/generate-plates.mjs [plate-id ...] [--shapes=bowl,cup]   (needs sharp)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PLATES, PLATE_SHAPES, VESSEL_MOUTH, WELL_RATIO, plateExtent } from '../src/lib/plates.ts';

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
	const wallEnd = w + Math.min(0.11, (1 - w) * 0.45);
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
function reliefHeight(plate, band, e, ang, px, py, seed, C = (v) => v) {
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
		const { lx } = cell(ang, C(e), repeats(C(at), br * 2.3));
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
	// The radius that sets how far apart motifs sit at extent e: e itself on a
	// plate, the wall's radius on a bowl or cup.
	const C = c.circ ?? ((v) => v);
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
			const { k, lx } = cell(ang, C(e), repeats(C(rm), hh * 2.1));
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
			const n = repeats(C(0.8), 0.034);
			const t =
				(ang / (2 * Math.PI)) * n +
				fbm(e * 6 + Math.cos(ang) * 3, Math.sin(ang) * 3, seed + 81, 2) * 0.12;
			const k = Math.round(t);
			const lx = ((t - k) * 2 * Math.PI * C(e)) / n;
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
			const { k, lx } = cell(ang, C(e), repeats(C(rm), hh * 2));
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
			const n = repeats(C(rm), hh * 2);
			const { k, lx } = cell(ang, C(e), n);
			const u = lx / ((Math.PI * C(e)) / n);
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
			const n = repeats(C(at), rad * 2.9);
			const { k, lx } = cell(ang, C(e), n);
			const jit = (hash2(k, 1, seed + 121) - 0.5) * 0.012;
			const d =
				Math.hypot(lx, e - at - jit) -
				rad * (0.95 + 0.1 * hash2(k, 2, seed + 121)) +
				fbm(px * 30, py * 30, seed + 123, 2) * 0.006;
			// Paint pools at the dot's edge and reads deeper there.
			const edge = 1 - smooth(0, 0.014, -d);
			paint(mix3(P, scale3(P, 0.72), edge * 0.6), fill(d));
			const { lx: lx2 } = cell(ang, C(e), n, 0.5);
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
			const slope = (A * n * Math.sin(n * ang)) / C(e);
			const line = Math.abs(e - eL + wob) / Math.sqrt(1 + slope * slope) - 0.01;
			const { lx } = cell(ang, C(e), n, 0.5);
			const loop = Math.abs(Math.hypot(lx, e - (rc - A - lr + 0.004)) - lr + wob) - 0.0095;
			paint(P, fill(Math.min(line, loop)));
			const { lx: lx2 } = cell(ang, C(e), n);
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
				const dx = ((t - pos) * 2 * Math.PI * C(e)) / m;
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

/** A plate's colours and glaze, resolved once per render. */
function paletteOf(plate) {
	const fin = FINISH[plate.finish];
	return {
		seed: seedOf(plate.id),
		fin,
		glaze: hex(plate.glaze),
		rimC: hex(plate.rim),
		accent: hex(plate.accent),
		speck: plate.speckle ? hex(plate.speckle) : hex(plate.rim),
		P: hex(plate.paint ?? plate.rim),
		P2: hex(plate.paint2 ?? plate.accent),
		glossy: fin.spec > 0.5
	};
}

/**
 * The glazed surface at one point: albedo, roughness, reflectance and how
 * much is gold leaf. `s` places the point: plate-plane coordinates px/py,
 * extent e (1 at the lip), its angle, pixel x/y, how much glaze pools there,
 * the terracotta slip and celadon thickening, and the decoration band.
 * Bowls and cups add `circ` (see decorate), `raw` (bare clay at the foot)
 * and `pattern: false` where the decoration stops.
 */
function paintSurface(plate, pal, s) {
	const { seed, fin, glaze, rimC, accent, speck, P, P2 } = pal;
	const { px, py, e, angle, x, y, pool, band } = s;
	const { wallEnd } = band;

	// Albedo: the glaze, varied the way a hand-dipped glaze varies.
	const mottle = fbm(px * 5, py * 5, seed + 21, 4);
	let base = mix3(glaze, accent, clamp(0.3 + mottle * 0.5) * 0.22);
	base = scale3(base, 1 + fbm(px * 22, py * 22, seed + 23, 3) * 0.02);
	// Thick glaze pools in the hollows and reads deeper.
	base = mix3(base, scale3(accent, 0.86), pool * 0.35);

	let rough = fin.rough;
	let spec = fin.spec;
	const edgeBand = smooth(0.968, 0.995, e);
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
			const slip = s.slip;
			base = mix3(glaze, accent, slip * 0.65 + mottle * 0.15);
			base = scale3(base, 1 + grain + grog + mottle * 0.05);
			rough = mix(0.85, 0.5, slip);
			spec = mix(0.06, 0.2, slip);
			break;
		}
		case 'celadon': {
			// Translucent glaze: deeper and greener where it runs thick.
			const thick = clamp(pool * 1.6 + s.wellEdge * 0.3);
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

	// Unglazed clay at a bowl or cup's foot.
	if (s.raw) {
		const clay = plate.finish === 'terracotta' ? glaze : mix3(rimC, hex('#CDB89C'), 0.55);
		const grain = valueNoise(px * 260, py * 260, seed + 51) * 0.07;
		base = mix3(base, scale3(clay, 1 + grain + mottle * 0.06), s.raw);
		rough = mix(rough, 0.85, s.raw);
		spec = mix(spec, 0.05, s.raw);
	}

	let metal = 0;
	if (plate.pattern && s.pattern !== false) {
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
			edgeBand,
			circ: s.circ
		});
		base = painted.base;
		metal = painted.metal;
	}
	return { base, rough, spec, metal };
}

function render(plate, shape) {
	if (VESSEL_MOUTH[shape]) return renderVessel(plate, shape);
	const pal = paletteOf(plate);
	const { seed, glossy } = pal;
	const band = bandOf(shape);
	const { w, wallEnd } = band;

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
	const maxDist = 0.22;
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

			const { base, rough, spec, metal } = paintSurface(plate, pal, {
				px,
				py,
				e,
				angle: Math.atan2(py, px),
				x,
				y,
				pool: clamp(cavity * 22 + crease * 40),
				slip: 1 - smooth(w + 0.02, wallEnd, e),
				wellEdge: smooth(w - 0.02, w + 0.06, e),
				band
			});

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

	return downsample(rgba);
}

/** Box-filters the supersampled premultiplied image down, un-premultiplies, encodes sRGB. */
function downsample(rgba) {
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

// --- Vessels: bowls and cups from three-quarters --------------------------------
//
// A bowl or cup is a solid of revolution, its profile turned on the wheel
// (plus a pulled handle on a cup), traced as a signed distance field and
// photographed from above the table at the elevation VESSEL_MOUTH sets, so
// the mouth lands exactly where CeramicPlate lays the food. World units are
// viewBox units: x to the right, y up from the table, z towards the camera.
// Patterns wrap the outside wall the way a decorator paints a bowl on the
// wheel, at the same scale as on the plates; the foot is left as bare clay.

const FOOT = 0;
const WALL = 1;
const LIP = 2;
const INNER = 3;
const HANDLE = 4;
/** World units per plate radius, so motifs keep the plates' size on a bowl. */
const VU = 46;
const VPX = 100 / N;
// The softbox up to the left and a touch behind, a fill card by the camera on
// the right, and a lit tabletop that the outside wall mirrors.
const KEY_W = norm([-0.56, 0.8, -0.1]);
const FILL_W = norm([0.45, 0.35, 0.82]);
// A white reflector card standing low on the table, left of the camera.
const STRIP_W = norm([-0.66, -0.42, 0.5]);
// The table shadow is cast as if from higher up, so it stays tucked under
// the pot like the plates' shadows instead of running off the frame.
const SHADOW_W = norm([-0.36, 0.92, -0.14]);

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Sign-preserving power, for superellipse curves. */
const spow = (v, p) => Math.sign(v) * Math.pow(Math.abs(v), p);

function arc(cx, cy, rad, a0, a1, n) {
	return Array.from({ length: n + 1 }, (_, i) => {
		const a = a0 + ((a1 - a0) * i) / n;
		return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
	});
}

/**
 * The thrown form: its profile, walking from the axis under the foot, out
 * and up the outside wall, over the lip and down the inside to the axis.
 * Each point is [r, y, part].
 */
function vesselForm(shape) {
	const { rx, lip: t } = VESSEL_MOUTH[shape];
	const ro = rx + t;
	const pts = [];
	const add = (list, part) => {
		for (const [r, y] of list) {
			const last = pts[pts.length - 1];
			if (!last || Math.hypot(last[0] - r, last[1] - y) > 1e-4) pts.push([r, y, part]);
		}
	};
	if (shape === 'bowl') {
		// A deep rice bowl: a short foot ring, a wall swelling out and up to an
		// upright rim, and a rounded well.
		const H = 38;
		const rf = 24;
		const hf = 4.5;
		const floor = 8;
		add(
			[
				[0, 2.4],
				[rf - 3.2, 2.4],
				[rf - 2.6, 0.35],
				[rf - 2.25, 0]
			],
			FOOT
		);
		add(arc(rf - 1.1, 0.6, 0.6, -Math.PI / 2, 0, 6), FOOT);
		add([[rf, hf]], FOOT);
		// The wall climbs from the foot and rounds up to an upright rim, never
		// swelling past the camera's line of sight over the foot ring, so the
		// ring still shows beneath the belly.
		const rw = rf + 0.2;
		add(
			Array.from({ length: 161 }, (_, i) => {
				const u = i / 160;
				return [rw + (ro - rw) * (1 - Math.pow(1 - u, 2.2)), hf + (H - hf) * u];
			}),
			WALL
		);
		add(arc(rx + t / 2, H, t / 2, 0, Math.PI, 24), LIP);
		add(
			Array.from({ length: 161 }, (_, i) => {
				const b = ((1 - i / 160) * Math.PI) / 2;
				return [rx * Math.sin(b), H - (H - floor) * Math.cos(b)];
			}),
			INNER
		);
		return { pts, H, top: H + t / 2, handle: null, r0: 0.45, rMax: ro };
	}
	// A café cup: a rounded heel, a gently flaring wall, a pulled handle.
	const H = 40;
	const rf = 21.5;
	const floor = 4.2;
	const heel = (u) => Math.pow(Math.sin((u * Math.PI) / 2), 0.55);
	const outer = (y) => rf - 1.5 + (ro - rf + 1.5) * heel(clamp(y / H));
	add(
		[
			[0, 1],
			[rf - 4.5, 1],
			[rf - 4, 0.2],
			[rf - 3.6, 0]
		],
		FOOT
	);
	add(
		Array.from({ length: 201 }, (_, i) => {
			const u = (i / 200) ** 2;
			return [outer(u * H), u * H];
		}),
		WALL
	);
	add(arc(rx + t / 2, H, t / 2, 0, Math.PI, 24), LIP);
	const innerAt = (u) => rf - 3.8 + (rx - rf + 3.8) * heel(u);
	add(
		Array.from({ length: 201 }, (_, i) => {
			const u = (1 - i / 200) ** 2;
			return [innerAt(u), floor + (H - floor) * u];
		}),
		INNER
	);
	add([[0, floor]], INNER);
	// The bare foot: the bottom couple of units of the outside wall.
	for (const p of pts) if (p[2] === WALL && p[1] < 2) p[2] = FOOT;

	// The handle's centre line, in the plane z = 0 on the right, running from
	// inside the wall at the top, out round the ear, and back in at the bottom.
	const yt = 31.5;
	const yb = 10.5;
	const yc = (yt + yb) / 2;
	const curve = Array.from({ length: 181 }, (_, i) => {
		const a = Math.PI / 2 - (Math.PI * i) / 180;
		const y = yc + ((yt - yb) / 2) * spow(Math.sin(a), 0.85);
		// The ear swells a little more at the top, where the thumb rests.
		const reach = 12.5 * Math.pow(Math.max(0, Math.cos(a)), 0.62) * (1 + 0.1 * Math.sin(a));
		return [outer(y) - 0.4 + reach, y];
	});
	return {
		pts,
		H,
		top: H + t / 2,
		handle: { curve, a: 1.6, b: 2.8 },
		r0: 0.45,
		rMax: ro
	};
}

const SCENES = new Map();

/**
 * Traces a vessel once per shape: what each pixel sees (position, normal,
 * which part, where on the profile), its soft shadow and occlusion, and the
 * shadow it casts on the table. Every plate in that shape shades from this.
 */
function vesselScene(shape) {
	if (SCENES.has(shape)) return SCENES.get(shape);
	const m = VESSEL_MOUTH[shape];
	const form = vesselForm(shape);
	const sinT = m.ry / m.rx;
	const cosT = Math.sqrt(1 - sinT * sinT);
	// Where the axis meets the table on screen: the mouth sits H above it.
	const ybase = m.cy + form.H * cosT;
	const F = [0, -sinT, -cosT];
	const V = [0, sinT, cosT];

	// Profile segments, with face and vertex normals and arc length.
	const P = form.pts;
	const S = P.length - 1;
	const ax = new Float64Array(S);
	const ay = new Float64Array(S);
	const dx = new Float64Array(S);
	const dy = new Float64Array(S);
	const len2 = new Float64Array(S);
	const fnx = new Float64Array(S);
	const fny = new Float64Array(S);
	const s0 = new Float64Array(S + 1);
	for (let k = 0; k < S; k++) {
		ax[k] = P[k][0];
		ay[k] = P[k][1];
		dx[k] = P[k + 1][0] - P[k][0];
		dy[k] = P[k + 1][1] - P[k][1];
		len2[k] = dx[k] * dx[k] + dy[k] * dy[k];
		const l = Math.sqrt(len2[k]);
		// Walking the profile, the solid is on the left: the outward normal is on the right.
		fnx[k] = dy[k] / l;
		fny[k] = -dx[k] / l;
		s0[k + 1] = s0[k] + l;
	}
	const vnx = new Float64Array(S + 1);
	const vny = new Float64Array(S + 1);
	for (let k = 0; k <= S; k++) {
		const a = Math.max(0, k - 1);
		const b = Math.min(S - 1, k);
		const l = Math.hypot(fnx[a] + fnx[b], fny[a] + fny[b]);
		vnx[k] = (fnx[a] + fnx[b]) / l;
		vny[k] = (fny[a] + fny[b]) / l;
	}
	let crest = 0;
	for (let k = 0; k <= S; k++) if (P[k][2] === LIP && P[k][1] > P[crest][1]) crest = k;
	const sCrest = s0[crest];

	/** Exact signed distance to the profile at (r, y), and where on it. */
	function closest(r, y) {
		let best = Infinity;
		let bk = 0;
		let bt = 0;
		for (let k = 0; k < S; k++) {
			const qx = r - ax[k];
			const qy = y - ay[k];
			const t = clamp((qx * dx[k] + qy * dy[k]) / len2[k]);
			const ex = qx - dx[k] * t;
			const ey = qy - dy[k] * t;
			const d2 = ex * ex + ey * ey;
			if (d2 < best) {
				best = d2;
				bk = k;
				bt = t;
			}
		}
		const cx = ax[bk] + dx[bk] * bt;
		const cy = ay[bk] + dy[bk] * bt;
		// Sign from the face normal, or the vertex pseudo-normal at an end.
		const sx = bt <= 0 ? vnx[bk] : bt >= 1 ? vnx[bk + 1] : fnx[bk];
		const sy = bt <= 0 ? vny[bk] : bt >= 1 ? vny[bk + 1] : fny[bk];
		const d = Math.sqrt(best);
		const sign = (r - cx) * sx + (y - cy) * sy < 0 ? -1 : 1;
		// Smooth shading: vertex normals blended along the segment.
		const nx = mix(vnx[bk], vnx[bk + 1], bt);
		const ny = mix(vny[bk], vny[bk + 1], bt);
		const nl = Math.hypot(nx, ny);
		return { d: d * sign, k: bk, s: s0[bk] + Math.sqrt(len2[bk]) * bt, nr: nx / nl, ny: ny / nl };
	}

	// The profile's distance field on a grid, for fast marching.
	const G = 0.06;
	const r1 = form.rMax + 3;
	const y0 = -2;
	const y1 = form.top + 3;
	const gw = Math.ceil(r1 / G) + 1;
	const gh = Math.ceil((y1 - y0) / G) + 1;
	const grid = new Float32Array(gw * gh);
	for (let j = 0; j < gh; j++)
		for (let i = 0; i < gw; i++) grid[j * gw + i] = closest(i * G, y0 + j * G).d;

	function sdBody(x, y, z) {
		const r = Math.hypot(x, z);
		const rc = Math.min(r, r1);
		const yc = clamp(y, y0, y1);
		const fx = rc / G;
		const fy = (yc - y0) / G;
		const i = Math.min(Math.floor(fx), gw - 2);
		const j = Math.min(Math.floor(fy), gh - 2);
		const u = fx - i;
		const v = fy - j;
		const o = j * gw + i;
		const d = mix(mix(grid[o], grid[o + 1], u), mix(grid[o + gw], grid[o + gw + 1], u), v);
		// Beyond the grid the pot is at least as far again: continuous at its edge.
		return d + Math.hypot(r - rc, y - yc);
	}

	// The handle: an elliptical strap swept along its centre line, filleted
	// into the wall over K_BLEND units.
	const K_BLEND = 1.3;
	const hd = form.handle;
	let hb = null;
	if (hd) {
		const xs = hd.curve.map((p) => p[0]);
		const ys = hd.curve.map((p) => p[1]);
		hb = {
			x0: Math.min(...xs) - hd.a,
			x1: Math.max(...xs) + hd.a,
			y0: Math.min(...ys) - hd.a,
			y1: Math.max(...ys) + hd.a
		};
	}
	const hlen = hd ? hd.curve.length - 1 : 0;
	function handleAt(x, y, z) {
		// Outside its box, the box's distance is a safe underestimate.
		const out = Math.max(hb.x0 - x, x - hb.x1, hb.y0 - y, y - hb.y1, Math.abs(z) - hd.b);
		// (Past the blend's reach, so the fillet never sees this estimate.)
		if (out > K_BLEND + 0.5) return { d: out };
		let best = Infinity;
		let bk = 0;
		let bt = 0;
		const c = hd.curve;
		for (let k = 0; k < hlen; k++) {
			const ex0 = c[k + 1][0] - c[k][0];
			const ey0 = c[k + 1][1] - c[k][1];
			const qx = x - c[k][0];
			const qy = y - c[k][1];
			const t = clamp((qx * ex0 + qy * ey0) / (ex0 * ex0 + ey0 * ey0));
			const d2 = (qx - ex0 * t) ** 2 + (qy - ey0 * t) ** 2;
			if (d2 < best) {
				best = d2;
				bk = k;
				bt = t;
			}
		}
		const ox = x - mix(c[bk][0], c[bk + 1][0], bt);
		const oy = y - mix(c[bk][1], c[bk + 1][1], bt);
		const d = (Math.hypot(Math.sqrt(best) / hd.a, z / hd.b) - 1) * hd.a;
		return { d, k: bk + bt, ox, oy };
	}

	function sdScene(x, y, z) {
		const db = sdBody(x, y, z);
		if (!hd) return db;
		const dh = handleAt(x, y, z).d;
		const h = clamp(0.5 + (0.5 * (dh - db)) / K_BLEND);
		return mix(dh, db, h) - K_BLEND * h * (1 - h);
	}

	/** Exact distance and surface details at p, blending body and handle. */
	function surfaceAt(x, y, z) {
		const r = Math.hypot(x, z) || 1e-6;
		const c = closest(r, y);
		const nb = [(c.nr * x) / r, c.ny, (c.nr * z) / r];
		const body = { d: c.d, part: P[c.k][2], s: c.s, n: nb, r, k: c.k };
		if (!hd) return body;
		const hh = handleAt(x, y, z);
		if (hh.ox === undefined || hh.d > c.d + K_BLEND) return body;
		const h = clamp(0.5 + (0.5 * (hh.d - c.d)) / K_BLEND);
		const d = mix(hh.d, c.d, h) - K_BLEND * h * (1 - h);
		const nh = norm([hh.ox / hd.a ** 2, hh.oy / hd.a ** 2, z / hd.b ** 2]);
		const n = norm(mix3(nh, nb, h));
		if (h >= 0.5) return { ...body, d, n };
		return {
			d,
			part: HANDLE,
			s: hh.k,
			n,
			r,
			cross: Math.atan2(z / hd.b, Math.hypot(hh.ox, hh.oy) / hd.a)
		};
	}

	function softShadow(p, k, tmax, L = KEY_W) {
		let res = 1;
		let t = 0.15;
		for (let i = 0; i < 80 && t < tmax; i++) {
			const qy = p[1] + L[1] * t;
			if (qy > form.top + 1) break;
			const d = sdScene(p[0] + L[0] * t, qy, p[2] + L[2] * t);
			res = Math.min(res, (k * d) / t);
			if (res < 0.001) break;
			t += clamp(d, 0.06, 2.5);
		}
		res = clamp(res);
		return res * res * (3 - 2 * res);
	}

	// Trace.
	const cover = new Float32Array(N * N);
	const pos = new Float32Array(N * N * 3);
	const nrm = new Float32Array(N * N * 3);
	const tan = new Float32Array(N * N * 3);
	const part = new Uint8Array(N * N);
	const arcS = new Float32Array(N * N);
	const radius = new Float32Array(N * N);
	const cross = new Float32Array(N * N);
	const shadow = new Float32Array(N * N);
	const occl = new Float32Array(N * N);
	const groundA = new Float32Array(N * N);
	const D = 150;
	const xLo = m.cx - form.rMax - 1;
	const xHi = m.cx + (hb ? hb.x1 : form.rMax) + 1;
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = y * N + x;
			const X = (x + 0.5) * VPX;
			const Y = (y + 0.5) * VPX;
			const sx = X - m.cx;
			const su = ybase - Y;
			const O = [sx, su * cosT + D * sinT, -su * sinT + D * cosT];

			// The table under this pixel: the vessel's shadow and contact occlusion.
			const tg = O[1] / sinT;
			const g = [O[0], 0, O[2] + F[2] * tg];
			const edgeFade = smooth(0, N * 0.025, Math.min(x, y, N - 1 - x, N - 1 - y));
			const near = Math.max(0, sdScene(g[0], g[1], g[2]));
			// A big softbox: the shadow is mostly penumbra and fades as it falls away.
			const lit = softShadow(g, 2.6, 70, SHADOW_W);
			const contact = Math.exp(-near / 1.2);
			const fall = Math.exp(-near / 9);
			groundA[i] = clamp((1 - lit) * 0.3 * fall + contact * 0.3, 0, 0.5) * edgeFade;

			if (X < xLo || X > xHi) continue;
			let t = Math.max(0, (O[1] - form.top - 0.5) / sinT);
			let hit = false;
			let minD = Infinity;
			let minT = t;
			for (let step = 0; step < 220 && t < tg + 1; step++) {
				const d = sdScene(O[0], O[1] + F[1] * t, O[2] + F[2] * t);
				if (d < minD) {
					minD = d;
					minT = t;
				}
				if (d < 0.01) {
					hit = true;
					break;
				}
				t += d * 0.92;
			}
			const cov = hit ? 1 : clamp(0.5 - minD / VPX);
			if (cov <= 0) continue;
			if (!hit) t = minT;
			let p = [O[0], O[1] + F[1] * t, O[2] + F[2] * t];
			let sf = surfaceAt(p[0], p[1], p[2]);
			if (hit) {
				for (let it = 0; it < 2; it++) {
					t += sf.d;
					p = [O[0], O[1] + F[1] * t, O[2] + F[2] * t];
					sf = surfaceAt(p[0], p[1], p[2]);
				}
			} else {
				// A grazing miss at the silhouette: shade the nearest surface point.
				p = [p[0] - sf.n[0] * sf.d, p[1] - sf.n[1] * sf.d, p[2] - sf.n[2] * sf.d];
			}
			let n = sf.n;
			// Never shade a face turned away from the camera (silhouette fringe).
			if (dot3(n, V) < 0.02) n = norm([n[0] + V[0] * 0.05, n[1] + V[1] * 0.05, n[2] + V[2] * 0.05]);

			cover[i] = cov;
			pos.set(p, i * 3);
			nrm.set(n, i * 3);
			part[i] = sf.part;
			arcS[i] = sf.s;
			radius[i] = sf.r;
			if (sf.part === HANDLE) cross[i] = sf.cross;
			else {
				// The profile's direction of travel, turned to face this point.
				const k = sf.k;
				const l = Math.sqrt(len2[k]);
				const tr = dx[k] / l;
				tan.set([(tr * p[0]) / sf.r, dy[k] / l, (tr * p[2]) / sf.r], i * 3);
			}

			const q = [p[0] + n[0] * 0.12, p[1] + n[1] * 0.12, p[2] + n[2] * 0.12];
			shadow[i] = softShadow(q, 6, 90);
			// Ambient occlusion, counting the table as an occluder.
			let occ = 0;
			let w = 1;
			for (let a = 1; a <= 6; a++) {
				const hgt = 0.35 + a * a * 0.32;
				const sx2 = p[0] + n[0] * hgt;
				const sy2 = p[1] + n[1] * hgt;
				const sz2 = p[2] + n[2] * hgt;
				occ += (hgt - Math.min(sdScene(sx2, sy2, sz2), sy2)) * w;
				w *= 0.72;
			}
			occl[i] = clamp(1 - occ * 0.05, 0.45, 1);
		}

	// Extent: 1 at the lip's crest. Outside it falls by a plate radius per VU
	// down the wall; inside the well is a deep plate, 0 at the floor's centre.
	const sEnd = s0[S];
	const extentAt = (s) => (s <= sCrest ? 1 - (sCrest - s) / VU : (sEnd - s) / (sEnd - sCrest));
	// Extent to wall radius, each side.
	const sides = [[], []];
	for (let k = 0; k <= S; k++) {
		const outside = s0[k] <= sCrest;
		sides[outside ? 0 : 1].push([extentAt(s0[k]), P[k][0] / VU]);
	}
	for (const side of sides) side.sort((a, b) => a[0] - b[0]);
	const circOf = (side) => (e) => {
		if (e <= side[0][0]) return side[0][1];
		let lo = 0;
		let hi = side.length - 1;
		if (e >= side[hi][0]) return side[hi][1];
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (side[mid][0] <= e) lo = mid;
			else hi = mid;
		}
		const [ea, ra] = side[lo];
		const [eb, rb] = side[hi];
		return Math.max(0.02, mix(ra, rb, (e - ea) / Math.max(1e-6, eb - ea)));
	};
	let footS = 0;
	for (let k = 0; k <= S; k++)
		if (P[k][2] === FOOT && s0[k] < sCrest) footS = Math.max(footS, s0[k]);
	// Soften the stepped shadow march into a smooth penumbra.
	const ground = blur(groundA, Math.round(N * 0.004));
	const scene = {
		cover,
		pos,
		nrm,
		tan,
		part,
		arcS,
		radius,
		cross,
		shadow,
		occl,
		groundA: ground,
		sCrest,
		V,
		ePour: 1 - (sCrest - footS) / VU,
		extentAt,
		circOut: circOf(sides[0]),
		circIn: circOf(sides[1]),
		bandOut: { w: 0, wallEnd: 0.86, r0: form.r0 },
		bandIn: { w: 0, wallEnd: 0.86, r0: 0.93 },
		handleLen: hd ? hlen : 0
	};
	SCENES.set(shape, scene);
	return scene;
}

/** A large soft panel light seen along reflected ray r. */
function panel(r, D, hw, hh, rough) {
	const w = dot3(r, D);
	if (w <= 0.2) return 0;
	const ux = norm([D[2], 0, -D[0]]);
	const vy = [
		D[1] * ux[2] - D[2] * ux[1],
		D[2] * ux[0] - D[0] * ux[2],
		D[0] * ux[1] - D[1] * ux[0]
	];
	const px = dot3(r, ux) / w / hw;
	const py = dot3(r, vy) / w / hh;
	const d = Math.pow(px ** 4 + py ** 4, 0.25);
	const soft = 0.08 + rough * 0.9;
	return 1 - smooth(1 - soft, 1 + soft, d);
}

/** The studio reflected in a vessel's glaze along r. */
function studio(r, rough) {
	const key = panel(r, KEY_W, 0.42, 0.3, rough) * (1.6 - rough);
	const strip = panel(r, STRIP_W, 0.2, 0.55, rough) * (0.9 - rough * 0.5);
	const glow = Math.exp(-((1 - dot3(r, KEY_W)) / (0.12 + rough * 0.5))) * 0.35;
	const card = Math.max(0, dot3(r, FILL_W)) ** 6 * 0.3;
	// Below the horizon the glaze mirrors the lit tabletop, dimmer near the pot.
	const table = r[1] < 0 ? 0.06 + 0.14 * smooth(0, 0.5, -r[1]) : 0.06;
	return key + strip + glow + card + table;
}

/** Wraps patterns whose motifs suit an inside wall: rings at the lip, not borders. */
const INSIDE_SKIPS = new Set(['dots', 'loops']);
/** Patterns that cover the whole pot, handle included. */
const ALL_OVER = new Set(['spatter', 'kintsugi', 'nerikomi']);

function renderVessel(plate, shape) {
	const sc = vesselScene(shape);
	const pal = paletteOf(plate);
	const { seed, glossy } = pal;
	const terracotta = plate.finish === 'terracotta';
	const rgba = new Float32Array(N * N * 4);
	const ground = [0.07, 0.05, 0.035];

	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = y * N + x;
			const o = i * 4;
			const groundA = sc.groundA[i];
			const cover = sc.cover[i];
			if (cover <= 0) {
				rgba.set([ground[0] * groundA, ground[1] * groundA, ground[2] * groundA, groundA], o);
				continue;
			}
			const p = [sc.pos[i * 3], sc.pos[i * 3 + 1], sc.pos[i * 3 + 2]];
			let n = [sc.nrm[i * 3], sc.nrm[i * 3 + 1], sc.nrm[i * 3 + 2]];
			const part = sc.part[i];
			const ao = sc.occl[i];
			const lit = sc.shadow[i];

			let surf;
			if (part === HANDLE) {
				const along = sc.arcS[i] / sc.handleLen;
				const px = (along * 40) / VU;
				const py = (sc.cross[i] * 2.4) / VU + 5;
				surf = paintSurface(plate, pal, {
					px,
					py,
					e: 0.6,
					angle: along * 2,
					x,
					y,
					pool: clamp((1 - ao) * 1.4),
					slip: 0,
					wellEdge: 0.5,
					band: sc.bandOut,
					pattern: ALL_OVER.has(plate.pattern)
				});
				if (plate.pattern === 'gilt') {
					// A gilded handle: gold leaf, a little worn on the outer curve.
					const wear = clamp(fbm(px * 30, py * 30, seed + 151, 2) * 0.6 + 0.1);
					surf.base = mix3(pal.P, surf.base, wear * 0.25);
					surf.metal = 1 - wear * 0.25;
				}
			} else {
				const outside = sc.arcS[i] <= sc.sCrest;
				const e = sc.extentAt(sc.arcS[i]);
				const C = outside ? sc.circOut : sc.circIn;
				// Round the pot from the side we see, so the pattern's seam hides:
				// at the back of the outside wall, at the front of the inside.
				const angle = outside ? Math.atan2(p[0], p[2]) : Math.atan2(-p[0], -p[2]);
				const lateral = (r) => (angle * r) / VU;
				const at = (ee, aa) => [(aa * sc.radius[i]) / VU, outside ? 1 - ee : 4 + ee];
				const [px, py] = [lateral(sc.radius[i]), outside ? 1 - e : 4 + e];

				// Where the glaze stops above the bare foot, wavering as it was dipped.
				const pourLine = sc.ePour + 0.016 + fbm(angle * 4, 1.3, seed + 141, 3) * 0.008;
				const raw = outside ? 1 - smooth(pourLine - 0.003, pourLine + 0.003, e) : 0;
				const roll = outside ? (1 - smooth(0, 0.025, e - pourLine)) * (1 - raw) : 0;
				const floorPool = outside ? 0 : 1 - smooth(0.05, 0.4, e);
				const pool = clamp((1 - ao) * 1.3 + roll * 0.9 + floorPool * 0.5);

				// Relief, throwing rings and orange peel tilt the shading normal.
				const band = outside ? sc.bandOut : sc.bandIn;
				const hAt = (ee, aa) => {
					const [hx, hy] = at(ee, aa);
					const ringMask = outside ? 0.9 * (1 - smooth(0.96, 1, ee)) : 0.9;
					const phase = fbm(ee * 6, aa * 1.2, seed + 5, 2) * 2.2;
					let h = Math.sin(ee * 150 + phase + aa * 0.5) * 0.00022 * ringMask;
					h += fbm(hx * 90, hy * 90, seed + 11, 2) * (glossy ? 0.0005 : 0.0009);
					h += valueNoise(hx * 420, hy * 420, seed + 13) * (terracotta ? 0.00045 : 0.00012);
					h += roll * 0.0012;
					if (outside && part !== FOOT) h += reliefHeight(plate, band, ee, aa, hx, hy, seed, C);
					return h;
				};
				const de = 0.0015;
				const dhde = (hAt(e + de, angle) - hAt(e - de, angle)) / (2 * de);
				const da = de / Math.max(C(e), 0.05);
				const dhdl = (hAt(e, angle + da) - hAt(e, angle - da)) / (2 * de);
				const sgn = outside ? 1 : -1;
				const te = [sc.tan[i * 3] * sgn, sc.tan[i * 3 + 1] * sgn, sc.tan[i * 3 + 2] * sgn];
				const tl = [Math.cos(angle), 0, -Math.sin(angle)];
				n = norm([
					n[0] - dhde * te[0] - dhdl * tl[0],
					n[1] - dhde * te[1] - dhdl * tl[1],
					n[2] - dhde * te[2] - dhdl * tl[2]
				]);

				surf = paintSurface(plate, pal, {
					px,
					py,
					e,
					angle,
					x,
					y,
					pool,
					// A café mug is glazed inside and over the lip, bare outside.
					slip: outside ? smooth(0.975, 0.995, e) : 1,
					wellEdge: outside ? 0.4 : 0.8,
					band,
					circ: C,
					raw: part === FOOT ? Math.max(raw, 0.9) : raw,
					pattern: outside
						? part !== FOOT || plate.pattern === 'nerikomi'
						: !INSIDE_SKIPS.has(plate.pattern)
				});
			}
			const { base, rough, spec, metal } = surf;

			// Lighting: wrapped key in soft shadow, fill card, sky and table bounce.
			const ndl = dot3(n, KEY_W);
			const ndf = Math.max(0, dot3(n, FILL_W));
			const wrap = clamp((ndl + 0.2) / 1.2);
			const sh = mix(0.3, 1, lit);
			const sky = 0.5 + 0.5 * n[1];
			// Light bouncing up off the table warms the underside of the wall.
			const bounce = Math.max(0, -n[1]) * 0.18;
			const diffuse = wrap * 0.74 * sh + ndf * 0.22 + (0.2 + 0.18 * sky + bounce) * ao;

			const nv = Math.max(0, dot3(n, sc.V));
			const r = [2 * nv * n[0] - sc.V[0], 2 * nv * n[1] - sc.V[1], 2 * nv * n[2] - sc.V[2]];
			const fres = 0.04 + 0.96 * Math.pow(1 - nv, 5);
			const shine = mix(0.5, 1, lit) * ao;
			const refl = studio(r, rough) * spec * (fres * 3 + 0.1) * shine;
			const goldRefl = metal > 0 ? studio(r, 0.2) * shine : 0;

			for (let c = 0; c < 3; c++) {
				let v = base[c] * diffuse * ao + refl;
				if (metal > 0) v = mix(v, base[c] * (diffuse * ao * 0.55 + goldRefl * 0.9 + 0.12), metal);
				const tm = (v / (1 + v * 0.18)) * 1.12;
				rgba[o + c] = (tm < 0.82 ? tm : 0.82 + 0.18 * (1 - Math.exp(-(tm - 0.82) / 0.18))) * cover;
				rgba[o + c] += ground[c] * groundA * (1 - cover);
			}
			rgba[o + 3] = cover + groundA * (1 - cover);
		}
	return downsample(rgba);
}
const args = process.argv.slice(2);
const only = new Set(args.filter((a) => !a.startsWith('--')));
const shapesArg = args.find((a) => a.startsWith('--shapes='));
const shapes = shapesArg ? shapesArg.slice(9).split(',') : PLATE_SHAPES;
let total = 0;
for (const plate of PLATES) {
	if (only.size && !only.has(plate.id)) continue;
	for (const shape of shapes) {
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
