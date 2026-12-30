// Keeps the screen on while someone cooks. The browser drops a screen wake lock
// whenever the page is hidden, so it is asked for again each time the page
// comes back. Where wake locks are missing or refused, nothing happens.

type WakeLockOptions = {
	/** Injected for tests; default to the browser globals. */
	navigator?: { wakeLock?: Pick<WakeLock, 'request'> };
	document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
};

/**
 * Holds a screen wake lock until the returned `stop` is called. `onchange`
 * hears whether the lock is held right now.
 */
export function keepScreenAwake(
	onchange: (held: boolean) => void,
	options: WakeLockOptions = {}
): () => void {
	const nav: WakeLockOptions['navigator'] = options.navigator ?? navigator;
	const doc = options.document ?? document;
	const wakeLock = nav?.wakeLock;
	if (!wakeLock) return () => {};

	let sentinel: WakeLockSentinel | null = null;
	// Bumps on every request and on stop, so a late answer is let go, not kept.
	let seq = 0;

	async function acquire() {
		if (sentinel || doc.visibilityState !== 'visible') return;
		const id = ++seq;
		let lock: WakeLockSentinel;
		try {
			lock = await wakeLock!.request('screen');
		} catch {
			return; // Refused, e.g. by battery saver.
		}
		if (id !== seq) {
			lock.release().catch(() => {});
			return;
		}
		sentinel = lock;
		lock.addEventListener('release', () => {
			if (sentinel !== lock) return;
			sentinel = null;
			onchange(false);
		});
		onchange(true);
	}

	const onVisibility = () => void acquire();
	doc.addEventListener('visibilitychange', onVisibility);
	void acquire();

	return () => {
		seq++;
		doc.removeEventListener('visibilitychange', onVisibility);
		const lock = sentinel;
		if (!lock) return;
		sentinel = null;
		lock.release().catch(() => {});
		onchange(false);
	};
}
