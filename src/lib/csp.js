// The Content Security Policy, shared by vite.config.ts (SvelteKit's csp, which
// adds a nonce for its inline hydration script on every rendered page) and
// hooks.server.ts (the same policy on any other response that has none).
//
// Beyond 'self': the food cutout's worker compiles WebAssembly from jsDelivr
// and downloads its model from Hugging Face, whose /resolve/ URLs redirect to
// *.hf.co CDNs. Svelte sets inline style="" attributes, so styles allow inline.

/** @typedef {NonNullable<NonNullable<import('@sveltejs/kit/vite').Config['csp']>['directives']>} CspDirectives */

/** ORT_WASM_PATHS in cutout-model.ts: the one pinned package, not all of jsDelivr. */
const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/';

/** @type {CspDirectives} */
export const CSP_DIRECTIVES = {
	'default-src': ['self'],
	'script-src': ['self', 'wasm-unsafe-eval', ORT_DIST],
	'worker-src': ['self', 'blob:'],
	'img-src': ['self', 'blob:', 'data:'],
	'style-src': ['self', 'unsafe-inline'],
	'connect-src': ['self', 'https://huggingface.co', 'https://*.hf.co', ORT_DIST],
	'font-src': ['self'],
	'manifest-src': ['self'],
	'object-src': ['none'],
	'base-uri': ['self'],
	'form-action': ['self'],
	'frame-ancestors': ['none']
};

const KEYWORDS = new Set([
	'self',
	'none',
	'unsafe-inline',
	'unsafe-eval',
	'wasm-unsafe-eval',
	'strict-dynamic',
	'unsafe-hashes',
	'report-sample'
]);

/**
 * The directives as a header value, keywords quoted as SvelteKit quotes them.
 * @param {CspDirectives} directives
 */
export function serializeCsp(directives = CSP_DIRECTIVES) {
	return Object.entries(directives)
		.map(([name, values]) => {
			const list = /** @type {string[]} */ (values).map((v) => (KEYWORDS.has(v) ? `'${v}'` : v));
			return [name, ...list].join(' ');
		})
		.join('; ');
}
