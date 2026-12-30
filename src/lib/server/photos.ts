// Photos: bytes in R2, metadata in D1. Uploads are sniffed by magic bytes (the
// client's Content-Type is never trusted), capped at 5 MB, and limited per
// dish or meal. Keys are households/<householdId>/<kind>/<photoId>.<ext>, and
// every read goes through D1 first so one household can never reach another's.

import { MAX_MEAL_PHOTOS } from '$lib/calendar';
import { MENU_LIMITS } from '$lib/menu';
import { fail, ok, type Result, type SessionUser } from './auth';
import { readFormCapped } from './body';
import {
	PHOTO_COLUMNS,
	dishInHousehold,
	dishNotFound,
	toPhoto,
	type Photo,
	type PhotoRow
} from './dishes';
import { mealNotFound } from './meals';
import { deleteObjects } from './r2';
import { bumpHouseholdSyncVersion } from './sync';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
/** Multipart framing on top of the file; anything bigger is refused unread. */
const MULTIPART_OVERHEAD = 64 * 1024;

const PHOTO_KINDS = ['dish_cover', 'dish_step', 'meal'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export type ImageType = { mimeType: 'image/webp' | 'image/jpeg' | 'image/png'; ext: string };

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
	bytes.length >= offset + signature.length &&
	signature.every((byte, i) => bytes[offset + i] === byte);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

/** The image type from the leading bytes, or null for anything we don't serve. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
	if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
		return { mimeType: 'image/webp', ext: 'webp' };
	}
	if (startsWith(bytes, JPEG)) return { mimeType: 'image/jpeg', ext: 'jpg' };
	if (startsWith(bytes, PNG)) return { mimeType: 'image/png', ext: 'png' };
	return null;
}

/** Size and type checks for an upload's bytes. */
export function validateImageBytes(bytes: Uint8Array): Result<ImageType> {
	if (bytes.byteLength === 0) return fail(400, 'Choose a photo to upload.');
	if (bytes.byteLength > MAX_PHOTO_BYTES) return fail(413, 'Photos must be 5 MB or smaller.');
	const type = detectImageType(bytes);
	if (!type) return fail(415, 'Photos must be WebP, JPEG or PNG images.');
	return ok(type);
}

export type UploadInput = {
	bytes: Uint8Array;
	kind: PhotoKind;
	dishId: string | null;
	mealLogId: string | null;
	sortOrder: number | null;
	width: number | null;
	height: number | null;
	/** A background-removed food photo (see migrations/0003_photo_cutout.sql). */
	isCutout: boolean;
};

function optionalInt(
	value: FormDataEntryValue | null,
	max: number,
	what: string
): Result<number | null> {
	if (value === null || value === '') return ok(null);
	const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
	if (!Number.isSafeInteger(n) || n > max) return fail(400, `${what} must be a whole number.`);
	return ok(n);
}

/** '1'/'true' (any case) is true; absent, empty, '0' and 'false' are false. */
function optionalFlag(value: FormDataEntryValue | null, what: string): Result<boolean> {
	if (value === null) return ok(false);
	const text = typeof value === 'string' ? value.trim().toLowerCase() : null;
	if (text === '' || text === '0' || text === 'false') return ok(false);
	if (text === '1' || text === 'true') return ok(true);
	return fail(400, `${what} must be true or false.`);
}

/** Reads and validates a multipart upload request. */
export async function parseUpload(request: Request): Promise<Result<UploadInput>> {
	const type = request.headers.get('content-type') ?? '';
	if (!type.toLowerCase().startsWith('multipart/form-data')) {
		return fail(415, 'Send the photo as multipart/form-data.');
	}
	const declared = Number(request.headers.get('content-length'));
	if (declared > MAX_PHOTO_BYTES + MULTIPART_OVERHEAD) {
		return fail(413, 'Photos must be 5 MB or smaller.');
	}
	let form: FormData | null;
	try {
		// Content-Length may be missing or wrong, so the stream itself is capped too.
		form = await readFormCapped(request, MAX_PHOTO_BYTES + MULTIPART_OVERHEAD);
	} catch {
		return fail(400, 'That upload could not be read.');
	}
	if (!form) return fail(413, 'Photos must be 5 MB or smaller.');

	const kind = form.get('kind');
	if (typeof kind !== 'string' || !(PHOTO_KINDS as readonly string[]).includes(kind)) {
		return fail(400, 'Say whether this is a dish cover, a recipe step or a meal photo.');
	}
	const target = (key: string) => {
		const value = form.get(key);
		return typeof value === 'string' && value.trim() ? value.trim() : null;
	};
	const dishId = kind === 'meal' ? null : target('dishId');
	const mealLogId = kind === 'meal' ? target('mealLogId') : null;
	if (kind !== 'meal' && !dishId) return fail(400, 'Say which dish this photo is for.');
	if (kind === 'meal' && !mealLogId) return fail(400, 'Say which meal this photo is for.');

	const sortOrder = optionalInt(form.get('sortOrder'), 1000, 'Sort order');
	if (!sortOrder.ok) return sortOrder;
	const width = optionalInt(form.get('width'), 20000, 'Width');
	if (!width.ok) return width;
	const height = optionalInt(form.get('height'), 20000, 'Height');
	if (!height.ok) return height;
	const isCutout = optionalFlag(form.get('isCutout'), 'Cutout');
	if (!isCutout.ok) return isCutout;

	const file = form.get('file');
	if (!(file instanceof Blob) || file.size === 0) return fail(400, 'Choose a photo to upload.');
	if (file.size > MAX_PHOTO_BYTES) return fail(413, 'Photos must be 5 MB or smaller.');
	const bytes = new Uint8Array(await file.arrayBuffer());

	return ok({
		bytes,
		kind: kind as PhotoKind,
		dishId,
		mealLogId,
		sortOrder: sortOrder.value,
		width: width.value || null,
		height: height.value || null,
		isCutout: isCutout.value
	});
}

const photoKey = (householdId: string, kind: PhotoKind, id: string, ext: string) =>
	`households/${householdId}/${kind}/${id}.${ext}`;

type PhotoCap = { count: string; targetId: string | null; max: number; message: string };

/** The per-target photo limit for this upload; covers have none (they replace). */
function photoCap(input: UploadInput): PhotoCap | null {
	if (input.kind === 'meal') {
		return {
			count: 'count(*) AS n FROM photos WHERE meal_log_id = ?',
			targetId: input.mealLogId,
			max: MAX_MEAL_PHOTOS,
			message: `A meal can have up to ${MAX_MEAL_PHOTOS} photos.`
		};
	}
	if (input.kind === 'dish_step') {
		return {
			count: "count(*) AS n FROM photos WHERE dish_id = ? AND kind = 'dish_step'",
			targetId: input.dishId,
			max: MENU_LIMITS.stepPhotos,
			message: `A recipe can have up to ${MENU_LIMITS.stepPhotos} step photos.`
		};
	}
	return null;
}

export async function savePhoto(
	db: D1Database,
	bucket: R2Bucket,
	user: SessionUser,
	input: UploadInput
): Promise<Result<Photo>> {
	const checked = validateImageBytes(input.bytes);
	if (!checked.ok) return checked;
	const { mimeType, ext } = checked.value;
	const householdId = user.householdId;

	// The target must exist in this household; 404 either way so ids don't leak.
	if (input.kind === 'meal') {
		const meal = await db
			.prepare('SELECT id FROM meal_logs WHERE id = ? AND household_id = ?')
			.bind(input.mealLogId, householdId)
			.first();
		if (!meal) return mealNotFound();
	} else if (!(await dishInHousehold(db, householdId, input.dishId))) return dishNotFound();

	const cap = photoCap(input);
	let existing = 0;
	if (cap) {
		existing = (await db.prepare(`SELECT ${cap.count}`).bind(cap.targetId).first<number>('n')) ?? 0;
		if (existing >= cap.max) return fail(400, cap.message);
	}

	const oldCovers =
		input.kind === 'dish_cover'
			? (
					await db
						.prepare(
							"SELECT id, r2_key FROM photos WHERE dish_id = ? AND household_id = ? AND kind = 'dish_cover'"
						)
						.bind(input.dishId, householdId)
						.all<{ id: string; r2_key: string }>()
				).results
			: [];

	const id = crypto.randomUUID();
	const key = photoKey(householdId, input.kind, id, ext);
	const now = new Date().toISOString();
	await bucket.put(key, input.bytes, { httpMetadata: { contentType: mimeType } });

	// The insert re-checks the cap so two simultaneous uploads can't both land.
	const insert = db
		.prepare(
			`INSERT INTO photos (id, household_id, dish_id, meal_log_id, r2_key, kind, sort_order,
				mime_type, byte_size, width, height, is_cutout, created_by, created_at)
			 SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
			 ${cap ? `WHERE (SELECT ${cap.count}) < ?` : ''}`
		)
		.bind(
			id,
			householdId,
			input.dishId,
			input.mealLogId,
			key,
			input.kind,
			input.sortOrder ?? existing,
			mimeType,
			input.bytes.byteLength,
			input.width,
			input.height,
			input.isCutout ? 1 : 0,
			user.id,
			now,
			...(cap ? [cap.targetId, cap.max] : [])
		);
	const statements = [insert];
	if (input.kind === 'dish_cover') {
		statements.push(
			db
				.prepare(
					"DELETE FROM photos WHERE dish_id = ? AND household_id = ? AND kind = 'dish_cover' AND id != ?"
				)
				.bind(input.dishId, householdId, id),
			db
				.prepare(
					'UPDATE dishes SET cover_photo_id = ?, updated_at = ? WHERE id = ? AND household_id = ?'
				)
				.bind(id, now, input.dishId, householdId)
		);
	}

	let inserted: number;
	try {
		const [result] = await db.batch(statements);
		inserted = result.meta.changes;
	} catch (err) {
		await deleteObjects(bucket, [key]);
		throw err;
	}
	if (!inserted) {
		await deleteObjects(bucket, [key]);
		return fail(400, cap?.message ?? 'That photo could not be saved.');
	}

	await bumpHouseholdSyncVersion(db, householdId);
	await deleteObjects(
		bucket,
		oldCovers.map((cover) => cover.r2_key)
	);

	const row = await db
		.prepare(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE id = ?`)
		.bind(id)
		.first<PhotoRow>();
	return row ? ok(toPhoto(row)) : fail(500, 'The photo was saved but could not be read back.');
}

/** The stored bytes as a response, or a 404 if the photo isn't this household's. */
export async function servePhoto(
	db: D1Database,
	bucket: R2Bucket,
	householdId: string,
	photoId: string
): Promise<Result<Response>> {
	const row = await db
		.prepare('SELECT r2_key, mime_type FROM photos WHERE id = ? AND household_id = ?')
		.bind(photoId, householdId)
		.first<{ r2_key: string; mime_type: string }>();
	if (!row) return fail(404, 'Photo not found.');
	const object = await bucket.get(row.r2_key);
	if (!object) return fail(404, 'Photo not found.');
	return ok(
		new Response(object.body, {
			headers: {
				'content-type': row.mime_type,
				'content-length': String(object.size),
				'x-content-type-options': 'nosniff',
				'cache-control': 'private, max-age=31536000, immutable',
				etag: object.httpEtag
			}
		})
	);
}

export async function deletePhoto(
	db: D1Database,
	bucket: R2Bucket | null,
	householdId: string,
	photoId: string
): Promise<Result<{ deleted: true }>> {
	const row = await db
		.prepare('SELECT r2_key FROM photos WHERE id = ? AND household_id = ?')
		.bind(photoId, householdId)
		.first<{ r2_key: string }>();
	if (!row) return fail(404, 'Photo not found.');
	await db.batch([
		db
			.prepare(
				'UPDATE dishes SET cover_photo_id = NULL, updated_at = ? WHERE cover_photo_id = ? AND household_id = ?'
			)
			.bind(new Date().toISOString(), photoId, householdId),
		db.prepare('DELETE FROM photos WHERE id = ? AND household_id = ?').bind(photoId, householdId)
	]);
	await bumpHouseholdSyncVersion(db, householdId);
	await deleteObjects(bucket, [row.r2_key]);
	return ok({ deleted: true });
}
