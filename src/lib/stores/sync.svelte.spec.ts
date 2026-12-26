import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNC_INTERVAL_MS, SyncStore } from './sync.svelte';

class FakeTarget extends EventTarget {
	visibilityState: DocumentVisibilityState = 'visible';
	fire(type: string) {
		this.dispatchEvent(new Event(type));
	}
}

function setup(versions: (number | 'offline' | 401)[]) {
	const doc = new FakeTarget();
	const win = new FakeTarget();
	const queue = [...versions];
	const fetch = vi.fn(async () => {
		const next = queue.length > 1 ? queue.shift()! : queue[0];
		if (next === 'offline') throw new TypeError('Failed to fetch');
		if (next === 401) return new Response('{}', { status: 401 });
		return Response.json({ syncVersion: next, serverTime: new Date().toISOString() });
	});
	const store = new SyncStore({
		fetch: fetch as unknown as typeof globalThis.fetch,
		document: doc as unknown as Document,
		window: win as unknown as Window
	});
	return { store, fetch, doc, win };
}

/** Lets pending fetch/json promises settle under fake timers. */
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('SyncStore', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('checks immediately on start and records a baseline without notifying', async () => {
		const { store, fetch } = setup([1]);
		const listener = vi.fn();
		store.onChange(listener);
		store.start();
		await flush();
		expect(fetch).toHaveBeenCalledWith('/api/sync', expect.objectContaining({ cache: 'no-store' }));
		expect(store.version).toBe(1);
		expect(store.status).toBe('synced');
		expect(store.lastSyncedAt).toBeTypeOf('number');
		expect(listener).not.toHaveBeenCalled();
		store.stop();
	});

	it('polls every 12 seconds and notifies when the version advances', async () => {
		const { store, fetch } = setup([1, 1, 3]);
		const listener = vi.fn();
		store.onChange(listener);
		store.start();
		await flush();

		expect(SYNC_INTERVAL_MS).toBe(12_000);
		await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(listener).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(listener).toHaveBeenCalledExactlyOnceWith(3, 1);
		expect(store.version).toBe(3);
		store.stop();
	});

	it('pauses while hidden and checks right away when the tab returns', async () => {
		const { store, fetch, doc } = setup([1, 2]);
		const listener = vi.fn();
		store.onChange(listener);
		store.start();
		await flush();

		doc.visibilityState = 'hidden';
		doc.fire('visibilitychange');
		await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
		expect(fetch).toHaveBeenCalledTimes(1);

		doc.visibilityState = 'visible';
		doc.fire('visibilitychange');
		await flush();
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(listener).toHaveBeenCalledWith(2, 1);
		store.stop();
	});

	it('does not check on start while hidden', async () => {
		const { store, fetch, doc } = setup([1]);
		doc.visibilityState = 'hidden';
		store.start();
		await flush();
		expect(fetch).not.toHaveBeenCalled();
		store.stop();
	});

	it('goes offline on network failure and catches up when back online', async () => {
		const { store, fetch, win } = setup(['offline', 5]);
		store.start();
		await flush();
		expect(store.status).toBe('offline');
		expect(store.version).toBeNull();

		win.fire('online');
		await flush();
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(store.status).toBe('synced');
		expect(store.version).toBe(5);

		win.fire('offline');
		expect(store.status).toBe('offline');
		store.stop();
	});

	it('reports signed-out on 401', async () => {
		const { store } = setup([401]);
		await store.check();
		expect(store.status).toBe('signed-out');
	});

	it('shares one request between overlapping checks', async () => {
		const { store, fetch } = setup([1]);
		await Promise.all([store.check(), store.check(), store.check()]);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('stops polling and listening after stop()', async () => {
		const { store, fetch, doc, win } = setup([1]);
		const stop = store.start();
		await flush();
		stop();
		await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2);
		doc.fire('visibilitychange');
		win.fire('online');
		await flush();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('unsubscribes listeners', async () => {
		const { store } = setup([1, 2]);
		const listener = vi.fn();
		const off = store.onChange(listener);
		await store.check();
		off();
		await store.check();
		expect(listener).not.toHaveBeenCalled();
	});
});
