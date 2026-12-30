// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Set by the auth hook from the menu_session cookie; null when signed out. */
			user: {
				id: string;
				householdId: string;
				name: string;
				email: string;
				role: 'owner' | 'member';
			} | null;
		}
		// interface PageData {}
		// interface PageState {}
		interface Platform {
			/** Set by the hook from `cloudflare:workers`. */
			env: Cloudflare.Env;
		}
	}
	namespace Cloudflare {
		interface Env {
			DB: D1Database;
			PHOTOS: R2Bucket;
			/** Google AI Studio key for photo inference; the feature is off without it. */
			GEMINI_API_KEY?: string;
		}
	}
}

export {};
