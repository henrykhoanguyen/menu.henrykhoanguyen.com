import { fail, redirect } from '@sveltejs/kit';
import { checkInvite, registerWithInvite, setSessionCookie } from '$lib/server/auth';
import { MAX_FORM_BYTES, readFormCapped } from '$lib/server/body';
import { getDb } from '$lib/server/http';
import { TOO_MANY_ATTEMPTS, checkAccountRate, checkInviteRate } from '$lib/server/throttle';
import type { Actions, PageServerLoad } from './$types';

const UNAVAILABLE = "Menu can't reach its database right now. Try again soon.";

export const load: PageServerLoad = async (event) => {
	const { platform, params } = event;
	const db = getDb(platform);
	if (!db) return { invite: null, problem: UNAVAILABLE };
	if (!checkInviteRate(event).allowed) return { invite: null, problem: TOO_MANY_ATTEMPTS };
	const result = await checkInvite(db, params.code);
	return result.ok
		? { invite: result.value, problem: null }
		: { invite: null, problem: result.message };
};

// A real form post, so joining works before the page hydrates.
export const actions: Actions = {
	default: async (event) => {
		const { platform, request, cookies, url, params } = event;
		const db = getDb(platform);
		if (!db) return fail(503, { error: UNAVAILABLE, name: '', email: '' });
		const body = await readFormCapped(request, MAX_FORM_BYTES);
		if (!body) return fail(413, { error: 'That form is too large.', name: '', email: '' });
		const form = Object.fromEntries(body);
		if (!checkAccountRate(event).allowed) {
			return fail(429, {
				error: TOO_MANY_ATTEMPTS,
				name: String(form.name ?? ''),
				email: String(form.email ?? '')
			});
		}
		const result = await registerWithInvite(db, { ...form, code: params.code });
		if (!result.ok) {
			return fail(result.status, {
				error: result.message,
				name: String(form.name ?? ''),
				email: String(form.email ?? '')
			});
		}
		setSessionCookie(cookies, url, result.value.session);
		redirect(303, '/');
	}
};
