/// <reference types="node" />
// Test-only helpers: an in-memory D1 stand-in on Node's built-in SQLite, and
// a fake RequestEvent for calling hooks and route handlers directly. Never
// import this from app code.

import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Cookies, RequestEvent } from '@sveltejs/kit';

const MIGRATION = new URL('../../../migrations/0001_init.sql', import.meta.url);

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

/** A fresh in-memory database with the real migration applied. */
export function createTestDb(): TestD1 {
	const db = new TestD1();
	db.sqlite.exec(readFileSync(MIGRATION, 'utf8'));
	return db;
}

type CookieRecord = { value: string; options: Parameters<Cookies['set']>[2] };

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

	set(name: string, value: string, options: CookieRecord['options']) {
		this.jar.set(name, { value, options });
	}

	delete(name: string, options: CookieRecord['options']) {
		this.jar.set(name, { value: '', options: { ...options, maxAge: 0 } });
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
};

/** Enough of a RequestEvent for hooks and +server.ts handlers. */
export function createEvent(path: string, init: TestEventInit = {}): RequestEvent {
	const url = new URL(path, init.origin ?? 'https://menu.test');
	const method = init.method ?? 'GET';
	const request = new Request(url, {
		method,
		headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
		body: init.body === undefined ? undefined : JSON.stringify(init.body)
	});
	const event = {
		url,
		request,
		params: init.params ?? {},
		cookies: init.cookies ?? new TestCookies(),
		locals: { user: init.user ?? null },
		platform: init.db === null ? undefined : { env: { DB: (init.db ?? createTestDb()).d1 } },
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
