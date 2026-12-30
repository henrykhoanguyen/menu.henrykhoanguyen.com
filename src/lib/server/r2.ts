// Best-effort clean-up of photo objects once their rows are gone.

/** Deletes `keys`. Nothing points at them any more, so a failure is only logged. */
export async function deleteObjects(bucket: R2Bucket | null, keys: string[]): Promise<void> {
	if (!bucket || !keys.length) return;
	try {
		await bucket.delete(keys);
	} catch (err) {
		console.error('R2 delete failed', keys, err);
	}
}
