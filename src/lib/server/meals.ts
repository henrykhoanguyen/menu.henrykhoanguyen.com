// Meal log: the household's calendar (planned meals) and food diary (past
// ones) share one table. Route handlers parse the request, call one of these
// functions and turn the Result into JSON.
//
// Every query is scoped by the caller's household_id (from the session, never
// the request), and every write bumps the household sync version.

import {
	MEAL_SLOTS,
	TIMELINE_PAGE_SIZE,
	addDaysIso,
	isMealSlot,
	isValidMealDate,
	maxPlanDateIso,
	parseIso,
	todayIso,
	type MealSlot
} from '$lib/calendar';
import { getPlate, isValidPlateShape } from '$lib/plates';
import { fail, ok, type Result, type SessionUser } from './auth';
import { PHOTO_COLUMNS, photoUrl, toPhoto, type Photo, type PhotoRow } from './dishes';
import { bumpHouseholdSyncVersion } from './sync';

export const MEAL_NOTE_MAX = 1000;
export const TIMELINE_DEFAULT_LIMIT = TIMELINE_PAGE_SIZE;
export const TIMELINE_MAX_LIMIT = 100;
/** A range query covers a month grid; anything much longer is a mistake. */
export const MAX_RANGE_DAYS = 400;

export type DishSummary = {
	id: string;
	name: string;
	label: string | null;
	plateStyle: string;
	plateShape: string;
	coverUrl: string | null;
	coverIsCutout: boolean;
};

/** A dish in the meal sheet's picker. */
export type DishOption = DishSummary & { cookCount: number };

export type MealLog = {
	id: string;
	mealDate: string;
	slot: MealSlot;
	dishId: string | null;
	dish: DishSummary | null;
	note: string | null;
	photos: Photo[];
	createdBy: string | null;
	createdAt: string;
	updatedAt: string;
};

export type DishHistory = {
	dishId: string;
	cookCount: number;
	lastCookedDate: string | null;
	dates: string[];
	entries: MealLog[];
};

/**
 * The server runs on UTC, but a cook in UTC+14 is already a day ahead. Judge
 * the 6-month window by the furthest-ahead timezone so nobody's "today + 6
 * months" is refused.
 */
const AHEAD_MS = 14 * 60 * 60 * 1000;
const latestToday = (now: Date) => todayIso(new Date(now.getTime() + AHEAD_MS));
export const latestPlanDate = (now: Date = new Date()) =>
	maxPlanDateIso(new Date(now.getTime() + AHEAD_MS));

// --- Rows -------------------------------------------------------------------

type MealRow = {
	id: string;
	meal_date: string;
	slot: MealSlot;
	dish_id: string | null;
	note: string | null;
	created_by: string | null;
	created_at: string;
	updated_at: string;
	slot_rank: number;
	d_id: string | null;
	d_name: string | null;
	d_label: string | null;
	d_plate_style: string | null;
	d_plate_shape: string | null;
	d_cover_photo_id: string | null;
	d_cover_is_cutout: number | null;
};

const SLOT_RANK = `CASE m.slot ${MEAL_SLOTS.map((slot, i) => `WHEN '${slot}' THEN ${i}`).join(' ')} END`;

// The dish join repeats the household check so a stale dish_id can't leak.
const MEAL_SELECT = `
	SELECT m.id, m.meal_date, m.slot, m.dish_id, m.note, m.created_by, m.created_at, m.updated_at,
		${SLOT_RANK} AS slot_rank,
		d.id AS d_id, d.name AS d_name, d.label AS d_label, d.plate_style AS d_plate_style,
		d.plate_shape AS d_plate_shape, d.cover_photo_id AS d_cover_photo_id,
		(SELECT p.is_cutout FROM photos p WHERE p.id = d.cover_photo_id) AS d_cover_is_cutout
	FROM meal_logs m
	LEFT JOIN dishes d ON d.id = m.dish_id AND d.household_id = m.household_id`;

function toDishSummary(row: MealRow): DishSummary | null {
	if (!row.d_id || row.d_name === null) return null;
	const plate = getPlate(row.d_plate_style);
	return {
		id: row.d_id,
		name: row.d_name,
		label: row.d_label,
		plateStyle: plate.id,
		plateShape: isValidPlateShape(row.d_plate_shape) ? row.d_plate_shape : plate.shape,
		coverUrl: row.d_cover_photo_id ? photoUrl(row.d_cover_photo_id) : null,
		coverIsCutout: Boolean(row.d_cover_is_cutout)
	};
}

const toMeal = (row: MealRow, photos: Photo[]): MealLog => ({
	id: row.id,
	mealDate: row.meal_date,
	slot: row.slot,
	dishId: row.d_id ? row.dish_id : null,
	dish: toDishSummary(row),
	note: row.note,
	photos,
	createdBy: row.created_by,
	createdAt: row.created_at,
	updatedAt: row.updated_at
});

/** Attaches each meal's photos with one query. */
async function withPhotos(
	db: D1Database,
	householdId: string,
	rows: MealRow[]
): Promise<MealLog[]> {
	if (!rows.length) return [];
	const { results } = await db
		.prepare(
			`SELECT ${PHOTO_COLUMNS} FROM photos
			 WHERE household_id = ? AND kind = 'meal'
				AND meal_log_id IN (SELECT value FROM json_each(?))
			 ORDER BY sort_order, created_at`
		)
		.bind(householdId, JSON.stringify(rows.map((row) => row.id)))
		.all<PhotoRow>();
	const byMeal = new Map<string, Photo[]>();
	for (const row of results) {
		const photo = toPhoto(row);
		const list = byMeal.get(row.meal_log_id ?? '');
		if (list) list.push(photo);
		else byMeal.set(row.meal_log_id ?? '', [photo]);
	}
	return rows.map((row) => toMeal(row, byMeal.get(row.id) ?? []));
}

// --- Queries ----------------------------------------------------------------

export type MealQuery =
	| { mode: 'range'; from: string; to: string; dishId?: string }
	| { mode: 'timeline'; before?: Cursor; limit: number; dishId?: string; slot?: MealSlot };

/** Where a timeline page ends: the last meal's sort key. */
export type Cursor = { mealDate: string; rank: number; createdAt: string; id: string };

export function encodeCursor(meal: MealLog): string {
	return [meal.mealDate, MEAL_SLOTS.indexOf(meal.slot), meal.createdAt, meal.id].join('~');
}

/**
 * A timeline cursor: either a plain 'YYYY-MM-DD' (meals strictly before that
 * day), an ISO timestamp (meals before that timestamp's date, inclusive of
 * the date itself), or the opaque `nextCursor` from a previous page.
 */
export function parseCursor(value: string): Cursor | null {
	if (parseIso(value)) return { mealDate: value, rank: -1, createdAt: '', id: '' };
	const parts = value.split('~');
	if (parts.length === 4) {
		const [mealDate, rank, createdAt, id] = parts;
		if (isValidMealDate(mealDate) && /^[0-3]$/.test(rank) && createdAt && id) {
			return { mealDate, rank: Number(rank), createdAt, id };
		}
		return null;
	}
	const date = value.slice(0, 10);
	if (isValidMealDate(date) && !Number.isNaN(Date.parse(value))) {
		return { mealDate: addDaysIso(date, 1), rank: -1, createdAt: '', id: '' };
	}
	return null;
}

export function parseMealQuery(params: URLSearchParams): Result<MealQuery> {
	const text = (key: string) => params.get(key)?.trim() || undefined;
	const dishId = text('dishId');

	if (params.get('mode') === 'timeline') {
		const rawLimit = text('limit');
		let limit = TIMELINE_DEFAULT_LIMIT;
		if (rawLimit !== undefined) {
			limit = /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
			if (!Number.isSafeInteger(limit) || limit < 1) {
				return fail(400, 'Limit must be a whole number.');
			}
			limit = Math.min(limit, TIMELINE_MAX_LIMIT);
		}
		const rawBefore = text('before');
		const before = rawBefore === undefined ? undefined : parseCursor(rawBefore);
		if (before === null) return fail(400, 'That page marker is not valid.');
		const slot = text('slot');
		if (slot !== undefined && !isMealSlot(slot)) {
			return fail(400, `Slot must be one of: ${MEAL_SLOTS.join(', ')}.`);
		}
		return ok({ mode: 'timeline', before, limit, dishId, slot });
	}

	const from = text('from');
	const to = text('to');
	if (!isValidMealDate(from) || !isValidMealDate(to)) {
		return fail(400, 'Give a date range as from=YYYY-MM-DD and to=YYYY-MM-DD.');
	}
	if (to < from) return fail(400, 'The range ends before it starts.');
	if (addDaysIso(from, MAX_RANGE_DAYS) < to) {
		return fail(400, `Ask for at most ${MAX_RANGE_DAYS} days at a time.`);
	}
	return ok({ mode: 'range', from, to, dishId });
}

export type MealPage = { meals: MealLog[]; nextCursor: string | null };

export async function listMeals(
	db: D1Database,
	householdId: string,
	query: MealQuery,
	now: Date = new Date()
): Promise<MealPage> {
	const where = ['m.household_id = ?1'];
	const binds: unknown[] = [householdId];
	const bind = (value: unknown) => {
		binds.push(value);
		return `?${binds.length}`;
	};
	if (query.dishId) where.push(`m.dish_id = ${bind(query.dishId)}`);

	if (query.mode === 'range') {
		where.push(`m.meal_date BETWEEN ${bind(query.from)} AND ${bind(query.to)}`);
		const { results } = await db
			.prepare(
				`${MEAL_SELECT} WHERE ${where.join(' AND ')}
				 ORDER BY m.meal_date, slot_rank, m.created_at, m.id`
			)
			.bind(...binds)
			.all<MealRow>();
		return { meals: await withPhotos(db, householdId, results), nextCursor: null };
	}

	if (query.slot) where.push(`m.slot = ${bind(query.slot)}`);
	const cursor = query.before;
	if (cursor && cursor.rank < 0) {
		where.push(`m.meal_date < ${bind(cursor.mealDate)}`);
	} else if (cursor) {
		where.push(
			`(m.meal_date, ${SLOT_RANK}, m.created_at, m.id) < (${bind(cursor.mealDate)}, ${bind(cursor.rank)}, ${bind(cursor.createdAt)}, ${bind(cursor.id)})`
		);
	} else {
		// The diary is what has been eaten: up to today, not the plans ahead.
		where.push(`m.meal_date <= ${bind(latestToday(now))}`);
	}
	const { results } = await db
		.prepare(
			`${MEAL_SELECT} WHERE ${where.join(' AND ')}
			 ORDER BY m.meal_date DESC, slot_rank DESC, m.created_at DESC, m.id DESC
			 LIMIT ${bind(query.limit + 1)}`
		)
		.bind(...binds)
		.all<MealRow>();
	const meals = await withPhotos(db, householdId, results.slice(0, query.limit));
	const more = results.length > query.limit;
	return { meals, nextCursor: more ? encodeCursor(meals[meals.length - 1]) : null };
}

export async function getMeal(
	db: D1Database,
	householdId: string,
	mealId: string
): Promise<MealLog | null> {
	const row = await db
		.prepare(`${MEAL_SELECT} WHERE m.id = ?1 AND m.household_id = ?2`)
		.bind(mealId, householdId)
		.first<MealRow>();
	if (!row) return null;
	const [meal] = await withPhotos(db, householdId, [row]);
	return meal;
}

// --- Input validation -------------------------------------------------------

export type MealFields = {
	mealDate: string;
	slot: MealSlot;
	dishId: string | null;
	note: string | null;
};

/**
 * Validates the meal fields present in `body`. With `partial`, absent fields
 * stay absent; otherwise `mealDate` and `slot` are required.
 */
export function parseMealInput(
	body: Record<string, unknown>,
	partial: boolean,
	now: Date = new Date()
): Result<Partial<MealFields>> {
	const out: Partial<MealFields> = {};
	const has = (key: string) => body[key] !== undefined;

	if (has('mealDate') || !partial) {
		if (!isValidMealDate(body.mealDate)) return fail(400, 'Pick a date for the meal.');
		if (body.mealDate > latestPlanDate(now)) {
			return fail(400, 'Meals can be planned up to 6 months ahead.');
		}
		out.mealDate = body.mealDate;
	}

	if (has('slot') || !partial) {
		if (!isMealSlot(body.slot)) return fail(400, 'Pick breakfast, lunch, dinner or a snack.');
		out.slot = body.slot;
	}

	if (has('dishId')) {
		if (body.dishId === null || body.dishId === '') out.dishId = null;
		else if (typeof body.dishId !== 'string') return fail(400, 'Pick one of your dishes.');
		else out.dishId = body.dishId.trim();
	} else if (!partial) out.dishId = null;

	if (has('note')) {
		if (body.note === null) out.note = null;
		else if (typeof body.note !== 'string') return fail(400, 'The note must be text.');
		else {
			const note = body.note.trim();
			if (note.length > MEAL_NOTE_MAX) {
				return fail(400, `Keep the note to ${MEAL_NOTE_MAX} characters.`);
			}
			out.note = note || null;
		}
	} else if (!partial) out.note = null;

	return ok(out);
}

const needsSomething = () => fail(400, 'Pick a dish or write what you ate.');
const dishNotFound = () => fail(404, 'That dish is not on your menu.');
const mealNotFound = () => fail(404, 'That meal is not in your calendar.');

async function dishInHousehold(db: D1Database, householdId: string, dishId: string) {
	const row = await db
		.prepare('SELECT id FROM dishes WHERE id = ? AND household_id = ?')
		.bind(dishId, householdId)
		.first();
	return row !== null;
}

// --- Writes -----------------------------------------------------------------

export async function createMeal(
	db: D1Database,
	user: SessionUser,
	body: Record<string, unknown>,
	now: Date = new Date()
): Promise<Result<MealLog>> {
	const parsed = parseMealInput(body, false, now);
	if (!parsed.ok) return parsed;
	const input = parsed.value as MealFields;
	if (!input.dishId && !input.note) return needsSomething();
	if (input.dishId && !(await dishInHousehold(db, user.householdId, input.dishId))) {
		return dishNotFound();
	}

	const id = crypto.randomUUID();
	const stamp = now.toISOString();
	await db
		.prepare(
			`INSERT INTO meal_logs (id, household_id, meal_date, slot, dish_id, note, created_by,
				created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			id,
			user.householdId,
			input.mealDate,
			input.slot,
			input.dishId,
			input.note,
			user.id,
			stamp,
			stamp
		)
		.run();
	await bumpHouseholdSyncVersion(db, user.householdId);
	const meal = await getMeal(db, user.householdId, id);
	return meal ? ok(meal) : fail(500, 'The meal was saved but could not be read back.');
}

const COLUMNS: Record<keyof MealFields, string> = {
	mealDate: 'meal_date',
	slot: 'slot',
	dishId: 'dish_id',
	note: 'note'
};

export async function updateMeal(
	db: D1Database,
	householdId: string,
	mealId: string,
	body: Record<string, unknown>,
	now: Date = new Date()
): Promise<Result<MealLog>> {
	const parsed = parseMealInput(body, true, now);
	if (!parsed.ok) return parsed;
	const input = parsed.value;

	const current = await db
		.prepare(
			`SELECT m.note, d.id AS dish_id FROM meal_logs m
			 LEFT JOIN dishes d ON d.id = m.dish_id AND d.household_id = m.household_id
			 WHERE m.id = ? AND m.household_id = ?`
		)
		.bind(mealId, householdId)
		.first<{ note: string | null; dish_id: string | null }>();
	if (!current) return mealNotFound();

	if (input.dishId && !(await dishInHousehold(db, householdId, input.dishId))) {
		return dishNotFound();
	}
	const dishId = input.dishId === undefined ? current.dish_id : input.dishId;
	const note = input.note === undefined ? current.note : input.note;
	if (!dishId && !note) return needsSomething();

	const sets: string[] = [];
	const binds: unknown[] = [];
	for (const [key, column] of Object.entries(COLUMNS) as [keyof MealFields, string][]) {
		if (input[key] === undefined) continue;
		sets.push(`${column} = ?`);
		binds.push(input[key]);
	}
	if (!sets.length) return fail(400, 'Nothing to update.');
	sets.push('updated_at = ?');
	binds.push(now.toISOString());

	await db
		.prepare(`UPDATE meal_logs SET ${sets.join(', ')} WHERE id = ? AND household_id = ?`)
		.bind(...binds, mealId, householdId)
		.run();
	await bumpHouseholdSyncVersion(db, householdId);
	const meal = await getMeal(db, householdId, mealId);
	return meal ? ok(meal) : mealNotFound();
}

/** Deletes the meal (photo rows cascade) and best-effort removes its R2 objects. */
export async function deleteMeal(
	db: D1Database,
	bucket: R2Bucket | null,
	householdId: string,
	mealId: string
): Promise<Result<{ deleted: true }>> {
	const { results: photos } = await db
		.prepare('SELECT r2_key FROM photos WHERE meal_log_id = ? AND household_id = ?')
		.bind(mealId, householdId)
		.all<{ r2_key: string }>();
	const removed = await db
		.prepare('DELETE FROM meal_logs WHERE id = ? AND household_id = ?')
		.bind(mealId, householdId)
		.run();
	if (!removed.meta.changes) return mealNotFound();
	await bumpHouseholdSyncVersion(db, householdId);
	if (bucket && photos.length) {
		try {
			await bucket.delete(photos.map((p) => p.r2_key));
		} catch (err) {
			// The rows are gone, so the objects are unreachable; log and move on.
			console.error('R2 cleanup failed for meal', mealId, err);
		}
	}
	return ok({ deleted: true });
}

/** Every time the dish was logged, newest first, with its cook count and dates. */
export async function getDishHistory(
	db: D1Database,
	householdId: string,
	dishId: string
): Promise<Result<DishHistory>> {
	if (!(await dishInHousehold(db, householdId, dishId))) return dishNotFound();
	const { results } = await db
		.prepare(
			`${MEAL_SELECT} WHERE m.household_id = ?1 AND m.dish_id = ?2
			 ORDER BY m.meal_date DESC, slot_rank DESC, m.created_at DESC, m.id DESC`
		)
		.bind(householdId, dishId)
		.all<MealRow>();
	const entries = await withPhotos(db, householdId, results);
	const dates = [...new Set(entries.map((meal) => meal.mealDate))];
	return ok({
		dishId,
		cookCount: entries.length,
		lastCookedDate: dates[0] ?? null,
		dates,
		entries
	});
}
