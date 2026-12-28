// onnxruntime-web's package.json exports ./wasm without a types field, so
// moduleResolution: bundler misses the ambient declaration in its types.d.ts.
declare module 'onnxruntime-web/wasm' {
	export * from 'onnxruntime-common';
}
