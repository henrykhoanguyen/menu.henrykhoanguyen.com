import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	// The food cutout runs ONNX Runtime Web in a module Web Worker. Its
	// WebAssembly is never bundled: the worker points ort.env.wasm.wasmPaths at
	// jsDelivr, and the model comes from Hugging Face (see cutout-model.ts).
	worker: { format: 'es' },
	// Pre-bundling would rewrite the runtime's own dynamic import of its loader.
	optimizeDeps: { exclude: ['onnxruntime-web'] },
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		environment: 'node'
	}
});
