import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { CSP_DIRECTIVES } from './src/lib/csp.js';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		// A nonce per rendered page lets SvelteKit's inline scripts (and the theme
		// script in app.html) run under the policy; see src/lib/csp.js.
		csp: { mode: 'auto', directives: CSP_DIRECTIVES }
	}
};

export default config;
