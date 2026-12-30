import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { CSP_DIRECTIVES } from './src/lib/csp.js';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			preprocess: vitePreprocess(),
			// Unit tests bring their own bindings, so they skip the adapter's local
			// ones. The state directory is the one wrangler's migrations write to.
			adapter: process.env.VITEST
				? undefined
				: adapter({ persistState: { path: '.wrangler/state' } }),
			alias: { $lib: 'src/lib' },
			// A nonce per rendered page lets SvelteKit's inline scripts (and the theme
			// script in app.html) run under the policy; see src/lib/csp.js.
			csp: { mode: 'auto', directives: CSP_DIRECTIVES }
		})
	],
	// The food cutout runs ONNX Runtime Web in a module Web Worker. Its
	// WebAssembly is never bundled: the worker points ort.env.wasm.wasmPaths at
	// jsDelivr, and the model comes from Hugging Face (see cutout-model.ts).
	worker: { format: 'es' },
	// Pre-bundling would rewrite the runtime's own dynamic import of its loader.
	optimizeDeps: { exclude: ['onnxruntime-web'] },
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		environment: 'node',
		alias: { 'cloudflare:workers': '/src/lib/server/testing-workers.ts' }
	}
});
