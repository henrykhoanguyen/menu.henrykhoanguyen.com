// In-memory, per-isolate request throttling and caching for sign-in and
// the endpoints that call third-party services. Both structures are bounded so a busy isolate can
// never grow them without limit; losing them on a cold start is harmless.

export type RateCheck = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export type RateLimiter = {
	/** Records one request for `key` at `now` (ms), unless it is over the limit. */
	check(key: string, now: number): RateCheck;
	reset(): void;
};

/** A sliding-window limiter: at most `limit` requests per `windowMs` for each key. */
export function createRateLimiter(options: {
	limit: number;
	windowMs: number;
	maxKeys?: number;
}): RateLimiter {
	const { limit, windowMs, maxKeys = 1000 } = options;
	const hits = new Map<string, number[]>();

	return {
		check(key, now) {
			const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
			if (recent.length >= limit) {
				hits.set(key, recent);
				const retryAfterMs = windowMs - (now - recent[0]);
				return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
			}
			recent.push(now);
			// Re-inserting moves the key to the end, so the first key is the least recently seen.
			hits.delete(key);
			hits.set(key, recent);
			while (hits.size > maxKeys) {
				const oldest = hits.keys().next().value;
				if (oldest === undefined) break;
				hits.delete(oldest);
			}
			return { allowed: true };
		},
		reset() {
			hits.clear();
		}
	};
}

// --- Signed-out endpoints -----------------------------------------------------
// Checked before any PBKDF2 work. Generous enough for a household behind one
// address, far below what guessing passwords or burning CPU needs.

const AUTH_WINDOW_MS = 10 * 60_000;
export const AUTH_LIMITS = { loginIp: 30, loginId: 20, account: 20, invite: 60 } as const;

const authLimiter = (limit: number) => createRateLimiter({ limit, windowMs: AUTH_WINDOW_MS });
const limiters = {
	loginIp: authLimiter(AUTH_LIMITS.loginIp),
	loginId: authLimiter(AUTH_LIMITS.loginId),
	account: authLimiter(AUTH_LIMITS.account),
	invite: authLimiter(AUTH_LIMITS.invite)
};

export const TOO_MANY_ATTEMPTS = 'Too many attempts. Wait a few minutes and try again.';

type Client = { getClientAddress: () => string };

/** The caller's CF-Connecting-IP, which the adapter reads; callers without one share a bucket. */
const clientIp = (event: Client) => event.getClientAddress() || 'unknown';

/** One sign-in attempt, limited by address and then by the account it names. */
export function checkLoginRate(event: Client, identifier: string | null): RateCheck {
	const now = Date.now();
	const byIp = limiters.loginIp.check(clientIp(event), now);
	return byIp.allowed && identifier ? limiters.loginId.check(identifier, now) : byIp;
}

/** One attempt to create an account (first-run setup or an invite), limited by address. */
export const checkAccountRate = (event: Client) =>
	limiters.account.check(clientIp(event), Date.now());

/** One invite lookup, limited by address. */
export const checkInviteRate = (event: Client) =>
	limiters.invite.check(clientIp(event), Date.now());

/** Clears the sign-in, account and invite limits; for tests. */
export function resetAuthLimits(): void {
	for (const limiter of Object.values(limiters)) limiter.reset();
}

// --- Cache --------------------------------------------------------------------

export type TtlCache<T> = {
	get(key: string, now: number): T | undefined;
	set(key: string, value: T, now: number): void;
	clear(): void;
};

/** A small TTL cache that evicts its oldest entry once `maxEntries` is reached. */
export function createTtlCache<T>(options: { ttlMs: number; maxEntries: number }): TtlCache<T> {
	const { ttlMs, maxEntries } = options;
	const entries = new Map<string, { value: T; expires: number }>();

	return {
		get(key, now) {
			const entry = entries.get(key);
			if (!entry) return undefined;
			if (entry.expires <= now) {
				entries.delete(key);
				return undefined;
			}
			return entry.value;
		},
		set(key, value, now) {
			entries.delete(key);
			entries.set(key, { value, expires: now + ttlMs });
			while (entries.size > maxEntries) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
		},
		clear() {
			entries.clear();
		}
	};
}

/** A 429 JSON error with a Retry-After header. */
export function tooManyRequests(retryAfterSeconds: number, message = TOO_MANY_ATTEMPTS): Response {
	return new Response(JSON.stringify({ error: message }), {
		status: 429,
		headers: { 'content-type': 'application/json', 'retry-after': String(retryAfterSeconds) }
	});
}
