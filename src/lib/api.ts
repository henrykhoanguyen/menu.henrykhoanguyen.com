// Tiny client for the JSON API. Errors come back as `{ error: string }`.

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/** What an aborted request resolves to; callers that aborted it ignore it. */
export const ABORTED = 'The request was cancelled.';

export async function api<T = unknown>(
	path: string,
	init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<ApiResult<T>> {
	let response: Response;
	try {
		response = await fetch(path, {
			method: init.method ?? 'GET',
			headers:
				init.body === undefined
					? { accept: 'application/json' }
					: { accept: 'application/json', 'content-type': 'application/json' },
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			credentials: 'same-origin',
			signal: init.signal
		});
	} catch {
		if (init.signal?.aborted) return { ok: false, status: 0, error: ABORTED };
		return { ok: false, status: 0, error: "You're offline. Check your connection and try again." };
	}
	const data: unknown = await response.json().catch(() => null);
	if (response.ok) return { ok: true, data: data as T };
	const message = (data as { error?: unknown } | null)?.error;
	const error = typeof message === 'string' ? message : 'Something went wrong. Try again.';
	return { ok: false, status: response.status, error };
}
