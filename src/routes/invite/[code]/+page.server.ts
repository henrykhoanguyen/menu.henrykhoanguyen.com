import { fail, redirect } from '@sveltejs/kit';
import { checkInvite, registerWithInvite, setSessionCookie } from '$lib/server/auth';
import { getDb } from '$lib/server/http';
import type { Actions, PageServerLoad } from './$types';

const UNAVAILABLE = "Menu can't reach its database right now. Try again soon.";

export const load: PageServerLoad = async ({ platform, params }) => {
	const db = getDb(platform);
	if (!db) return { invite: null, problem: UNAVAILABLE };
	const result = await checkInvite(db, params.code);
	return result.ok
		? { invite: result.value, problem: null }
		: { invite: null, problem: result.message };
};

// A real form post, so joining works before the page hydrates.
export const actions: Actions = {
	default: async ({ platform, request, cookies, url, params }) => {
		const db = getDb(platform);
		if (!db) return fail(503, { error: UNAVAILABLE, name: '', email: '' });
		const form = Object.fromEntries(await request.formData());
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
