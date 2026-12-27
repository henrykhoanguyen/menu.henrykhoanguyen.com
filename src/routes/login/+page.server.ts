import { fail, redirect } from '@sveltejs/kit';
import { login, needsSetup, setSessionCookie, setupHousehold } from '$lib/server/auth';
import { getDb } from '$lib/server/http';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform }) => {
	const db = getDb(platform);
	return {
		available: db !== null,
		needsSetup: db ? await needsSetup(db) : false
	};
};

// The form posts here, so signing in works even before the page hydrates
// (and the password never lands in a query string).
export const actions: Actions = {
	default: async ({ platform, request, cookies, url }) => {
		const db = getDb(platform);
		if (!db)
			return fail(503, {
				error: "Menu can't reach its database right now. Try again soon.",
				email: ''
			});
		const input = Object.fromEntries(await request.formData());
		const result = (await needsSetup(db))
			? await setupHousehold(db, input)
			: await login(db, input);
		if (!result.ok) {
			return fail(result.status, { error: result.message, email: String(input.email ?? '') });
		}
		setSessionCookie(cookies, url, result.value.session);
		redirect(303, '/');
	}
};
