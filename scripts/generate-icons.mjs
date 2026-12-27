// Renders the Menu plate mark to PNG with no dependencies: a terracotta-rimmed
// ceramic plate on the Warm Ceramic background. Run: node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0xfb, 0xf7, 0xf0];
const RIM = [0xc8, 0x64, 0x46];
const PLATE = [0xff, 0xfd, 0xf9];
const WELL = [0xf1, 0xe8, 0xdc];
const SAGE = [0x7c, 0x90, 0x70];

// Concentric rings from the outside in, as fractions of the icon size. The
// outer radius stays inside the 40% maskable safe zone.
const RINGS = [
	[0.4, RIM],
	[0.35, PLATE],
	[0.24, WELL],
	[0.06, SAGE]
];

function colorAt(x, y, size) {
	const r = Math.hypot(x - size / 2, y - size / 2) / size;
	let color = BG;
	for (const [radius, c] of RINGS) if (r <= radius) color = c;
	return color;
}

function render(size) {
	const ss = 4;
	const raw = Buffer.alloc((size * 3 + 1) * size);
	for (let y = 0; y < size; y++) {
		const row = y * (size * 3 + 1);
		raw[row] = 0;
		for (let x = 0; x < size; x++) {
			const sum = [0, 0, 0];
			for (let sy = 0; sy < ss; sy++)
				for (let sx = 0; sx < ss; sx++) {
					const c = colorAt(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss, size);
					for (let i = 0; i < 3; i++) sum[i] += c[i];
				}
			for (let i = 0; i < 3; i++) raw[row + 1 + x * 3 + i] = Math.round(sum[i] / (ss * ss));
		}
	}
	return png(size, raw);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(buf) {
	let c = 0xffffffff;
	for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}

function png(size, raw) {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // truecolor RGB
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" fill="${hex(BG)}"/>
${RINGS.map(([r, c]) => `<circle cx="256" cy="256" r="${r * 512}" fill="${hex(c)}"/>`).join('\n')}
</svg>
`;

for (const [file, size] of [
	['icon-192.png', 192],
	['icon-512.png', 512],
	['apple-touch-icon.png', 180]
])
	writeFileSync(new URL(`../static/icons/${file}`, import.meta.url), render(size));
writeFileSync(new URL('../static/icons/icon-maskable.svg', import.meta.url), svg);
writeFileSync(new URL('../static/favicon.svg', import.meta.url), svg);
