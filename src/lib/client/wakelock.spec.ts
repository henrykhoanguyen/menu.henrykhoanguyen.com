import { describe, expect, it, vi } from 'vitest';
import { keepScreenAwake } from './wakelock';

class FakeDocument extends EventTarget {
	visibilityState: DocumentVisibilityState = 'visible';
	show(state: DocumentVisibilityState) {
		this.visibilityState = state;
		this.dispatchEvent(new Event('visibilitychange'));
	}
}

class FakeLock extends EventTarget {
	release = vi.fn(async () => {
		this.dispatchEvent(new Event('release'));
	});
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

function setup() {
	const doc = new FakeDocument();
	const locks: FakeLock[] = [];
	const request = vi.fn(async () => {
		const lock = new FakeLock();
		locks.push(lock);
		return lock as unknown as WakeLockSentinel;
	});
	const onchange = vi.fn();
	const start = () =>
		keepScreenAwake(onchange, {
			navigator: { wakeLock: { request } },
			document: doc as unknown as Document
		});
	return { doc, locks, request, onchange, start };
}

describe('keepScreenAwake', () => {
	it('holds a lock, then releases it and stops listening', async () => {
		const { doc, locks, request, onchange, start } = setup();
		const stop = start();
		await flush();
		expect(request).toHaveBeenCalledExactlyOnceWith('screen');
		expect(onchange).toHaveBeenLastCalledWith(true);

		stop();
		expect(locks[0].release).toHaveBeenCalledOnce();
		expect(onchange).toHaveBeenLastCalledWith(false);
		doc.show('visible');
		await flush();
		expect(request).toHaveBeenCalledOnce();
	});

	it('asks again when the page comes back', async () => {
		const { doc, locks, request, onchange, start } = setup();
		start();
		await flush();
		doc.show('hidden');
		await locks[0].release(); // the browser drops it
		expect(onchange).toHaveBeenLastCalledWith(false);
		expect(request).toHaveBeenCalledOnce();

		doc.show('visible');
		await flush();
		expect(request).toHaveBeenCalledTimes(2);
		expect(onchange).toHaveBeenLastCalledWith(true);
	});

	it('lets go of a lock granted after stop', async () => {
		const { locks, onchange, start } = setup();
		start()();
		await flush();
		expect(locks[0].release).toHaveBeenCalledOnce();
		expect(onchange).not.toHaveBeenCalled();
	});

	it('does nothing when wake locks are missing or refused', async () => {
		const { doc, request, onchange, start } = setup();
		keepScreenAwake(onchange, { navigator: {}, document: doc as unknown as Document })();
		request.mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
		const stop = start();
		await flush();
		stop();
		expect(onchange).not.toHaveBeenCalled();
	});
});
