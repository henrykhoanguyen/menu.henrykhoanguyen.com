import { json, type RequestHandler } from '@sveltejs/kit';
import { readJsonBody } from '$lib/server/auth';
import { clearCheckedShopItems, setShopItemChecked } from '$lib/server/discover';
import { apiError, dbUnavailable, getDb, respond, unauthorized } from '$lib/server/http';

export const POST: RequestHandler = async ({ platform, locals, request }) => {
	const db = getDb(platform);
	if (!db) return dbUnavailable();
	if (!locals.user) return unauthorized();
	const { action, itemKey, checked } = await readJsonBody(request);
	if (action === 'clear_checked') {
		return respond(await clearCheckedShopItems(db, locals.user), (result) => json(result));
	}
	if (action !== undefined) return apiError(400, 'That shopping list action is not available.');
	return respond(await setShopItemChecked(db, locals.user, itemKey, checked), (item) => json(item));
};
