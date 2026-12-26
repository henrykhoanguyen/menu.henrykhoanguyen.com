// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Set by the auth hook from the mynu_session cookie; null when signed out. */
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
			env: {
				DB: D1Database;
				PHOTOS: R2Bucket;
				SESSION_SECRET?: string;
			};
			context: ExecutionContext;
			caches: CacheStorage & { default: Cache };
		}
	}
}

export {};
