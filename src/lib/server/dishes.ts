// Dishes: the household's menu. Route handlers parse the request, call one of
// these functions and turn the Result into JSON.
//
// Every query is scoped by the caller's household_id (from the session, never
// the request), and every write bumps the household sync version.

import { DEFAULT_PLATE_ID, getPlate, isValidPlateShape, isValidPlateStyle } from '$lib/plates';
import { fail, ok, type Result, type SessionUser } from './auth';
import { bumpHouseholdSyncVersion } from './sync';

export const LIMITS = {
	name: 120,
	label: 40,
	notes: 4000,
	url: 2048,
	steps: 30,
	step: 500,
	links: 10,
	linkLabel: 80,
	tags: 30,
	tag: 40
} as const;

export const DISH_SORTS = ['recent', 'name', 'most_cooked'] as const;
export type DishSort = (typeof DISH_SORTS)[number];

export type DishLink = { label?: string; url: string };

export type Photo = {
	id: string;
	kind: 'dish_cover' | 'dish_step' | 'meal';
	dishId: string | null;
	mealLogId: string | null;
	sortOrder: number;
	mimeType: string;
	byteSize: number;
	width: number | null;
	height: number | null;
	/** A background-removed food photo, drawn over the plate rather than clipped to it. */
	isCutout: boolean;
	createdAt: string;
	url: string;
};

export type Dish = {
	id: string;
	name: string;
	label: string | null;
	plateStyle: string;
	plateShape: string;
	notes: string | null;
	sourceUrl: string | null;
	steps: string[];
	links: DishLink[];
	tags: string[];
	coverPhotoId: string | null;
	coverUrl: string | null;
	coverIsCutout: boolean;
	stepPhotoCount: number;
	cookCount: number;
	lastCookedDate: string | null;
	createdBy: string | null;
	createdAt: string;
	updatedAt: string;
};

export type DishDetail = Dish & { photos: Photo[] };

export const photoUrl = (id: string) => `/api/photos/${id}`;

// --- Rows -------------------------------------------------------------------

type DishRow = {
	id: string;
	name: string;
	label: string | null;
	plate_style: string | null;
	plate_shape: string | null;
	notes: string | null;
	source_url: string | null;
	steps: string;
	links: string;
	cover_photo_id: string | null;
	cover_is_cutout: number | null;
	created_by: string | null;
	created_at: string;
	updated_at: string;
	step_photo_count: number;
	cook_count: number;
	last_cooked_date: string | null;
};

export type PhotoRow = {
	id: string;
	kind: Photo['kind'];
	dish_id: string | null;
	meal_log_id: string | null;
	sort_order: number;
	mime_type: string;
	byte_size: number;
	width: number | null;
	height: number | null;
	is_cutout: number;
	created_at: string;
};

export const PHOTO_COLUMNS =
	'id, kind, dish_id, meal_log_id, sort_order, mime_type, byte_size, width, height, is_cutout, created_at';

export const toPhoto = (row: PhotoRow): Photo => ({
	id: row.id,
	kind: row.kind,
	dishId: row.dish_id,
	mealLogId: row.meal_log_id,
	sortOrder: row.sort_order,
	mimeType: row.mime_type,
	byteSize: row.byte_size,
	width: row.width,
	height: row.height,
	isCutout: Boolean(row.is_cutout),
	createdAt: row.created_at,
	url: photoUrl(row.id)
});

function parseJsonArray<T>(text: string): T[] {
	try {
		const value: unknown = JSON.parse(text);
		return Array.isArray(value) ? (value as T[]) : [];
	} catch {
		return [];
	}
}

function toDish(row: DishRow, tags: string[]): Dish {
	const plate = getPlate(row.plate_style);
	return {
		id: row.id,
		name: row.name,
		label: row.label,
		plateStyle: plate.id,
		plateShape: isValidPlateShape(row.plate_shape) ? row.plate_shape : plate.shape,
		notes: row.notes,
		sourceUrl: row.source_url,
		steps: parseJsonArray<string>(row.steps),
		links: parseJsonArray<DishLink>(row.links),
		tags,
		coverPhotoId: row.cover_photo_id,
		coverUrl: row.cover_photo_id ? photoUrl(row.cover_photo_id) : null,
		coverIsCutout: Boolean(row.cover_is_cutout),
		stepPhotoCount: row.step_photo_count,
		cookCount: row.cook_count,
		lastCookedDate: row.last_cooked_date,
		createdBy: row.created_by,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}

const DISH_SELECT = `
	SELECT d.id, d.name, d.label, d.plate_style, d.plate_shape, d.notes, d.source_url,
		d.steps, d.links, d.cover_photo_id, d.created_by, d.created_at, d.updated_at,
		(SELECT p.is_cutout FROM photos p WHERE p.id = d.cover_photo_id) AS cover_is_cutout,
		(SELECT count(*) FROM photos p WHERE p.dish_id = d.id AND p.kind = 'dish_step') AS step_photo_count,
		(SELECT count(m.id) FROM meal_logs m WHERE m.dish_id = d.id AND m.household_id = d.household_id) AS cook_count,
		(SELECT max(m.meal_date) FROM meal_logs m WHERE m.dish_id = d.id AND m.household_id = d.household_id) AS last_cooked_date
	FROM dishes d`;

// --- Input validation -------------------------------------------------------

const collapse = (value: string) => value.trim().replace(/\s+/g, ' ');

/** An absolute http(s) URL, normalised; anything else (javascript:, data:, ...) is null. */
export function cleanHttpUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const text = value.trim();
	if (!text || text.length > LIMITS.url) return null;
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (!url.hostname) return null;
	return url.href;
}

/** Trimmed, lowercased, whitespace-collapsed, de-duplicated. */
export function normalizeTags(value: unknown): Result<string[]> {
	if (!Array.isArray(value)) return fail(400, 'Tags must be a list of words.');
	const tags: string[] = [];
	for (const item of value) {
		if (typeof item !== 'string') return fail(400, 'Each tag must be text.');
		const tag = collapse(item).toLowerCase();
		if (!tag) continue;
		if (tag.length > LIMITS.tag) {
			return fail(400, `Keep each tag to ${LIMITS.tag} characters or fewer.`);
		}
		if (!tags.includes(tag)) tags.push(tag);
	}
	if (tags.length > LIMITS.tags) return fail(400, `A dish can have up to ${LIMITS.tags} tags.`);
	return ok(tags);
}

function cleanSteps(value: unknown): Result<string[]> {
	if (!Array.isArray(value)) return fail(400, 'Steps must be a list.');
	const steps: string[] = [];
	for (const item of value) {
		if (typeof item !== 'string') return fail(400, 'Each step must be text.');
		const step = item.trim();
		if (!step) continue;
		if (step.length > LIMITS.step) {
			return fail(400, `Keep each step to ${LIMITS.step} characters or fewer.`);
		}
		steps.push(step);
	}
	if (steps.length > LIMITS.steps)
		return fail(400, `A recipe can have up to ${LIMITS.steps} steps.`);
	return ok(steps);
}

function cleanLinks(value: unknown): Result<DishLink[]> {
	if (!Array.isArray(value)) return fail(400, 'Links must be a list.');
	if (value.length > LIMITS.links) return fail(400, `A dish can have up to ${LIMITS.links} links.`);
	const links: DishLink[] = [];
	for (const item of value) {
		const raw = typeof item === 'string' ? { url: item } : item;
		if (!raw || typeof raw !== 'object') return fail(400, 'Each link needs a URL.');
		const { label, url } = raw as { label?: unknown; url?: unknown };
		const href = cleanHttpUrl(url);
		if (!href) return fail(400, 'Links must be web addresses starting with http:// or https://.');
		const link: DishLink = { url: href };
		if (label !== undefined && label !== null) {
			if (typeof label !== 'string') return fail(400, 'Link labels must be text.');
			const text = collapse(label);
			if (text.length > LIMITS.linkLabel) {
				return fail(400, `Keep link labels to ${LIMITS.linkLabel} characters or fewer.`);
			}
			if (text) link.label = text;
		}
		links.push(link);
	}
	return ok(links);
}

/** null/'' clear the field; otherwise trimmed text up to `max`. */
function optionalText(value: unknown, max: number, what: string): Result<string | null> {
	if (value === null || value === '') return ok(null);
	if (typeof value !== 'string') return fail(400, `${what} must be text.`);
	const text = value.trim();
	if (text.length > max) return fail(400, `Keep the ${what.toLowerCase()} to ${max} characters.`);
	return ok(text || null);
}

export type DishFields = {
	name: string;
	label: string | null;
	plateStyle: string;
	plateShape: string;
	notes: string | null;
	sourceUrl: string | null;
	steps: string[];
	links: DishLink[];
	tags: string[];
};

/**
 * Validates the dish fields present in `body`. With `partial`, absent fields
 * stay absent; otherwise `name` is required and the rest get defaults.
 */
export function parseDishInput(
	body: Record<string, unknown>,
	partial: boolean
): Result<Partial<DishFields>> {
	const out: Partial<DishFields> = {};
	const has = (key: string) => body[key] !== undefined;

	if (has('name') || !partial) {
		const name = typeof body.name === 'string' ? collapse(body.name) : '';
		if (!name) return fail(400, 'Give the dish a name.');
		if (name.length > LIMITS.name) {
			return fail(400, `Keep the name to ${LIMITS.name} characters or fewer.`);
		}
		out.name = name;
	}

	if (has('label')) {
		const label = optionalText(body.label, LIMITS.label, 'Label');
		if (!label.ok) return label;
		out.label = label.value === null ? null : collapse(label.value);
	} else if (!partial) out.label = null;

	if (has('plateStyle') && body.plateStyle !== null) {
		if (!isValidPlateStyle(body.plateStyle)) return fail(400, 'Pick one of the plates.');
		out.plateStyle = body.plateStyle;
	} else if (has('plateStyle') || !partial) out.plateStyle = DEFAULT_PLATE_ID;

	if (has('plateShape') && body.plateShape !== null) {
		if (!isValidPlateShape(body.plateShape)) return fail(400, 'That plate shape is not available.');
		out.plateShape = body.plateShape;
	} else if (out.plateStyle) {
		// A new plate brings its own shape unless one was chosen explicitly.
		out.plateShape = getPlate(out.plateStyle).shape;
	}

	if (has('notes')) {
		const notes = optionalText(body.notes, LIMITS.notes, 'Notes');
		if (!notes.ok) return notes;
		out.notes = notes.value;
	} else if (!partial) out.notes = null;

	if (has('sourceUrl')) {
		if (body.sourceUrl === null || body.sourceUrl === '') out.sourceUrl = null;
		else {
			const url = cleanHttpUrl(body.sourceUrl);
			if (!url)
				return fail(400, 'The source must be a web address starting with http:// or https://.');
			out.sourceUrl = url;
		}
	} else if (!partial) out.sourceUrl = null;

	if (has('steps')) {
		const steps = cleanSteps(body.steps);
		if (!steps.ok) return steps;
		out.steps = steps.value;
	} else if (!partial) out.steps = [];

	if (has('links')) {
		const links = cleanLinks(body.links);
		if (!links.ok) return links;
		out.links = links.value;
	} else if (!partial) out.links = [];

	if (has('tags')) {
		const tags = normalizeTags(body.tags);
		if (!tags.ok) return tags;
		out.tags = tags.value;
	} else if (!partial) out.tags = [];

	return ok(out);
}

// --- Queries ----------------------------------------------------------------

async function tagsFor(
	db: D1Database,
	householdId: string,
	dishId?: string
): Promise<Map<string, string[]>> {
	const { results } = await db
		.prepare(
			`SELECT t.dish_id, t.tag FROM dish_tags t JOIN dishes d ON d.id = t.dish_id
			 WHERE d.household_id = ?1 AND (?2 IS NULL OR d.id = ?2)
			 ORDER BY t.tag`
		)
		.bind(householdId, dishId ?? null)
		.all<{ dish_id: string; tag: string }>();
	const byDish = new Map<string, string[]>();
	for (const { dish_id, tag } of results) {
		const list = byDish.get(dish_id);
		if (list) list.push(tag);
		else byDish.set(dish_id, [tag]);
	}
	return byDish;
}

export type DishQuery = { q?: string; label?: string; tag?: string; sort?: DishSort };

export function parseDishQuery(params: URLSearchParams): Result<DishQuery> {
	const sort = params.get('sort') || 'recent';
	if (!(DISH_SORTS as readonly string[]).includes(sort)) {
		return fail(400, `Sort by one of: ${DISH_SORTS.join(', ')}.`);
	}
	const text = (key: string) => params.get(key)?.trim() || undefined;
	return ok({
		q: text('q')?.slice(0, 200),
		label: text('label'),
		tag: text('tag')?.toLowerCase(),
		sort: sort as DishSort
	});
}

const ORDER_BY: Record<DishSort, string> = {
	recent: 'd.created_at DESC, d.rowid DESC',
	name: 'd.name COLLATE NOCASE, d.created_at DESC',
	most_cooked: 'cook_count DESC, last_cooked_date DESC, d.name COLLATE NOCASE'
};

export async function listDishes(
	db: D1Database,
	householdId: string,
	query: DishQuery = {}
): Promise<Dish[]> {
	const where = ['d.household_id = ?1'];
	const binds: unknown[] = [householdId];
	if (query.label) {
		binds.push(query.label);
		where.push(`d.label = ?${binds.length}`);
	}
	if (query.tag) {
		binds.push(query.tag);
		where.push(
			`EXISTS (SELECT 1 FROM dish_tags t WHERE t.dish_id = d.id AND t.tag = ?${binds.length})`
		);
	}
	if (query.q) {
		binds.push(query.q.toLowerCase());
		const n = binds.length;
		where.push(`(
			instr(lower(d.name), ?${n}) > 0
			OR instr(lower(coalesce(d.label, '')), ?${n}) > 0
			OR instr(lower(coalesce(d.notes, '')), ?${n}) > 0
			OR EXISTS (SELECT 1 FROM dish_tags t WHERE t.dish_id = d.id AND instr(t.tag, ?${n}) > 0)
		)`);
	}
	const sql = `${DISH_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${ORDER_BY[query.sort ?? 'recent']}`;
	const [{ results }, tags] = await Promise.all([
		db
			.prepare(sql)
			.bind(...binds)
			.all<DishRow>(),
		tagsFor(db, householdId)
	]);
	return results.map((row) => toDish(row, tags.get(row.id) ?? []));
}

export async function getDish(
	db: D1Database,
	householdId: string,
	dishId: string
): Promise<DishDetail | null> {
	const row = await db
		.prepare(`${DISH_SELECT} WHERE d.id = ?1 AND d.household_id = ?2`)
		.bind(dishId, householdId)
		.first<DishRow>();
	if (!row) return null;
	const [tags, { results: photos }] = await Promise.all([
		tagsFor(db, householdId, dishId),
		db
			.prepare(
				`SELECT ${PHOTO_COLUMNS} FROM photos WHERE dish_id = ? AND household_id = ?
				 ORDER BY kind, sort_order, created_at`
			)
			.bind(dishId, householdId)
			.all<PhotoRow>()
	]);
	return { ...toDish(row, tags.get(dishId) ?? []), photos: photos.map(toPhoto) };
}

const tagInserts = (db: D1Database, dishId: string, tags: string[]) =>
	tags.map((tag) =>
		db.prepare('INSERT INTO dish_tags (dish_id, tag) VALUES (?, ?)').bind(dishId, tag)
	);

export async function createDish(
	db: D1Database,
	user: SessionUser,
	body: Record<string, unknown>
): Promise<Result<DishDetail>> {
	const parsed = parseDishInput(body, false);
	if (!parsed.ok) return parsed;
	const input = parsed.value as DishFields;
	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	await db.batch([
		db
			.prepare(
				`INSERT INTO dishes (id, household_id, name, label, plate_style, plate_shape, notes,
					source_url, steps, links, created_by, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(
				id,
				user.householdId,
				input.name,
				input.label,
				input.plateStyle,
				input.plateShape,
				input.notes,
				input.sourceUrl,
				JSON.stringify(input.steps),
				JSON.stringify(input.links),
				user.id,
				now,
				now
			),
		...tagInserts(db, id, input.tags)
	]);
	await bumpHouseholdSyncVersion(db, user.householdId);
	const dish = await getDish(db, user.householdId, id);
	return dish ? ok(dish) : fail(500, 'The dish was saved but could not be read back.');
}

const COLUMNS: Record<Exclude<keyof DishFields, 'tags'>, string> = {
	name: 'name',
	label: 'label',
	plateStyle: 'plate_style',
	plateShape: 'plate_shape',
	notes: 'notes',
	sourceUrl: 'source_url',
	steps: 'steps',
	links: 'links'
};

export async function updateDish(
	db: D1Database,
	householdId: string,
	dishId: string,
	body: Record<string, unknown>
): Promise<Result<DishDetail>> {
	const parsed = parseDishInput(body, true);
	if (!parsed.ok) return parsed;
	const input = parsed.value;

	const exists = await db
		.prepare('SELECT id FROM dishes WHERE id = ? AND household_id = ?')
		.bind(dishId, householdId)
		.first();
	if (!exists) return fail(404, 'That dish is not on your menu.');

	const sets: string[] = [];
	const binds: unknown[] = [];
	for (const [key, column] of Object.entries(COLUMNS) as [keyof typeof COLUMNS, string][]) {
		const value = input[key];
		if (value === undefined) continue;
		sets.push(`${column} = ?`);
		binds.push(Array.isArray(value) ? JSON.stringify(value) : value);
	}

	if (body.coverPhotoId !== undefined) {
		const coverId = body.coverPhotoId;
		if (coverId !== null) {
			const photo =
				typeof coverId === 'string'
					? await db
							.prepare(
								`SELECT id FROM photos WHERE id = ? AND dish_id = ? AND household_id = ?
								 AND kind IN ('dish_cover', 'dish_step')`
							)
							.bind(coverId, dishId, householdId)
							.first()
					: null;
			if (!photo) return fail(400, "The cover must be one of this dish's photos.");
		}
		sets.push('cover_photo_id = ?');
		binds.push(coverId);
	}

	if (sets.length === 0 && input.tags === undefined) return fail(400, 'Nothing to update.');

	sets.push('updated_at = ?');
	binds.push(new Date().toISOString());
	const statements = [
		db
			.prepare(`UPDATE dishes SET ${sets.join(', ')} WHERE id = ? AND household_id = ?`)
			.bind(...binds, dishId, householdId)
	];
	if (input.tags !== undefined) {
		statements.push(
			db.prepare('DELETE FROM dish_tags WHERE dish_id = ?').bind(dishId),
			...tagInserts(db, dishId, input.tags)
		);
	}
	await db.batch(statements);
	await bumpHouseholdSyncVersion(db, householdId);
	const dish = await getDish(db, householdId, dishId);
	return dish ? ok(dish) : fail(404, 'That dish is not on your menu.');
}

/** Deletes the dish (tags and photo rows cascade) and best-effort removes its R2 objects. */
export async function deleteDish(
	db: D1Database,
	bucket: R2Bucket | null,
	householdId: string,
	dishId: string
): Promise<Result<{ deleted: true }>> {
	const { results: photos } = await db
		.prepare('SELECT r2_key FROM photos WHERE dish_id = ? AND household_id = ?')
		.bind(dishId, householdId)
		.all<{ r2_key: string }>();
	const removed = await db
		.prepare('DELETE FROM dishes WHERE id = ? AND household_id = ?')
		.bind(dishId, householdId)
		.run();
	if (!removed.meta.changes) return fail(404, 'That dish is not on your menu.');
	await bumpHouseholdSyncVersion(db, householdId);
	if (bucket && photos.length) {
		try {
			await bucket.delete(photos.map((p) => p.r2_key));
		} catch (err) {
			// The rows are gone, so the objects are unreachable; log and move on.
			console.error('R2 cleanup failed for dish', dishId, err);
		}
	}
	return ok({ deleted: true });
}

export type LabelCount = { label: string; count: number };
export type TagCount = { tag: string; count: number };

/** Distinct labels and tags in use, with how many dishes carry each. */
export async function listLabels(
	db: D1Database,
	householdId: string
): Promise<{ labels: LabelCount[]; tags: TagCount[] }> {
	const [labels, tags] = await db.batch<LabelCount & TagCount>([
		db
			.prepare(
				`SELECT label, count(*) AS count FROM dishes
				 WHERE household_id = ? AND label IS NOT NULL AND label != ''
				 GROUP BY label ORDER BY count DESC, label COLLATE NOCASE`
			)
			.bind(householdId),
		db
			.prepare(
				`SELECT t.tag, count(*) AS count FROM dish_tags t JOIN dishes d ON d.id = t.dish_id
				 WHERE d.household_id = ? GROUP BY t.tag ORDER BY count DESC, t.tag`
			)
			.bind(householdId)
	]);
	return {
		labels: labels.results.map(({ label, count }) => ({ label, count })),
		tags: tags.results.map(({ tag, count }) => ({ tag, count }))
	};
}
