// Household sync versioning. Every write that other household members should
// see bumps households.sync_version; clients poll GET /api/sync and refetch
// when the number moves. The version is a change signal, not a data diff.

/** Atomically increments the household's version and returns the new value. */
export async function bumpHouseholdSyncVersion(
	db: D1Database,
	householdId: string
): Promise<number> {
	const row = await db
		.prepare(
			'UPDATE households SET sync_version = sync_version + 1 WHERE id = ? RETURNING sync_version'
		)
		.bind(householdId)
		.first<{ sync_version: number }>();
	if (!row) throw new Error(`Household ${householdId} not found`);
	return row.sync_version;
}

export async function getHouseholdSyncVersion(
	db: D1Database,
	householdId: string
): Promise<number | null> {
	const row = await db
		.prepare('SELECT sync_version FROM households WHERE id = ?')
		.bind(householdId)
		.first<{ sync_version: number }>();
	return row?.sync_version ?? null;
}
