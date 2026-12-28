// Runs the food cutout's model off the main thread. The page starts one worker
// per cutout and terminates it straight after, so the WebAssembly heap (a few
// hundred MB at peak) goes back to the OS instead of staying with the tab,
// which is what got mobile Safari killing the page.
//
// In: a 320x320 RGBA photo. Out: progress while the model downloads, word that
// it's cutting, then a 320x320 alpha mask; or an error message.

/// <reference lib="webworker" />

import * as ort from 'onnxruntime-web/wasm';
import {
	MODEL_CACHE,
	MODEL_EDGE,
	MODEL_URL,
	ORT_WASM_PATHS,
	normalizeMask,
	readWithProgress,
	toTensorData,
	verifyModel,
	type WorkerReply,
	type WorkerRequest
} from './cutout-model';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const reply = (message: WorkerReply, transfer: Transferable[] = []) =>
	scope.postMessage(message, transfer);

/** The verified model bytes, from Cache Storage or, the first time, the network. */
async function modelBytes(): Promise<Uint8Array> {
	const cache =
		typeof caches !== 'undefined' ? await caches.open(MODEL_CACHE).catch(() => null) : null;
	const hit = await cache?.match(MODEL_URL);
	if (hit) {
		const bytes = new Uint8Array(await hit.arrayBuffer());
		try {
			await verifyModel(bytes);
			return bytes;
		} catch {
			await cache?.delete(MODEL_URL);
		}
	}
	const response = await fetch(MODEL_URL);
	if (!response.ok) throw new Error(`The food finder download failed (HTTP ${response.status}).`);
	const bytes = await readWithProgress(response, (progress) =>
		reply({ type: 'progress', progress })
	);
	await verifyModel(bytes);
	await cache
		?.put(
			MODEL_URL,
			new Response(bytes as Uint8Array<ArrayBuffer>, {
				headers: { 'content-type': 'application/octet-stream' }
			})
		)
		.catch(() => {});
	return bytes;
}

async function segment({ rgba }: WorkerRequest): Promise<ArrayBuffer> {
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.proxy = false;
	ort.env.wasm.wasmPaths = ORT_WASM_PATHS;
	const session = await ort.InferenceSession.create(await modelBytes(), {
		executionProviders: ['wasm'],
		enableCpuMemArena: false,
		enableMemPattern: false,
		graphOptimizationLevel: 'all'
	});
	reply({ type: 'cutting' });
	try {
		const input = new ort.Tensor('float32', toTensorData(new Uint8ClampedArray(rgba)), [
			1,
			3,
			MODEL_EDGE,
			MODEL_EDGE
		]);
		const outputs = await session.run({ [session.inputNames[0]]: input });
		const output = outputs[session.outputNames[0]];
		const mask = normalizeMask(output.data as Float32Array);
		for (const tensor of Object.values(outputs)) tensor.dispose();
		return mask.buffer as ArrayBuffer;
	} finally {
		await session.release();
	}
}

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
	try {
		const mask = await segment(event.data);
		reply({ type: 'mask', mask }, [mask]);
	} catch (err) {
		reply({ type: 'error', message: String((err as Error)?.message ?? err) });
	}
};
