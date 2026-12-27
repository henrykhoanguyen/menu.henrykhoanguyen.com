import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	resolve: {
		alias: [
			// The food cutout's ONNX runtime, without its 27 MB WebAssembly bundled
			// in: transformers.js fetches that from jsDelivr when a cutout first runs.
			{
				find: /^onnxruntime-web\/webgpu$/,
				replacement: fileURLToPath(
					new URL('./node_modules/onnxruntime-web/dist/ort.webgpu.min.mjs', import.meta.url)
				)
			}
		]
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		environment: 'node'
	}
});
