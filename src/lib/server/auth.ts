// Accounts, sessions and invites. Route handlers stay thin: they parse the
// request, call one of these functions and turn the Result into JSON.
//
// Every query that touches household data is scoped by the caller's
// household_id, which comes from the session, never from the request.

import type { Cookies } from '@sveltejs/kit';
import { collapse } from '$lib/text';
import { readTextCapped } from './body';
import { generateToken, hashPassword, sha256Hex, verifyPassword } from './crypto';

export const SESSION_COOKIE = 'menu_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 512;

export type SessionUser = NonNullable<App.Locals['user']>;
export type Role = SessionUser['role'];

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (status: number, message: string): Result<never> => ({
	ok: false,
	status,
	message
});

type UserRow = { id: string; household_id: string; name: string; email: string; role: Role };

const toSessionUser = (row: UserRow): SessionUser => ({
	id: row.id,
	householdId: row.household_id,
	name: row.name,
	email: row.email,
	role: row.role
});

// --- Input validation -------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * A sign-in identifier: an email address or a bare username such as `homecook`.
 * Both live in `users.email`, trimmed and lowercased. `email` stays the primary
 * field; `username` is accepted as an alias for clients that send it.
 */
export function cleanIdentifier(input: Record<string, unknown>): string | null {
	const value = input.email ?? input.username;
	if (typeof value !== 'string') return null;
	const id = value.trim().toLowerCase();
	if (id.includes('@')) return id.length <= 254 && EMAIL_RE.test(id) ? id : null;
	return USERNAME_RE.test(id) ? id : null;
}

const INVALID_IDENTIFIER =
	'Enter a valid email or a username (3–64 letters, numbers, dots, dashes or underscores).';

function cleanName(value: unknown, max = 80): string | null {
	if (typeof value !== 'string') return null;
	const name = collapse(value);
	return name.length >= 1 && name.length <= max ? name : null;
}

function checkPassword(value: unknown): string | null {
	if (typeof value !== 'string') return 'Enter a password.';
	if (value.length < MIN_PASSWORD_LENGTH) {
		return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
	}
	if (value.length > MAX_PASSWORD_LENGTH) return 'That password is too long.';
	return null;
}

/** Far above any real JSON body, a dish with full notes, steps and links included. */
const MAX_JSON_BYTES = 256 * 1024;

/** Parses a JSON object body; anything else, or anything oversized, becomes an empty object. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
	try {
		const body: unknown = JSON.parse((await readTextCapped(request, MAX_JSON_BYTES)) ?? '');
		return body && typeof body === 'object' && !Array.isArray(body)
			? (body as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

const isUniqueEmailError = (err: unknown) =>
	err instanceof Error && /UNIQUE constraint failed: users\.email/i.test(err.message);

// --- Sessions ---------------------------------------------------------------

export type NewSession = { token: string; expiresAt: string };

/** A session insert that only lands if `userId` exists (for batches). */
async function sessionStatement(
	db: D1Database,
	userId: string,
	now: Date
): Promise<{ statement: D1PreparedStatement; session: NewSession }> {
	const token = generateToken();
	const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
	const statement = db
		.prepare(
			`INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
			 SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)`
		)
		.bind(crypto.randomUUID(), userId, await sha256Hex(token), expiresAt, now.toISOString());
	return { statement, session: { token, expiresAt } };
}

export async function createSession(
	db: D1Database,
	userId: string,
	now = new Date()
): Promise<NewSession> {
	const { statement, session } = await sessionStatement(db, userId, now);
	await statement.run();
	return session;
}

/** Cheap shape check so junk cookies never reach the database. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export async function getSessionUser(
	db: D1Database,
	token: string | undefined,
	now = new Date()
): Promise<SessionUser | null> {
	if (!token || !TOKEN_RE.test(token)) return null;
	const row = await db
		.prepare(
			`SELECT u.id, u.household_id, u.name, u.email, u.role
			 FROM sessions s JOIN users u ON u.id = s.user_id
			 WHERE s.token_hash = ? AND s.expires_at > ?`
		)
		.bind(await sha256Hex(token), now.toISOString())
		.first<UserRow>();
	return row ? toSessionUser(row) : null;
}

export async function deleteSession(db: D1Database, token: string | undefined): Promise<void> {
	if (!token || !TOKEN_RE.test(token)) return;
	await db
		.prepare('DELETE FROM sessions WHERE token_hash = ?')
		.bind(await sha256Hex(token))
		.run();
}

export function setSessionCookie(cookies: Cookies, url: URL, session: NewSession): void {
	cookies.set(SESSION_COOKIE, session.token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		expires: new Date(session.expiresAt)
	});
}

export function clearSessionCookie(cookies: Cookies, url: URL): void {
	cookies.delete(SESSION_COOKIE, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:'
	});
}

// --- First-run setup ----------------------------------------------------------

export async function needsSetup(db: D1Database): Promise<boolean> {
	return (await db.prepare('SELECT 1 FROM users LIMIT 1').first()) === null;
}

export type Authenticated = { user: SessionUser; session: NewSession };

/** Creates the first household and its owner. Refuses once any user exists. */
export async function setupHousehold(
	db: D1Database,
	input: Record<string, unknown>,
	now = new Date()
): Promise<Result<Authenticated>> {
	if (!(await needsSetup(db))) return fail(403, 'This Menu is already set up. Sign in instead.');

	const householdName = cleanName(input.householdName);
	const name = cleanName(input.name);
	const email = cleanIdentifier(input);
	const passwordError = checkPassword(input.password);
	if (!householdName) return fail(400, 'Give your household a name.');
	if (!name) return fail(400, 'Tell us your name.');
	if (!email) return fail(400, INVALID_IDENTIFIER);
	if (passwordError) return fail(400, passwordError);

	const householdId = crypto.randomUUID();
	const userId = crypto.randomUUID();
	const passwordHash = await hashPassword(input.password as string);
	const created = now.toISOString();
	const { statement: insertSession, session } = await sessionStatement(db, userId, now);

	// One transaction, every insert guarded by "no users yet", so two people
	// racing through setup can't both become owners.
	const [, insertUser] = await db.batch([
		db
			.prepare(
				`INSERT INTO households (id, name, created_at)
				 SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`
			)
			.bind(householdId, householdName, created),
		db
			.prepare(
				`INSERT INTO users (id, household_id, email, name, password_hash, role, created_at)
				 SELECT ?1, ?2, ?3, ?4, ?5, 'owner', ?6
				 WHERE NOT EXISTS (SELECT 1 FROM users)
				   AND EXISTS (SELECT 1 FROM households WHERE id = ?2)`
			)
			.bind(userId, householdId, email, name, passwordHash, created),
		insertSession
	]);
	if (insertUser.meta.changes !== 1) {
		return fail(403, 'This Menu is already set up. Sign in instead.');
	}

	return ok({
		user: { id: userId, householdId, name, email, role: 'owner' },
		session
	});
}

// --- Login --------------------------------------------------------------------

let dummyHash: Promise<string> | undefined;

export async function login(
	db: D1Database,
	input: Record<string, unknown>,
	now = new Date()
): Promise<Result<Authenticated>> {
	const email = cleanIdentifier(input);
	const password = typeof input.password === 'string' ? input.password : '';
	const rejected = fail(401, "That email or username and password don't match.");
	if (!email || !password || password.length > MAX_PASSWORD_LENGTH) return rejected;

	const row = await db
		.prepare('SELECT id, household_id, name, email, role, password_hash FROM users WHERE email = ?')
		.bind(email)
		.first<UserRow & { password_hash: string }>();

	if (!row) {
		// Spend the same PBKDF2 time so response timing doesn't reveal accounts.
		dummyHash ??= hashPassword(generateToken());
		await verifyPassword(password, await dummyHash);
		return rejected;
	}
	if (!(await verifyPassword(password, row.password_hash))) return rejected;

	// Housekeeping: drop this user's stale sessions while we're here.
	await db
		.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?')
		.bind(row.id, now.toISOString())
		.run();
	const session = await createSession(db, row.id, now);
	return ok({ user: toSessionUser(row), session });
}

// --- Me -----------------------------------------------------------------------

export type Household = { id: string; name: string; weekStart: 'mon' | 'sun'; syncVersion: number };

export async function getHousehold(db: D1Database, householdId: string): Promise<Household | null> {
	const row = await db
		.prepare('SELECT id, name, week_start, sync_version FROM households WHERE id = ?')
		.bind(householdId)
		.first<{ id: string; name: string; week_start: 'mon' | 'sun'; sync_version: number }>();
	return row
		? { id: row.id, name: row.name, weekStart: row.week_start, syncVersion: row.sync_version }
		: null;
}

// --- Invites ------------------------------------------------------------------

export type CreatedInvite = { id: string; code: string; invitePath: string; expiresAt: string };

export async function createInvite(
	db: D1Database,
	user: SessionUser,
	now = new Date()
): Promise<CreatedInvite> {
	const id = crypto.randomUUID();
	const code = generateToken();
	const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
	await db
		.prepare(
			`INSERT INTO invites (id, household_id, code_hash, created_by, role, expires_at, created_at)
			 VALUES (?, ?, ?, ?, 'member', ?, ?)`
		)
		.bind(id, user.householdId, await sha256Hex(code), user.id, expiresAt, now.toISOString())
		.run();
	return { id, code, invitePath: `/invite/${code}`, expiresAt };
}

export type InviteStatus = 'pending' | 'used' | 'expired';

export type InviteSummary = {
	id: string;
	role: Role;
	status: InviteStatus;
	createdAt: string;
	expiresAt: string;
	createdBy: string | null;
	usedAt: string | null;
	usedBy: string | null;
};

/** The household's invites, newest first. Raw codes are never stored, so never listed. */
export async function listInvites(
	db: D1Database,
	householdId: string,
	now = new Date()
): Promise<InviteSummary[]> {
	const { results } = await db
		.prepare(
			`SELECT i.id, i.role, i.created_at, i.expires_at, i.used_at,
			        creator.name AS created_by_name, redeemer.name AS used_by_name
			 FROM invites i
			 LEFT JOIN users creator ON creator.id = i.created_by
			 LEFT JOIN users redeemer ON redeemer.id = i.used_by
			 WHERE i.household_id = ?
			 ORDER BY i.created_at DESC`
		)
		.bind(householdId)
		.all<{
			id: string;
			role: Role;
			created_at: string;
			expires_at: string;
			used_at: string | null;
			created_by_name: string | null;
			used_by_name: string | null;
		}>();
	const nowIso = now.toISOString();
	return results.map((row) => ({
		id: row.id,
		role: row.role,
		status: row.used_at ? 'used' : row.expires_at <= nowIso ? 'expired' : 'pending',
		createdAt: row.created_at,
		expiresAt: row.expires_at,
		createdBy: row.created_by_name,
		usedAt: row.used_at,
		usedBy: row.used_by_name
	}));
}

/** Deletes an unused invite from the caller's household. */
export async function revokeInvite(
	db: D1Database,
	householdId: string,
	inviteId: string
): Promise<Result<null>> {
	const { meta } = await db
		.prepare('DELETE FROM invites WHERE id = ? AND household_id = ? AND used_at IS NULL')
		.bind(inviteId, householdId)
		.run();
	if (meta.changes === 1) return ok(null);
	const used = await db
		.prepare('SELECT 1 FROM invites WHERE id = ? AND household_id = ?')
		.bind(inviteId, householdId)
		.first();
	// Another household's invite gets the same 404 as a missing one.
	return used ? fail(409, 'That invite has already been used.') : fail(404, 'Invite not found.');
}

type InviteRow = {
	id: string;
	household_id: string;
	household_name: string;
	expires_at: string;
	used_at: string | null;
};

async function findInvite(db: D1Database, code: string): Promise<InviteRow | null> {
	if (!TOKEN_RE.test(code)) return null;
	return db
		.prepare(
			`SELECT i.id, i.household_id, h.name AS household_name, i.expires_at, i.used_at
			 FROM invites i JOIN households h ON h.id = i.household_id
			 WHERE i.code_hash = ?`
		)
		.bind(await sha256Hex(code))
		.first<InviteRow>();
}

function inviteProblem(invite: InviteRow | null, now: Date): Result<never> | null {
	if (!invite) return fail(404, "We couldn't find that invite. Check the link and try again.");
	if (invite.used_at) return fail(410, 'This invite has already been used.');
	if (invite.expires_at <= now.toISOString()) return fail(410, 'This invite has expired.');
	return null;
}

export type InviteCheck = { valid: true; householdName: string; expiresAt: string };

/** Validates an invite code without consuming it. */
export async function checkInvite(
	db: D1Database,
	code: string,
	now = new Date()
): Promise<Result<InviteCheck>> {
	const invite = await findInvite(db, code);
	const problem = inviteProblem(invite, now);
	if (problem || !invite) return problem ?? fail(404, 'Invite not found.');
	return ok({ valid: true, householdName: invite.household_name, expiresAt: invite.expires_at });
}

/** Redeems an invite: creates the member, consumes the code and signs them in. */
export async function registerWithInvite(
	db: D1Database,
	input: Record<string, unknown>,
	now = new Date()
): Promise<Result<Authenticated>> {
	const code = typeof input.code === 'string' ? input.code : '';
	const invite = await findInvite(db, code);
	const problem = inviteProblem(invite, now);
	if (problem || !invite) return problem ?? fail(404, 'Invite not found.');

	const name = cleanName(input.name);
	const email = cleanIdentifier(input);
	const passwordError = checkPassword(input.password);
	if (!name) return fail(400, 'Tell us your name.');
	if (!email) return fail(400, INVALID_IDENTIFIER);
	if (passwordError) return fail(400, passwordError);

	const taken = await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
	if (taken) return fail(409, 'That email or username already has an account. Sign in instead.');

	const userId = crypto.randomUUID();
	const passwordHash = await hashPassword(input.password as string);
	const nowIso = now.toISOString();
	const { statement: insertSession, session } = await sessionStatement(db, userId, now);

	// One transaction. The user row only appears if the invite is still unused
	// and unexpired at commit time; everything after it is guarded on that row,
	// so a second redemption of the same code changes nothing.
	let insertUser: D1Result;
	try {
		[insertUser] = await db.batch([
			db
				.prepare(
					`INSERT INTO users (id, household_id, email, name, password_hash, role, created_at)
					 SELECT ?1, household_id, ?2, ?3, ?4, role, ?5 FROM invites
					 WHERE id = ?6 AND used_at IS NULL AND expires_at > ?5`
				)
				.bind(userId, email, name, passwordHash, nowIso, invite.id),
			db
				.prepare(
					`UPDATE invites SET used_by = ?1, used_at = ?2
					 WHERE id = ?3 AND used_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?1)`
				)
				.bind(userId, nowIso, invite.id),
			insertSession,
			db
				.prepare(
					`UPDATE households SET sync_version = sync_version + 1
					 WHERE id = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?2)`
				)
				.bind(invite.household_id, userId)
		]);
	} catch (err) {
		if (isUniqueEmailError(err)) {
			return fail(409, 'That email or username already has an account. Sign in instead.');
		}
		throw err;
	}
	if (insertUser.meta.changes !== 1) return fail(410, 'This invite has already been used.');

	const user = await db
		.prepare('SELECT id, household_id, name, email, role FROM users WHERE id = ?')
		.bind(userId)
		.first<UserRow>();
	if (!user) throw new Error('Registered user vanished');
	return ok({ user: toSessionUser(user), session });
}
