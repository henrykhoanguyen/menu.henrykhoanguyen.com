import { fail, redirect } from '@sveltejs/kit';
import {
	cleanIdentifier,
	login,
	needsSetup,
	setSessionCookie,
	setupHousehold
} from '$lib/server/auth';
import { MAX_FORM_BYTES, readFormCapped } from '$lib/server/body';
import { getDb } from '$lib/server/http';
import { TOO_MANY_ATTEMPTS, checkAccountRate, checkLoginRate } from '$lib/server/throttle';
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
	default: async (event) => {
		const { platform, request, cookies, url } = event;
		const db = getDb(platform);
		if (!db)
			return fail(503, {
				error: "Menu can't reach its database right now. Try again soon.",
				email: ''
			});
		const form = await readFormCapped(request, MAX_FORM_BYTES);
		if (!form) return fail(413, { error: 'That form is too large.', email: '' });
		const input = Object.fromEntries(form);
		const setup = await needsSetup(db);
		const rate = setup ? checkAccountRate(event) : checkLoginRate(event, cleanIdentifier(input));
		if (!rate.allowed) {
			return fail(429, { error: TOO_MANY_ATTEMPTS, email: String(input.email ?? '') });
		}
		const result = setup ? await setupHousehold(db, input) : await login(db, input);
		if (!result.ok) {
			return fail(result.status, { error: result.message, email: String(input.email ?? '') });
		}
		setSessionCookie(cookies, url, result.value.session);
		redirect(303, '/');
	}
};
