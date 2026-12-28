// The annual recap: one query for the year's meals (with dish and photo
// count), one for the years that have any meals, then $lib/recap does the
// sums. Scoped by the caller's household_id like every other query.

import { computeRecap, isRecapYear, type Recap, type RecapEntry } from '$lib/recap';
import { fail, ok, type Result } from './auth';
import { photoUrl } from './dishes';

/** `?year=YYYY`, defaulting to this year; 2000-2100 only. */
export function parseRecapYear(param: string | null, now: Date = new Date()): Result<number> {
	if (param === null || param.trim() === '') return ok(now.getFullYear());
	const text = param.trim();
	const year = /^\d{4}$/.test(text) ? Number(text) : NaN;
	if (!isRecapYear(year)) return fail(400, 'Pick a year between 2000 and 2100.');
	return ok(year);
}

type RecapRow = {
	meal_date: string;
	slot: RecapEntry['slot'];
	d_id: string | null;
	d_name: string | null;
	d_label: string | null;
	d_plate_style: string | null;
	d_plate_shape: string | null;
	d_cover_photo_id: string | null;
	d_cover_is_cutout: number | null;
	photo_count: number;
};

export async function getRecap(db: D1Database, householdId: string, year: number): Promise<Recap> {
	const [meals, years] = await db.batch<RecapRow & { year: string }>([
		db
			.prepare(
				`SELECT m.meal_date, m.slot,
					d.id AS d_id, d.name AS d_name, d.label AS d_label, d.plate_style AS d_plate_style,
					d.plate_shape AS d_plate_shape, d.cover_photo_id AS d_cover_photo_id,
					(SELECT p.is_cutout FROM photos p WHERE p.id = d.cover_photo_id) AS d_cover_is_cutout,
					(SELECT count(*) FROM photos p
					 WHERE p.meal_log_id = m.id AND p.household_id = m.household_id AND p.kind = 'meal') AS photo_count
				 FROM meal_logs m
				 LEFT JOIN dishes d ON d.id = m.dish_id AND d.household_id = m.household_id
				 WHERE m.household_id = ?1 AND m.meal_date BETWEEN ?2 AND ?3
				 ORDER BY m.meal_date`
			)
			.bind(householdId, `${year}-01-01`, `${year}-12-31`),
		db
			.prepare(
				`SELECT DISTINCT substr(meal_date, 1, 4) AS year FROM meal_logs
				 WHERE household_id = ? ORDER BY year DESC`
			)
			.bind(householdId)
	]);
	const entries: RecapEntry[] = meals.results.map((row) => ({
		mealDate: row.meal_date,
		slot: row.slot,
		dishId: row.d_id,
		dishName: row.d_name,
		label: row.d_label,
		plateStyle: row.d_plate_style,
		plateShape: row.d_plate_shape,
		coverUrl: row.d_cover_photo_id ? photoUrl(row.d_cover_photo_id) : null,
		coverIsCutout: Boolean(row.d_cover_is_cutout),
		photoCount: Number(row.photo_count) || 0
	}));
	const available = years.results.map((row) => Number(row.year)).filter(isRecapYear);
	return computeRecap(year, entries, available);
}
