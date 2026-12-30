import type { RequestHandler } from '@sveltejs/kit';
import { backupFilename } from '$lib/backup';
import { exportHousehold } from '$lib/server/export';
import { dbUnavailable, getDb, unauthorized } from '$lib/server/http';

export const GET: RequestHandler = async ({ platform, locals }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const backup = await exportHousehold(db, locals.user.householdId);
	if (!backup) return unauthorized();
	return new Response(JSON.stringify(backup, null, 2), {
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'content-disposition': `attachment; filename="${backupFilename(backup.exportedAt)}"`,
			'cache-control': 'no-store'
		}
	});
};
