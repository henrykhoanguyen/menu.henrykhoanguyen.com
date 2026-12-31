/// <reference types="node" />
// Test-only helpers: an in-memory D1 stand-in on Node's built-in SQLite, an
// in-memory R2 bucket, and a fake RequestEvent for calling hooks and route
// handlers directly. Never import this from app code.

import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { SESSION_COOKIE, createSession, type SessionUser } from './auth';

const MIGRATIONS_DIR = new URL('../../../migrations/', import.meta.url);

type Meta = D1Result['meta'];

function toSqlValue(value: unknown): SQLInputValue {
	if (value === undefined) throw new TypeError('D1_TYPE_ERROR: undefined is not a supported type');
	if (typeof value === 'boolean') return value ? 1 : 0;
	return value as SQLInputValue;
}

class TestStatement {
	constructor(
		private readonly db: TestD1,
		readonly sql: string,
		readonly params: SQLInputValue[] = []
	) {}

	bind(...values: unknown[]): TestStatement {
		return new TestStatement(this.db, this.sql, values.map(toSqlValue));
	}

	/** Runs synchronously so a batch can wrap several statements in one transaction. */
	execute(): { results: Record<string, unknown>[]; meta: Meta } {
		const sqlite = this.db.sqlite;
		const stmt = sqlite.prepare(this.sql);
		let results: Record<string, unknown>[] = [];
		let lastRowId = 0;
		if (stmt.columns().length > 0) {
			results = stmt.all(...this.params) as Record<string, unknown>[];
		} else {
			lastRowId = Number(stmt.run(...this.params).lastInsertRowid);
		}
		const { c } = sqlite.prepare('SELECT changes() AS c').get() as { c: number };
		// changes() keeps the last write's count across reads; only report it for writes.
		const changes = /^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(this.sql) ? c : 0;
		const meta = {
			duration: 0,
			size_after: 0,
			rows_read: results.length,
			rows_written: changes,
			last_row_id: lastRowId,
			changed_db: changes > 0,
			changes
		} as Meta;
		return { results, meta };
	}

	async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
		await Promise.resolve();
		const row = this.execute().results[0];
		if (!row) return null;
		return (column ? row[column] : row) as T;
	}

	async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		await Promise.resolve();
		const { results, meta } = this.execute();
		return { success: true, results: results as T[], meta };
	}

	async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		return this.all<T>();
	}

	async raw<T = unknown[]>(): Promise<T[]> {
		const { results } = await this.all();
		return results.map((row) => Object.values(row)) as T[];
	}
}

export class TestD1 {
	readonly sqlite: DatabaseSync;
	/** Every SQL string prepared, for asserting that guards skip the database. */
	readonly queries: string[] = [];

	constructor() {
		this.sqlite = new DatabaseSync(':memory:');
		this.sqlite.exec('PRAGMA foreign_keys = ON;');
	}

	prepare(sql: string): TestStatement {
		this.queries.push(sql);
		return new TestStatement(this, sql);
	}

	async exec(sql: string): Promise<D1ExecResult> {
		this.sqlite.exec(sql);
		return { count: 1, duration: 0 };
	}

	/** Like D1: all statements commit together or none do. */
	async batch<T = Record<string, unknown>>(statements: TestStatement[]): Promise<D1Result<T>[]> {
		await Promise.resolve();
		this.sqlite.exec('BEGIN');
		try {
			const out = statements.map((s) => {
				const { results, meta } = s.execute();
				return { success: true as const, results: results as T[], meta };
			});
			this.sqlite.exec('COMMIT');
			return out;
		} catch (err) {
			this.sqlite.exec('ROLLBACK');
			throw err;
		}
	}

	get d1(): D1Database {
		return this as unknown as D1Database;
	}
}

/** Every migration file, in the order wrangler applies them (0001_, 0002_, ...). */
function migrationFiles(): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter((name) => name.endsWith('.sql'))
		.sort();
}

/** A fresh in-memory database with all the real migrations applied. */
export function createTestDb(): TestD1 {
	const db = new TestD1();
	for (const name of migrationFiles()) {
		db.sqlite.exec(readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8'));
	}
	return db;
}

type StoredObject = { bytes: Uint8Array; httpMetadata: R2HTTPMetadata; uploaded: Date };

/** The subset of R2Bucket the app uses (put, get, head, delete), kept in a Map. */
export class TestR2 {
	readonly objects = new Map<string, StoredObject>();

	private describe(key: string, stored: StoredObject) {
		return {
			key,
			version: '1',
			size: stored.bytes.byteLength,
			etag: `etag-${key}`,
			httpEtag: `"etag-${key}"`,
			uploaded: stored.uploaded,
			httpMetadata: stored.httpMetadata,
			customMetadata: {},
			storageClass: 'Standard',
			checksums: { toJSON: () => ({}) },
			writeHttpMetadata(headers: Headers) {
				if (stored.httpMetadata.contentType) {
					headers.set('content-type', stored.httpMetadata.contentType);
				}
			}
		};
	}

	async put(
		key: string,
		value: ArrayBuffer | ArrayBufferView | string | Blob | null,
		options: R2PutOptions = {}
	) {
		let bytes: Uint8Array;
		if (value === null) bytes = new Uint8Array();
		else if (typeof value === 'string') bytes = new TextEncoder().encode(value);
		else if (value instanceof Blob) bytes = new Uint8Array(await value.arrayBuffer());
		else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value.slice(0));
		else
			bytes = new Uint8Array(
				value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
			);
		const httpMetadata =
			options.httpMetadata instanceof Headers ? {} : { ...(options.httpMetadata ?? {}) };
		const stored = { bytes, httpMetadata, uploaded: new Date() };
		this.objects.set(key, stored);
		return this.describe(key, stored);
	}

	async head(key: string) {
		const stored = this.objects.get(key);
		return stored ? this.describe(key, stored) : null;
	}

	async get(key: string, options: { range?: { offset: number; length: number } } = {}) {
		const stored = this.objects.get(key);
		if (!stored) return null;
		const { offset, length } = options.range ?? { offset: 0, length: stored.bytes.byteLength };
		const bytes = stored.bytes.slice(offset, offset + length);
		return {
			...this.describe(key, stored),
			body: new Blob([bytes]).stream(),
			bodyUsed: false,
			arrayBuffer: async () => bytes.buffer,
			bytes: async () => bytes,
			text: async () => new TextDecoder().decode(bytes),
			json: async () => JSON.parse(new TextDecoder().decode(bytes)),
			blob: async () => new Blob([bytes])
		};
	}

	async delete(keys: string | string[]) {
		for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
	}

	get bucket(): R2Bucket {
		return this as unknown as R2Bucket;
	}
}

export function createTestR2(): TestR2 {
	return new TestR2();
}

type CookieRecord = { value: string; options: NonNullable<Parameters<Cookies['set']>[2]> };

export class TestCookies implements Cookies {
	readonly jar = new Map<string, CookieRecord>();

	constructor(initial: Record<string, string> = {}) {
		for (const [name, value] of Object.entries(initial)) {
			this.jar.set(name, { value, options: { path: '/' } });
		}
	}

	get(name: string) {
		return this.jar.get(name)?.value || undefined;
	}

	getAll() {
		return [...this.jar].map(([name, { value }]) => ({ name, value }));
	}

	set(name: string, value: string, options: CookieRecord['options'] = {}) {
		this.jar.set(name, { value, options });
	}

	delete(name: string, options: CookieRecord['options'] = {}) {
		this.jar.set(name, { value: '', options: { ...options, maxAge: 0 } });
	}

	parse(): never {
		throw new Error('TestCookies.parse is not implemented');
	}

	serialize(name: string, value: string) {
		return `${name}=${value}`;
	}
}

export type TestEventInit = {
	db?: TestD1 | null;
	method?: string;
	body?: unknown;
	cookies?: TestCookies;
	user?: App.Locals['user'];
	params?: Record<string, string>;
	origin?: string;
	/** Sent as multipart/form-data instead of a JSON `body`. */
	form?: FormData;
	/** Raw request body with explicit headers, for malformed-request tests. */
	raw?: { body: BodyInit; headers?: Record<string, string> };
	/** The PHOTOS binding; a fresh empty bucket when omitted, absent when null. */
	r2?: TestR2 | null;
};

function buildRequest(url: URL, method: string, init: TestEventInit): Request {
	if (init.form) return new Request(url, { method, body: init.form });
	if (init.raw) return new Request(url, { method, body: init.raw.body, headers: init.raw.headers });
	return new Request(url, {
		method,
		headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
		body: init.body === undefined ? undefined : JSON.stringify(init.body)
	});
}

/** Enough of a RequestEvent for hooks and +server.ts handlers. */
export function createEvent(path: string, init: TestEventInit = {}): RequestEvent {
	const url = new URL(path, init.origin ?? 'https://menu.test');
	const method = init.method ?? 'GET';
	const request = buildRequest(url, method, init);
	const env: Record<string, unknown> = { DB: (init.db ?? createTestDb()).d1 };
	if (init.r2 !== null) env.PHOTOS = (init.r2 ?? createTestR2()).bucket;
	const event = {
		url,
		request,
		params: init.params ?? {},
		cookies: init.cookies ?? new TestCookies(),
		locals: { user: init.user ?? null },
		platform: init.db === null ? undefined : { env },
		route: { id: null },
		getClientAddress: () => '127.0.0.1',
		setHeaders: () => {},
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false,
		fetch
	};
	return event as unknown as RequestEvent;
}

/** A household with one owner and a live session, inserted directly. */
export async function seedMember(
	db: TestD1,
	name: string,
	email: string
): Promise<{ user: SessionUser; cookies: TestCookies }> {
	const householdId = crypto.randomUUID();
	const userId = crypto.randomUUID();
	db.sqlite
		.prepare('INSERT INTO households (id, name) VALUES (?, ?)')
		.run(householdId, `${name}'s household`);
	db.sqlite
		.prepare(
			`INSERT INTO users (id, household_id, email, name, password_hash, role)
			 VALUES (?, ?, ?, ?, 'x', 'owner')`
		)
		.run(userId, householdId, email, name);
	const session = await createSession(db.d1, userId);
	const user: SessionUser = { id: userId, householdId, name, email, role: 'owner' };
	return { user, cookies: new TestCookies({ [SESSION_COOKIE]: session.token }) };
}
