// The household backup: its dishes and meal history as one JSON document.
//
// Every query is scoped by the caller's household_id (from the session, never
// the request). Fields are picked by hand so that emails, password hashes,
// sessions and invites can't slip in when a table grows.

import type { MealSlot } from '$lib/calendar';
import { listDishes, type Dish } from './dishes';
import { listMembers, type HouseholdMember } from './household';

export const EXPORT_SCHEMA_VERSION = 1;

export type ExportedDish = Pick<
	Dish,
	| 'id'
	| 'name'
	| 'label'
	| 'steps'
	| 'links'
	| 'sourceUrl'
	| 'notes'
	| 'plateStyle'
	| 'plateShape'
	| 'createdAt'
	| 'updatedAt'
> & { ingredients: string[] };

export type ExportedMeal = {
	date: string;
	slot: MealSlot;
	/** Matches a dish's `id`; null when the meal has no dish or it was deleted. */
	dishId: string | null;
	dishName: string | null;
	notes: string | null;
	createdAt: string;
};

export type HouseholdExport = {
	schemaVersion: typeof EXPORT_SCHEMA_VERSION;
	exportedAt: string;
	household: { name: string; weekStart: 'mon' | 'sun'; createdAt: string };
	members: { displayName: string; role: HouseholdMember['role'] }[];
	dishes: ExportedDish[];
	meals: ExportedMeal[];
};

// A dish's tags are what the app shows as its ingredients.
const toExportedDish = (dish: Dish): ExportedDish => ({
	id: dish.id,
	name: dish.name,
	label: dish.label,
	ingredients: dish.tags,
	steps: dish.steps,
	links: dish.links,
	sourceUrl: dish.sourceUrl,
	notes: dish.notes,
	plateStyle: dish.plateStyle,
	plateShape: dish.plateShape,
	createdAt: dish.createdAt,
	updatedAt: dish.updatedAt
});

export async function exportHousehold(
	db: D1Database,
	householdId: string,
	now: Date = new Date()
): Promise<HouseholdExport | null> {
	const [household, members, dishes, { results: meals }] = await Promise.all([
		db
			.prepare(
				`SELECT name, week_start AS weekStart, created_at AS createdAt
				 FROM households WHERE id = ?`
			)
			.bind(householdId)
			.first<HouseholdExport['household']>(),
		listMembers(db, householdId),
		listDishes(db, householdId, { sort: 'name' }),
		// The dish join repeats the household check so a stale dish_id can't leak.
		db
			.prepare(
				`SELECT m.meal_date AS date, m.slot, d.id AS dishId, d.name AS dishName,
					m.note AS notes, m.created_at AS createdAt
				 FROM meal_logs m
				 LEFT JOIN dishes d ON d.id = m.dish_id AND d.household_id = m.household_id
				 WHERE m.household_id = ?
				 ORDER BY m.meal_date, m.created_at, m.id`
			)
			.bind(householdId)
			.all<ExportedMeal>()
	]);
	if (!household) return null;
	return {
		schemaVersion: EXPORT_SCHEMA_VERSION,
		exportedAt: now.toISOString(),
		household,
		members: members.map(({ name, role }) => ({ displayName: name, role })),
		dishes: dishes.map(toExportedDish),
		meals
	};
}
