// Reading request and upstream bodies without trusting their size: every read
// stops at a byte cap, whatever Content-Length claims.

/** Lets go of a body that won't be read, so the connection isn't held open. */
export async function discard(response: Response): Promise<void> {
	await response.body?.cancel().catch(() => {});
}

/** The lowercase media type, without parameters such as charset. */
export const mimeOf = (response: Response) =>
	(response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

/**
 * Reads at most `limit` bytes of `body`. Once it goes over, the rest is
 * cancelled and the result is null, or the first `limit` bytes with `truncate`.
 */
export async function readCapped(
	body: ReadableStream<Uint8Array>,
	limit: number,
	truncate = false
): Promise<Uint8Array<ArrayBuffer> | null> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		const over = total + value.byteLength > limit;
		if (over) {
			await reader.cancel().catch(() => {});
			if (!truncate) return null;
		}
		const chunk = over ? value.subarray(0, limit - total) : value;
		total += chunk.byteLength;
		chunks.push(chunk);
		if (over) break;
	}
	const bytes = new Uint8Array(new ArrayBuffer(total));
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** The body as UTF-8 text, '' without one; null when it is over `limit` bytes. */
export async function readTextCapped(
	source: Request | Response,
	limit: number
): Promise<string | null> {
	if (!source.body) return '';
	const bytes = await readCapped(source.body, limit);
	return bytes && new TextDecoder().decode(bytes);
}

/** Plenty for the sign-in and invite forms, which are open to anyone. */
export const MAX_FORM_BYTES = 64 * 1024;

/** The body as a form, whatever its declared length; null when it is over `limit` bytes. */
export async function readFormCapped(request: Request, limit: number): Promise<FormData | null> {
	const bytes = request.body ? await readCapped(request.body, limit) : new Uint8Array();
	if (!bytes) return null;
	const type = request.headers.get('content-type') ?? '';
	return new Response(bytes, { headers: { 'content-type': type } }).formData();
}
