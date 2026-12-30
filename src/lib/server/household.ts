// Household-wide preferences: the calendar's first day of the week (any
// member) and the household's name (owner only).

import { isWeekStart } from '$lib/calendar';
import { collapse } from '$lib/text';
import { fail, getHousehold, ok, type Household, type Result, type SessionUser } from './auth';
import { bumpHouseholdSyncVersion } from './sync';

const HOUSEHOLD_NAME_MAX = 80;

export type HouseholdMember = { id: string; name: string; role: 'owner' | 'member' };
export type HouseholdWithMembers = Household & { members: HouseholdMember[] };

/** Everyone in the household, earliest to join first. Emails stay private. */
export async function listMembers(db: D1Database, householdId: string): Promise<HouseholdMember[]> {
	const { results } = await db
		.prepare(
			`SELECT id, name, role FROM users WHERE household_id = ?
			 ORDER BY created_at ASC, rowid ASC`
		)
		.bind(householdId)
		.all<HouseholdMember>();
	return results.map(({ id, name, role }) => ({ id, name, role }));
}

export async function getHouseholdWithMembers(
	db: D1Database,
	householdId: string
): Promise<HouseholdWithMembers | null> {
	const [household, members] = await Promise.all([
		getHousehold(db, householdId),
		listMembers(db, householdId)
	]);
	return household ? { ...household, members } : null;
}

export async function updateHousehold(
	db: D1Database,
	user: SessionUser,
	body: Record<string, unknown>
): Promise<Result<Household>> {
	const sets: string[] = [];
	const binds: unknown[] = [];

	if (body.weekStart !== undefined) {
		if (!isWeekStart(body.weekStart)) return fail(400, 'Weeks can start on Monday or Sunday.');
		sets.push('week_start = ?');
		binds.push(body.weekStart);
	}

	if (body.name !== undefined) {
		if (user.role !== 'owner') return fail(403, 'Only the household owner can rename it.');
		const name = typeof body.name === 'string' ? collapse(body.name) : '';
		if (!name) return fail(400, 'Give the household a name.');
		if (name.length > HOUSEHOLD_NAME_MAX) {
			return fail(400, `Keep the name to ${HOUSEHOLD_NAME_MAX} characters or fewer.`);
		}
		sets.push('name = ?');
		binds.push(name);
	}

	if (!sets.length) return fail(400, 'Nothing to update.');
	await db
		.prepare(`UPDATE households SET ${sets.join(', ')} WHERE id = ?`)
		.bind(...binds, user.householdId)
		.run();
	await bumpHouseholdSyncVersion(db, user.householdId);
	const household = await getHousehold(db, user.householdId);
	return household ? ok(household) : fail(404, 'Household not found.');
}
