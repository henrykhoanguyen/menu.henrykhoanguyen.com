// Household sync: polls GET /api/sync and tells listeners when another
// member's write has moved the household's sync version, so views can refetch.
// Polling pauses while the tab is hidden and catches up on focus or reconnect.

export const SYNC_INTERVAL_MS = 12_000;

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'signed-out' | 'error';
export type SyncListener = (version: number, previous: number) => void;

type SyncOptions = {
	fetch?: typeof fetch;
	intervalMs?: number;
	/** Injected for tests; default to the browser globals. */
	document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
	window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
};

export class SyncStore {
	version = $state<number | null>(null);
	/** Epoch ms of the last successful check. */
	lastSyncedAt = $state<number | null>(null);
	status = $state<SyncStatus>('idle');

	#listeners: SyncListener[] = [];
	#timer: ReturnType<typeof setInterval> | undefined;
	#inflight: Promise<void> | undefined;
	#detach: (() => void) | undefined;
	#options: SyncOptions;

	constructor(options: SyncOptions = {}) {
		this.#options = options;
	}

	get #doc() {
		return this.#options.document ?? (typeof document === 'undefined' ? undefined : document);
	}

	get #win() {
		return this.#options.window ?? (typeof window === 'undefined' ? undefined : window);
	}

	#visible() {
		return (this.#doc?.visibilityState ?? 'visible') === 'visible';
	}

	/** Registers a listener for version advances; returns its unsubscribe. */
	onChange(listener: SyncListener): () => void {
		this.#listeners = [...this.#listeners, listener];
		return () => {
			this.#listeners = this.#listeners.filter((l) => l !== listener);
		};
	}

	/** Fetches the current version now. Concurrent calls share one request. */
	check(): Promise<void> {
		this.#inflight ??= this.#fetchVersion().finally(() => (this.#inflight = undefined));
		return this.#inflight;
	}

	async #fetchVersion(): Promise<void> {
		const doFetch = this.#options.fetch ?? fetch;
		this.status = 'syncing';
		let response: Response;
		try {
			response = await doFetch('/api/sync', {
				headers: { accept: 'application/json' },
				cache: 'no-store',
				credentials: 'same-origin'
			});
		} catch {
			this.status = 'offline';
			return;
		}
		if (response.status === 401) {
			this.status = 'signed-out';
			return;
		}
		if (!response.ok) {
			this.status = 'error';
			return;
		}
		const body = (await response.json().catch(() => null)) as { syncVersion?: unknown } | null;
		if (typeof body?.syncVersion !== 'number') {
			this.status = 'error';
			return;
		}
		const previous = this.version;
		this.version = body.syncVersion;
		this.lastSyncedAt = Date.now();
		this.status = 'synced';
		// The first answer is a baseline, not news.
		if (previous !== null && body.syncVersion > previous) {
			for (const listener of this.#listeners) listener(body.syncVersion, previous);
		}
	}

	/** Starts polling and listening for focus/online. Returns `stop`. */
	start(): () => void {
		if (this.#detach) return () => this.stop();
		const doc = this.#doc;
		const win = this.#win;

		const onVisibility = () => {
			if (this.#visible()) void this.check();
		};
		const onOnline = () => void this.check();
		const onOffline = () => (this.status = 'offline');

		doc?.addEventListener('visibilitychange', onVisibility);
		win?.addEventListener('online', onOnline);
		win?.addEventListener('offline', onOffline);
		this.#timer = setInterval(() => {
			if (this.#visible()) void this.check();
		}, this.#options.intervalMs ?? SYNC_INTERVAL_MS);

		this.#detach = () => {
			clearInterval(this.#timer);
			doc?.removeEventListener('visibilitychange', onVisibility);
			win?.removeEventListener('online', onOnline);
			win?.removeEventListener('offline', onOffline);
		};

		if (this.#visible()) void this.check();
		return () => this.stop();
	}

	stop(): void {
		this.#detach?.();
		this.#detach = undefined;
		this.#timer = undefined;
	}
}

/** The app-wide store; the root layout starts it once someone is signed in. */
export const sync = new SyncStore();
