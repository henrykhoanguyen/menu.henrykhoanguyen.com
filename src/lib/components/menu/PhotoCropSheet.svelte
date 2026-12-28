<script lang="ts">
	// Frame a cover photo on its plate: drag to move it, pinch, scroll or use the
	// slider to zoom. The well shows exactly the square cropAndCompressImage will
	// export (laid in perspective in a bowl or cup), so what sits in the plate
	// here is what the menu shows.
	// "Cut out food" lifts the food off its background, on the device, and sets
	// it on top of the whole plate, as CeramicPlate serves a cutout: framed over
	// the full plate, flat, never clipped to the well, so food can overhang the
	// rim. "Full photo" goes back to the original.
	import { onDestroy, untrack } from 'svelte';
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
	import { cutOutFood, cutoutErrorMessage, type CutoutProgress } from '$lib/client/cutout';
	import {
		DEFAULT_CROP,
		MAX_ZOOM,
		MIN_ZOOM,
		clampPan,
		computeCropRect,
		panCrop,
		zoomCrop,
		type PhotoCrop
	} from '$lib/client/image';
	import { getPlate, isValidPlateShape, wellGeometry, wellPhotoPoint } from '$lib/plates';
	import Sheet from './Sheet.svelte';

	let {
		file,
		plateStyle,
		plateShape = null,
		crop: initialCrop = DEFAULT_CROP,
		cutout: initialCutout = null,
		onapply,
		oncancel
	}: {
		/** The full original photo; every crop starts from it. */
		file: Blob;
		plateStyle: string;
		plateShape?: string | null;
		/** How the photo was last framed: the cutout's crop when `cutout` is set. */
		crop?: PhotoCrop;
		/** A food cutout made from `file` earlier; the sheet opens on it. */
		cutout?: Blob | null;
		/** `cutout` is the transparent food to crop instead of `file`, or null. */
		onapply: (crop: PhotoCrop, cutout: Blob | null) => void | Promise<void>;
		oncancel: () => void;
	} = $props();

	const uid = $props.id();
	const STEP = 0.25;

	const plate = $derived(getPlate(plateStyle));
	const shape = $derived(isValidPlateShape(plateShape) ? plateShape : plate.shape);
	// The same well CeramicPlate serves the photo in.
	const well = $derived(wellGeometry(shape));

	type Shown = { url: string; width: number; height: number };

	let full = $state<Shown | null>(null);
	// The cutout and the crop it was framed with, which Reset returns to.
	let cutout = $state<(Shown & { blob: Blob; framed: PhotoCrop }) | null>(null);
	let mode = $state<'full' | 'cutout'>('full');
	let loadError = $state<string | null>(null);
	// The crop on screen; the other mode's crop waits in `parked`.
	let crop = $state<PhotoCrop>(
		untrack(() => (initialCutout ? { ...DEFAULT_CROP } : { ...initialCrop }))
	);
	let parked: PhotoCrop = { ...DEFAULT_CROP };
	let cutting = $state<CutoutProgress | null>(null);
	let cutoutError = $state<string | null>(null);
	let applying = $state(false);
	let dragging = $state(false);
	let stage = $state<HTMLDivElement>();
	let destroyed = false;

	const shown = $derived(mode === 'cutout' ? cutout : full);
	const photoUrl = $derived(shown?.url ?? null);
	const size = $derived(shown ? { width: shown.width, height: shown.height } : null);
	const busy = $derived(applying || cutting !== null);
	// Where the crop square lands: the well's photo square for a full photo, the
	// whole plate, seen flat, for a cutout.
	const view = $derived(
		mode === 'cutout'
			? { ...well, photo: { x: 0, y: 0, width: 100, height: 100 }, tilt: 1, transform: '' }
			: well
	);

	/** An object URL for `blob`, once the browser has decoded it. */
	async function open(blob: Blob): Promise<Shown> {
		const url = URL.createObjectURL(blob);
		const img = new Image();
		img.src = url;
		try {
			await img.decode();
		} catch (err) {
			URL.revokeObjectURL(url);
			throw err;
		}
		return { url, width: img.naturalWidth, height: img.naturalHeight };
	}

	$effect(() => {
		let live = true;
		let url: string | null = null;
		open(file)
			.then((loaded) => {
				url = loaded.url;
				if (!live) return URL.revokeObjectURL(loaded.url);
				full = loaded;
				if (untrack(() => mode) === 'full') {
					crop = clampPan(
						loaded.width,
						loaded.height,
						untrack(() => crop)
					);
				}
			})
			.catch(() => {
				if (live) loadError = 'That file is not an image this browser can read.';
			});
		return () => {
			live = false;
			if (url) URL.revokeObjectURL(url);
		};
	});

	onDestroy(() => {
		destroyed = true;
		if (cutout) URL.revokeObjectURL(cutout.url);
	});

	/** Puts `next` on the plate, parking the crop it replaces. */
	function show(next: 'full' | 'cutout', nextCrop = parked) {
		if (mode === next) return;
		parked = crop;
		mode = next;
		const target = next === 'cutout' ? cutout : full;
		crop = target ? clampPan(target.width, target.height, nextCrop) : { ...nextCrop };
	}

	async function keepCutout(blob: Blob, framed: PhotoCrop) {
		const loaded = await open(blob);
		if (destroyed) return URL.revokeObjectURL(loaded.url);
		cutout = { ...loaded, blob, framed };
		show('cutout', framed);
	}

	async function cutOut() {
		if (cutout) return show('cutout');
		if (cutting) return;
		cutoutError = null;
		cutting = { stage: 'loading' };
		try {
			const result = await cutOutFood(file, {
				onProgress: (progress) => {
					if (!destroyed) cutting = progress;
				}
			});
			await keepCutout(result.blob, result.crop);
		} catch (err) {
			if (!destroyed) cutoutError = cutoutErrorMessage(err);
		} finally {
			cutting = null;
		}
	}

	// Reopening a cover that was cut out before starts on that cutout.
	$effect(() => {
		const blob = untrack(() => initialCutout);
		if (!blob) return;
		const framed = untrack(() => ({ ...initialCrop }));
		cutting = { stage: 'cutting' };
		keepCutout(blob, framed)
			.catch((err) => (cutoutError = cutoutErrorMessage(err)))
			.finally(() => (cutting = null));
	});

	const cuttingLabel = $derived.by(() => {
		if (!cutting) return null;
		if (cutting.stage === 'cutting') return 'Cutting out food…';
		return cutting.progress === undefined
			? 'Loading model…'
			: `Loading model… ${Math.round(cutting.progress * 100)}%`;
	});

	// The photo laid out in viewBox units so the crop square fills the view's
	// photo square (before the well's perspective transform).
	const layout = $derived.by(() => {
		if (!size) return null;
		const rect = computeCropRect(size.width, size.height, crop);
		const { photo } = view;
		const scale = photo.width / rect.sw;
		return {
			x: photo.x - rect.sx * scale,
			y: photo.y - rect.sy * scale,
			width: size.width * scale,
			height: size.height * scale
		};
	});

	function setZoom(zoom: number, anchorX = 0.5, anchorY = 0.5) {
		if (size) crop = zoomCrop(size.width, size.height, crop, zoom, anchorX, anchorY);
	}

	function pan(dx: number, dy: number) {
		if (size) crop = panCrop(size.width, size.height, crop, dx, dy);
	}

	/**
	 * The frame (the view's photo square) in screen pixels across and down
	 * (foreshortened in a bowl or cup), and a point's place in it.
	 */
	function frame() {
		const box = stage!.getBoundingClientRect();
		const scale = box.width / 100;
		const px = view.photo.width * scale;
		return {
			px,
			py: px * view.tilt,
			at: (x: number, y: number) =>
				wellPhotoPoint(view, (x - box.left) / scale, (y - box.top) / scale)
		};
	}

	// Live pointers for drag and pinch; bookkeeping only, never rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const pointers = new Map<number, { x: number; y: number }>();

	function onpointerdown(event: PointerEvent) {
		if (!size || busy) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		stage!.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		dragging = true;
	}

	function onpointermove(event: PointerEvent) {
		const prev = pointers.get(event.pointerId);
		if (!prev || !size) return;
		const next = { x: event.clientX, y: event.clientY };
		const { px, py, at } = frame();
		if (pointers.size === 1) {
			pan((next.x - prev.x) / px, (next.y - prev.y) / py);
		} else {
			// Pinch: scale by the change in finger spread around their midpoint,
			// and follow the midpoint as it moves.
			const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
			const before = Math.hypot(prev.x - other.x, prev.y - other.y);
			const after = Math.hypot(next.x - other.x, next.y - other.y);
			const [ax, ay] = at((prev.x + other.x) / 2, (prev.y + other.y) / 2);
			if (before > 0) setZoom((crop.zoom * after) / before, ax, ay);
			pan((next.x - prev.x) / 2 / px, (next.y - prev.y) / 2 / py);
		}
		pointers.set(event.pointerId, next);
	}

	function onpointerup(event: PointerEvent) {
		pointers.delete(event.pointerId);
		dragging = pointers.size > 0;
	}

	// Wheel zoom needs a non-passive listener to keep the sheet from scrolling.
	$effect(() => {
		const el = stage;
		if (!el) return;
		const onwheel = (event: WheelEvent) => {
			if (!size || busy) return;
			event.preventDefault();
			const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
			const [ax, ay] = frame().at(event.clientX, event.clientY);
			setZoom(crop.zoom * Math.exp(-delta * 0.002), ax, ay);
		};
		el.addEventListener('wheel', onwheel, { passive: false });
		return () => el.removeEventListener('wheel', onwheel);
	});

	function onkeydown(event: KeyboardEvent) {
		const move: Record<string, [number, number]> = {
			ArrowLeft: [0.05, 0],
			ArrowRight: [-0.05, 0],
			ArrowUp: [0, 0.05],
			ArrowDown: [0, -0.05]
		};
		if (event.key in move) pan(...move[event.key]);
		else if (event.key === '+' || event.key === '=') setZoom(crop.zoom + STEP);
		else if (event.key === '-') setZoom(crop.zoom - STEP);
		else return;
		event.preventDefault();
	}

	async function apply() {
		if (!size || busy) return;
		applying = true;
		try {
			await onapply(
				clampPan(size.width, size.height, crop),
				mode === 'cutout' && cutout ? cutout.blob : null
			);
		} finally {
			applying = false;
		}
	}

	const modeButton =
		'inline-flex min-h-touch flex-1 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium text-muted transition-colors duration-150 hover:text-ink disabled:opacity-50 aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:shadow-plate';
	const stepButton =
		'grid size-11 shrink-0 place-items-center rounded-full border border-line text-ink transition-colors duration-150 hover:border-muted disabled:opacity-40';
</script>

<Sheet open onclose={oncancel} labelledby="{uid}-title">
	<div class="grid gap-5 px-4 pt-2 pb-6 sm:px-6">
		<header>
			<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">Cover photo</p>
			<h2 id="{uid}-title" class="font-display text-2xl leading-tight text-ink">
				Frame it on the plate
			</h2>
			<p class="mt-1 text-sm text-muted">
				{mode === 'cutout'
					? 'Drag to place the food on the plate. Pinch, scroll or use the slider to zoom.'
					: 'Drag to move the food into the well. Pinch, scroll or use the slider to zoom.'}
			</p>
		</header>

		<!-- A two-axis drag-and-zoom surface has no native element; role="application"
		     hands its keys (arrows, plus, minus) to it, and the slider below is the
		     accessible zoom control. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			bind:this={stage}
			role="application"
			tabindex="0"
			aria-label="Photo on the plate. Arrow keys move it, plus and minus zoom."
			aria-describedby="{uid}-zoom-value"
			{onpointerdown}
			{onpointermove}
			{onpointerup}
			onpointercancel={onpointerup}
			{onkeydown}
			class={[
				'relative mx-auto aspect-square w-full max-w-80 touch-none overflow-hidden rounded-card bg-bg select-none',
				size && (dragging ? 'cursor-grabbing' : 'cursor-grab')
			]}
			data-photo-crop
			data-mode={mode}
		>
			{#if layout && photoUrl}
				<!-- The whole photo, faint, so the parts outside the frame stay in view. -->
				<svg viewBox="0 0 100 100" class="absolute inset-0 size-full" aria-hidden="true">
					<g transform={view.transform || undefined}>
						<image href={photoUrl} {...layout} preserveAspectRatio="none" opacity="0.35" />
					</g>
				</svg>
			{/if}
			<CeramicPlate {plateStyle} {plateShape} class="absolute inset-0" />
			{#if layout && photoUrl}
				<svg
					viewBox="0 0 100 100"
					class="pointer-events-none absolute inset-0 size-full"
					aria-hidden="true"
				>
					<defs>
						<clipPath id="{uid}-well"><path d={well.path} /></clipPath>
						<!-- The contact shadow CeramicPlate gives a cutout on the plate. -->
						<filter id="{uid}-contact" x="-20%" y="-20%" width="140%" height="140%">
							<feDropShadow
								dx="0.5"
								dy="0.9"
								stdDeviation="0.9"
								flood-color="#1E1610"
								flood-opacity="0.42"
							/>
						</filter>
					</defs>
					{#if mode === 'cutout'}
						<!-- On top of the plate, unclipped, exactly as CeramicPlate serves it. -->
						<image
							href={photoUrl}
							{...layout}
							preserveAspectRatio="none"
							filter="url(#{uid}-contact)"
							data-crop-photo
							data-cutout
						/>
					{:else}
						<g clip-path="url(#{uid}-well)">
							<g transform={well.transform || undefined}>
								<image href={photoUrl} {...layout} preserveAspectRatio="none" data-crop-photo />
							</g>
						</g>
						<path
							d={well.path}
							fill="none"
							stroke={plate.accent}
							stroke-width="0.8"
							data-well-outline
						/>
					{/if}
				</svg>
			{:else}
				<p
					class="absolute inset-0 grid place-items-center px-8 text-center text-sm text-muted"
					aria-live="polite"
				>
					{loadError ?? 'Getting the photo ready…'}
				</p>
			{/if}
		</div>

		<div class="grid gap-2">
			<div
				class="flex gap-1 rounded-full border border-line bg-bg p-1"
				role="group"
				aria-label="What sits on the plate"
			>
				<button
					type="button"
					class={modeButton}
					aria-pressed={mode === 'full'}
					onclick={() => show('full')}
					disabled={!full || busy}
				>
					Full photo
				</button>
				<button
					type="button"
					class={[modeButton, cutting && 'disabled:cursor-progress']}
					aria-pressed={mode === 'cutout'}
					aria-busy={cutting !== null}
					onclick={cutOut}
					disabled={!full || busy}
				>
					{cuttingLabel ?? 'Cut out food'}
				</button>
			</div>
			<p class="min-h-4 text-xs text-muted" aria-live="polite" data-cutout-status>
				{#if cutoutError}
					<span class="text-accent" aria-hidden="true">●</span>
					{cutoutError}
				{:else if mode === 'cutout'}
					The food sits on top of the plate. Drag or zoom to place it.
				{:else if !cutout}
					Cutting out runs on this phone or computer. The first time downloads a model.
				{/if}
			</p>
		</div>

		<div class="grid gap-3">
			<div class="flex items-center gap-2">
				<button
					type="button"
					class={stepButton}
					onclick={() => setZoom(crop.zoom - STEP)}
					disabled={!size || busy || crop.zoom <= MIN_ZOOM}
					aria-label="Zoom out"
				>
					<svg
						viewBox="0 0 24 24"
						class="size-5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
						aria-hidden="true"
					>
						<path d="M5 12h14" />
					</svg>
				</button>
				<label for="{uid}-zoom" class="sr-only">Zoom</label>
				<input
					id="{uid}-zoom"
					type="range"
					min={MIN_ZOOM}
					max={MAX_ZOOM}
					step="0.01"
					value={crop.zoom}
					oninput={(event) => setZoom(event.currentTarget.valueAsNumber)}
					disabled={!size || busy}
					aria-valuetext="{crop.zoom.toFixed(1)} times"
					class="min-h-touch flex-1 accent-accent"
				/>
				<button
					type="button"
					class={stepButton}
					onclick={() => setZoom(crop.zoom + STEP)}
					disabled={!size || busy || crop.zoom >= MAX_ZOOM}
					aria-label="Zoom in"
				>
					<svg
						viewBox="0 0 24 24"
						class="size-5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
						aria-hidden="true"
					>
						<path d="M12 5v14M5 12h14" />
					</svg>
				</button>
			</div>
			<div class="flex items-center justify-between gap-2">
				<span id="{uid}-zoom-value" class="text-xs text-muted tabular-nums">
					{crop.zoom.toFixed(1)}×
				</span>
				<button
					type="button"
					onclick={() =>
						(crop = { ...(mode === 'cutout' && cutout ? cutout.framed : DEFAULT_CROP) })}
					disabled={!size || busy}
					class="inline-flex min-h-touch items-center rounded-full border border-line px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted disabled:opacity-50"
				>
					Reset
				</button>
			</div>
		</div>
	</div>

	{#snippet footer()}
		<div class="flex items-center justify-end gap-2">
			<button
				type="button"
				onclick={oncancel}
				class="inline-flex min-h-touch items-center rounded-full px-4 text-sm font-medium text-muted hover:text-ink"
			>
				Cancel
			</button>
			<button
				type="button"
				onclick={apply}
				disabled={!size || busy}
				class="inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
			>
				{applying ? 'Framing…' : 'Use photo'}
			</button>
		</div>
	{/snippet}
</Sheet>
