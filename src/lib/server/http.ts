// Small helpers shared by the JSON API routes.

import { json } from '@sveltejs/kit';
import type { Result } from './auth';

export function apiError(status: number, message: string): Response {
	return json({ error: message }, { status });
}

/** The D1 binding, or null when running without wrangler (e.g. `vite preview`). */
export function getDb(platform: App.Platform | undefined): D1Database | null {
	return platform?.env?.DB ?? null;
}

/** The R2 photo bucket, or null when the binding is missing. */
export function getBucket(platform: App.Platform | undefined): R2Bucket | null {
	return platform?.env?.PHOTOS ?? null;
}

export const dbUnavailable = () => apiError(503, 'The database is not available right now.');
export const storageUnavailable = () => apiError(503, 'Photo storage is not available right now.');
export const unauthorized = () => apiError(401, 'Sign in to continue.');

/** Turns a failed Result into its JSON error, or a successful one via `onOk`. */
export function respond<T>(result: Result<T>, onOk: (value: T) => Response): Response {
	return result.ok ? onOk(result.value) : apiError(result.status, result.message);
}
