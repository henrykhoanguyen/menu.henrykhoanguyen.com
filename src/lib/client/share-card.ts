// Draws the shareable PNG cards on a canvas, entirely on the device: a dish
// on its plate, or the household's menu as a grid of plates. Colours come
// from the chosen theme ($lib/theme) and the plate catalog ($lib/plates), so
// a card matches what the household sees in the app.
//
// Every render ends in canvas.toBlob('image/png'), so the result is always a
// real PNG: a missing or broken cover photo falls back to the glazed plate
// with the dish's initial.

import { dishInitial, cookStamp, dishCountLabel } from '$lib/menu';
import {
	WELL_RATIO,
	getPlate,
	isValidPlateShape,
	plateOutline,
	plateSpeckles,
	type PlateShape
} from '$lib/plates';
import {
	CARD_HEIGHT,
	CARD_WIDTH,
	MENU_CARD_LIMIT,
	selectMenuCardDishes,
	wrapLines
} from '$lib/share-card';
import { THEMES, type ThemeId, type ThemeTokens } from '$lib/theme';

const DISPLAY = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";
const SANS =
	"ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif";
const IMAGE_TIMEOUT_MS = 5000;

/** What the dish card shows. A full Dish fits. */
export type ShareDish = {
	id: string;
	name: string;
	label: string | null;
	plateStyle: string;
	plateShape: string;
	coverUrl: string | null;
	cookCount: number;
	lastCookedDate: string | null;
	tags: string[];
};

type Ctx = CanvasRenderingContext2D;
type Photo = CanvasImageSource & { width: number; height: number };

// --- Setup --------------------------------------------------------------------

function createCanvas(): { canvas: HTMLCanvasElement; ctx: Ctx } {
	const canvas = document.createElement('canvas');
	canvas.width = CARD_WIDTH;
	canvas.height = CARD_HEIGHT;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('This browser can’t draw share cards.');
	return { canvas, ctx };
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('The card could not be saved.'))),
			'image/png'
		);
	});
}

/** A same-origin photo as a drawable bitmap, or null if it can't be loaded in time. */
async function loadPhoto(url: string | null): Promise<Photo | null> {
	if (!url) return null;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
	try {
		const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
		if (!response.ok) return null;
		const blob = await response.blob();
		if (!blob.type.startsWith('image/')) return null;
		return await createImageBitmap(blob);
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

function setSpacing(ctx: Ctx, px: number) {
	// letterSpacing is newer than the rest of the canvas API; skip it where missing.
	if ('letterSpacing' in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

/** Theme ground plus the hairline card frame every card sits in. */
function drawGround(ctx: Ctx, t: ThemeTokens) {
	ctx.fillStyle = t.bg;
	ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
	roundRect(ctx, 48, 48, CARD_WIDTH - 96, CARD_HEIGHT - 96, 40);
	ctx.fillStyle = t.surface;
	ctx.fill();
	ctx.lineWidth = 2;
	ctx.strokeStyle = t.line;
	ctx.stroke();
}

/** The quiet wordmark along the bottom edge. */
function drawFooter(ctx: Ctx, t: ThemeTokens) {
	const y = CARD_HEIGHT - 118;
	ctx.strokeStyle = t.line;
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(CARD_WIDTH / 2 - 60, y - 44);
	ctx.lineTo(CARD_WIDTH / 2 + 60, y - 44);
	ctx.stroke();

	ctx.textAlign = 'center';
	ctx.textBaseline = 'alphabetic';
	ctx.fillStyle = t.accent;
	ctx.font = `400 44px ${DISPLAY}`;
	setSpacing(ctx, 1);
	ctx.fillText('Mynu', CARD_WIDTH / 2, y);
	ctx.fillStyle = t.muted;
	ctx.font = `500 20px ${SANS}`;
	setSpacing(ctx, 4);
	ctx.fillText('FROM OUR TABLE', CARD_WIDTH / 2, y + 34);
	setSpacing(ctx, 0);
}

function drawLines(ctx: Ctx, lines: string[], x: number, y: number, lineHeight: number): number {
	lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
	return y + Math.max(0, lines.length - 1) * lineHeight;
}

// --- Plate ----------------------------------------------------------------------

/**
 * The same plate CeramicPlate.svelte draws, on canvas: the plate's 100x100
 * geometry scaled into a `size` box centred on (cx, cy).
 */
function drawPlate(
	ctx: Ctx,
	dish: { name: string; plateStyle: string; plateShape: string },
	photo: Photo | null,
	cx: number,
	cy: number,
	size: number
) {
	const plate = getPlate(dish.plateStyle);
	const shape: PlateShape = isValidPlateShape(dish.plateShape) ? dish.plateShape : plate.shape;
	const R = 46;
	const wellR = R * WELL_RATIO[shape];
	const body = new Path2D(plateOutline(shape, R));
	const well = new Path2D(plateOutline(shape, wellR));

	ctx.save();
	ctx.translate(cx - size / 2, cy - size / 2);
	ctx.scale(size / 100, size / 100);

	// Pottery-on-linen shadow.
	ctx.save();
	ctx.translate(0, 2.2);
	ctx.globalAlpha = 0.12;
	ctx.fillStyle = '#2B241E';
	ctx.fill(body);
	ctx.restore();

	ctx.fillStyle = plate.glaze;
	ctx.fill(body);
	ctx.lineWidth = plate.finish === 'rimmed' ? 3.2 : 1.4;
	ctx.strokeStyle = plate.rim;
	ctx.stroke(body);

	if (plate.finish === 'striped') {
		ctx.lineWidth = 1.6;
		ctx.strokeStyle = plate.accent;
		ctx.stroke(new Path2D(plateOutline(shape, R - 4)));
		ctx.lineWidth = 0.6;
		ctx.strokeStyle = plate.rim;
		ctx.stroke(new Path2D(plateOutline(shape, R - 7)));
	}

	if (plate.finish === 'celadon') {
		const pool = ctx.createRadialGradient(50, 50, 0, 50, 50, wellR);
		pool.addColorStop(0, plate.glaze);
		pool.addColorStop(1, plate.accent);
		ctx.fillStyle = pool;
	} else ctx.fillStyle = plate.finish === 'terracotta' ? plate.accent : plate.glaze;
	ctx.fill(well);
	ctx.lineWidth = plate.finish === 'rimmed' ? 1.2 : 0.8;
	ctx.strokeStyle = plate.accent;
	ctx.stroke(well);

	// Depth: the well darkens slightly towards its edge.
	const depth = ctx.createRadialGradient(50, 47, 0, 50, 47, wellR * 1.1);
	depth.addColorStop(0, 'rgba(0,0,0,0)');
	depth.addColorStop(0.75, `rgba(0,0,0,${shape === 'bowl' ? 0.1 : 0.03})`);
	depth.addColorStop(1, `rgba(0,0,0,${shape === 'bowl' ? 0.22 : 0.08})`);
	ctx.fillStyle = depth;
	ctx.fill(well);

	if (plate.finish === 'speckled' || plate.speckle) {
		ctx.save();
		ctx.clip(body);
		ctx.globalAlpha = 0.7;
		ctx.fillStyle = plate.speckle ?? plate.rim;
		for (const f of plateSpeckles(plate.id, plate.finish === 'speckled' ? 34 : 14, R - 4)) {
			ctx.beginPath();
			ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}

	if (plate.finish === 'crackle') {
		ctx.save();
		ctx.clip(body);
		ctx.globalAlpha = 0.7;
		ctx.strokeStyle = plate.accent;
		ctx.lineWidth = 0.35;
		ctx.lineCap = 'round';
		const points = plateSpeckles(`${plate.id}-crackle`, 16, R - 6);
		points.forEach((p, i) => {
			const q = points[(i + 5) % points.length];
			ctx.beginPath();
			ctx.moveTo(p.x, p.y);
			ctx.lineTo((p.x + q.x) / 2 + (i % 2 ? 3 : -3), (p.y + q.y) / 2 + (i % 3 ? -2 : 2));
			ctx.lineTo((p.x + q.x * 2) / 3, (p.y + q.y * 2) / 3);
			ctx.stroke();
		});
		ctx.restore();
	}

	if (photo && photo.width > 0 && photo.height > 0) {
		// Cover-fit the photo into the well's square, clipped to the well.
		ctx.save();
		ctx.clip(well);
		const box = wellR * 2;
		const scale = Math.max(box / photo.width, box / photo.height);
		const w = photo.width * scale;
		const h = photo.height * scale;
		ctx.drawImage(photo, 50 - w / 2, 50 - h / 2, w, h);
		ctx.restore();
		ctx.lineWidth = 0.8;
		ctx.strokeStyle = plate.accent;
		ctx.stroke(well);
	} else {
		const initial = dishInitial(dish.name);
		if (initial) {
			ctx.save();
			ctx.globalAlpha = 0.7;
			ctx.fillStyle = plate.rim;
			ctx.font = `400 30px ${DISPLAY}`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(initial, 50, 52);
			ctx.restore();
		}
	}

	// Glaze sheen.
	ctx.save();
	ctx.clip(body);
	ctx.globalAlpha = plate.finish === 'matte' || plate.finish === 'terracotta' ? 0.08 : 0.18;
	ctx.fillStyle = '#FFFFFF';
	ctx.beginPath();
	ctx.ellipse(36, 30, 16, 8, (-30 * Math.PI) / 180, 0, Math.PI * 2);
	ctx.fill();
	ctx.restore();

	ctx.restore();
}

// --- Cards ----------------------------------------------------------------------

/** A 1080x1350 PNG of one dish on its plate. */
export async function renderDishCardPng(dish: ShareDish, themeId: ThemeId): Promise<Blob> {
	const t = THEMES[themeId].tokens;
	const { canvas, ctx } = createCanvas();
	const photo = await loadPhoto(dish.coverUrl);
	const cx = CARD_WIDTH / 2;

	drawGround(ctx, t);
	drawPlate(ctx, dish, photo, cx, 430, 600);

	ctx.textAlign = 'center';
	ctx.textBaseline = 'alphabetic';
	let y = 800;
	if (dish.label) {
		ctx.fillStyle = t.muted;
		ctx.font = `500 24px ${SANS}`;
		setSpacing(ctx, 5);
		ctx.fillText(wrapLines(dish.label.toUpperCase(), 32, 1)[0] ?? '', cx, y);
		setSpacing(ctx, 0);
	}

	const title = wrapLines(dish.name, 20, 2);
	ctx.fillStyle = t.ink;
	ctx.font = `400 ${title.length > 1 ? 72 : 84}px ${DISPLAY}`;
	y = drawLines(ctx, title, cx, y + 96, title.length > 1 ? 84 : 96);

	ctx.fillStyle = t.muted;
	ctx.font = `400 30px ${SANS}`;
	y += 64;
	ctx.fillText(cookStamp(dish.cookCount, dish.lastCookedDate), cx, y);

	const tags = dish.tags.slice(0, 5).map((tag) => wrapLines(tag, 18, 1)[0] ?? tag);
	if (tags.length) drawTags(ctx, t, tags, cx, y + 44);

	drawFooter(ctx, t);
	if (photo && 'close' in photo) (photo as ImageBitmap).close();
	return toPng(canvas);
}

/** Sage pills, centred, wrapping onto a second row if needed. */
function drawTags(ctx: Ctx, t: ThemeTokens, tags: string[], cx: number, top: number) {
	ctx.font = `400 26px ${SANS}`;
	const padX = 22;
	const gap = 14;
	const height = 52;
	const maxWidth = CARD_WIDTH - 220;
	const widths = tags.map((tag) => ctx.measureText(tag).width + padX * 2);

	const rows: number[][] = [[]];
	let rowWidth = 0;
	widths.forEach((w, i) => {
		const row = rows[rows.length - 1];
		if (row.length && rowWidth + gap + w > maxWidth) {
			rows.push([i]);
			rowWidth = w;
		} else {
			row.push(i);
			rowWidth += (row.length > 1 ? gap : 0) + w;
		}
	});

	// Stay clear of the footer rule: drop a second row that wouldn't fit.
	const fits = Math.max(1, Math.floor((CARD_HEIGHT - 175 - top + gap) / (height + gap)));
	rows.slice(0, Math.min(2, fits)).forEach((row, r) => {
		const total = row.reduce((sum, i) => sum + widths[i], 0) + gap * (row.length - 1);
		let x = cx - total / 2;
		const y = top + r * (height + gap);
		for (const i of row) {
			roundRect(ctx, x, y, widths[i], height, height / 2);
			ctx.save();
			ctx.globalAlpha = 0.18;
			ctx.fillStyle = t.sage;
			ctx.fill();
			ctx.restore();
			ctx.fillStyle = t.ink;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(tags[i], x + widths[i] / 2, y + height / 2 + 1);
			x += widths[i] + gap;
		}
	});
	ctx.textBaseline = 'alphabetic';
}

/** What the menu card needs from each dish. A full Dish fits. */
export type ShareMenuDish = {
	id: string;
	name: string;
	plateStyle: string;
	plateShape: string;
	coverUrl: string | null;
	cookCount: number;
	lastCookedDate: string | null;
};

/** A 1080x1350 PNG of the household's menu: up to six dishes on their plates. */
export async function renderMenuCardPng(
	dishes: readonly ShareMenuDish[],
	householdName: string,
	themeId: ThemeId
): Promise<Blob> {
	const t = THEMES[themeId].tokens;
	const { canvas, ctx } = createCanvas();
	const picked = selectMenuCardDishes(dishes, MENU_CARD_LIMIT);
	const photos = await Promise.all(picked.map((dish) => loadPhoto(dish.coverUrl)));
	const cx = CARD_WIDTH / 2;

	drawGround(ctx, t);

	ctx.textAlign = 'center';
	ctx.textBaseline = 'alphabetic';
	ctx.fillStyle = t.muted;
	ctx.font = `500 24px ${SANS}`;
	setSpacing(ctx, 5);
	ctx.fillText('OUR MENU', cx, 170);
	setSpacing(ctx, 0);

	const title = wrapLines(householdName.trim() || 'Our kitchen', 22, 1);
	ctx.fillStyle = t.ink;
	ctx.font = `400 76px ${DISPLAY}`;
	ctx.fillText(title[0] ?? '', cx, 258);

	ctx.fillStyle = t.muted;
	ctx.font = `400 30px ${SANS}`;
	ctx.fillText(dishCountLabel(dishes.length), cx, 314);

	// Three plates a row, two rows; short rows are centred.
	const cols = 3;
	const cellW = 300;
	const plateSize = 230;
	const rowTops = [380, 780];
	for (let row = 0; row * cols < picked.length && row < 2; row++) {
		const items = picked.slice(row * cols, row * cols + cols);
		const startX = cx - (items.length * cellW) / 2;
		items.forEach((dish, i) => {
			const centreX = startX + cellW * i + cellW / 2;
			const top = rowTops[row];
			drawPlate(ctx, dish, photos[row * cols + i], centreX, top + plateSize / 2, plateSize);
			const name = wrapLines(dish.name, 16, 2);
			ctx.fillStyle = t.ink;
			ctx.font = `400 32px ${DISPLAY}`;
			ctx.textAlign = 'center';
			drawLines(ctx, name, centreX, top + plateSize + 54, 38);
		});
	}

	if (!picked.length) {
		ctx.strokeStyle = t.line;
		ctx.setLineDash([14, 12]);
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.arc(cx, 700, 180, 0, Math.PI * 2);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillStyle = t.muted;
		ctx.font = `400 34px ${DISPLAY}`;
		ctx.fillText('The plates are waiting', cx, 712);
	}

	drawFooter(ctx, t);
	for (const photo of photos) if (photo && 'close' in photo) (photo as ImageBitmap).close();
	return toPng(canvas);
}

// --- Saving -------------------------------------------------------------------

/** Saves the PNG through a temporary download link. */
export function downloadPng(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	link.rel = 'noopener';
	link.style.display = 'none';
	document.body.appendChild(link);
	link.click();
	link.remove();
	// Give the browser a moment to start the download before letting go.
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** True when this browser can hand PNG files to the system share sheet. */
export function canShareFiles(): boolean {
	if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
	try {
		const probe = new File([new Uint8Array(8)], 'mynu.png', { type: 'image/png' });
		return navigator.canShare?.({ files: [probe] }) ?? false;
	} catch {
		return false;
	}
}

/**
 * Opens the system share sheet with the PNG. Resolves false if sharing isn't
 * possible here or the person dismissed it.
 */
export async function sharePng(blob: Blob, filename: string, title: string): Promise<boolean> {
	const file = new File([blob], filename, { type: 'image/png' });
	if (!navigator.canShare?.({ files: [file] })) return false;
	try {
		await navigator.share({ files: [file], title });
		return true;
	} catch {
		return false;
	}
}
