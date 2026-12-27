<script lang="ts">
	// Frame a cover photo on its plate: drag to move it, pinch, scroll or use the
	// slider to zoom. The well shows exactly the square cropAndCompressImage will
	// export, so what sits in the plate here is what the menu shows.
	import { untrack } from 'svelte';
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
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
	import { WELL_RATIO, getPlate, isValidPlateShape, plateOutline } from '$lib/plates';
	import Sheet from './Sheet.svelte';

	let {
		file,
		plateStyle,
		plateShape = null,
		crop: initialCrop = DEFAULT_CROP,
		onapply,
		oncancel
	}: {
		/** The full original photo; every crop starts from it. */
		file: Blob;
		plateStyle: string;
		plateShape?: string | null;
		crop?: PhotoCrop;
		onapply: (crop: PhotoCrop) => void | Promise<void>;
		oncancel: () => void;
	} = $props();

	const uid = $props.id();
	// The plate radius CeramicPlate draws in its 100x100 viewBox.
	const R = 46;
	const STEP = 0.25;

	const plate = $derived(getPlate(plateStyle));
	const shape = $derived(isValidPlateShape(plateShape) ? plateShape : plate.shape);
	const wellR = $derived(R * WELL_RATIO[shape]);
	const well = $derived(plateOutline(shape, wellR));

	let photoUrl = $state<string | null>(null);
	let size = $state<{ width: number; height: number } | null>(null);
	let loadError = $state<string | null>(null);
	let crop = $state<PhotoCrop>(untrack(() => ({ ...initialCrop })));
	let applying = $state(false);
	let dragging = $state(false);
	let stage = $state<HTMLDivElement>();

	$effect(() => {
		const url = URL.createObjectURL(file);
		photoUrl = url;
		let live = true;
		const img = new Image();
		img.src = url;
		img
			.decode()
			.then(() => {
				if (!live) return;
				size = { width: img.naturalWidth, height: img.naturalHeight };
				crop = clampPan(
					img.naturalWidth,
					img.naturalHeight,
					untrack(() => crop)
				);
			})
			.catch(() => {
				if (live) loadError = 'That file is not an image this browser can read.';
			});
		return () => {
			live = false;
			URL.revokeObjectURL(url);
		};
	});

	// The photo laid out in viewBox units so the crop square fills the well's box.
	const layout = $derived.by(() => {
		if (!size) return null;
		const rect = computeCropRect(size.width, size.height, crop);
		const scale = (wellR * 2) / rect.sw;
		return {
			x: 50 - wellR - rect.sx * scale,
			y: 50 - wellR - rect.sy * scale,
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

	/** The frame (the well's square) in screen pixels, and a point's place in it. */
	function frame() {
		const box = stage!.getBoundingClientRect();
		const scale = box.width / 100;
		return {
			px: wellR * 2 * scale,
			at: (x: number, y: number) => [
				((x - box.left) / scale - (50 - wellR)) / (wellR * 2),
				((y - box.top) / scale - (50 - wellR)) / (wellR * 2)
			]
		};
	}

	// Live pointers for drag and pinch; bookkeeping only, never rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const pointers = new Map<number, { x: number; y: number }>();

	function onpointerdown(event: PointerEvent) {
		if (!size || applying) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		stage!.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		dragging = true;
	}

	function onpointermove(event: PointerEvent) {
		const prev = pointers.get(event.pointerId);
		if (!prev || !size) return;
		const next = { x: event.clientX, y: event.clientY };
		const { px, at } = frame();
		if (pointers.size === 1) {
			pan((next.x - prev.x) / px, (next.y - prev.y) / px);
		} else {
			// Pinch: scale by the change in finger spread around their midpoint,
			// and follow the midpoint as it moves.
			const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
			const before = Math.hypot(prev.x - other.x, prev.y - other.y);
			const after = Math.hypot(next.x - other.x, next.y - other.y);
			const [ax, ay] = at((prev.x + other.x) / 2, (prev.y + other.y) / 2);
			if (before > 0) setZoom((crop.zoom * after) / before, ax, ay);
			pan((next.x - prev.x) / 2 / px, (next.y - prev.y) / 2 / px);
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
			if (!size || applying) return;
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
		if (!size || applying) return;
		applying = true;
		try {
			await onapply(clampPan(size.width, size.height, crop));
		} finally {
			applying = false;
		}
	}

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
				Drag to move the food into the well. Pinch, scroll or use the slider to zoom.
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
		>
			{#if layout && photoUrl}
				<!-- The whole photo, faint, so the parts outside the well stay in view. -->
				<svg viewBox="0 0 100 100" class="absolute inset-0 size-full" aria-hidden="true">
					<image href={photoUrl} {...layout} preserveAspectRatio="none" opacity="0.35" />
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
						<clipPath id="{uid}-well"><path d={well} /></clipPath>
					</defs>
					<image
						href={photoUrl}
						{...layout}
						preserveAspectRatio="none"
						clip-path="url(#{uid}-well)"
						data-crop-photo
					/>
					<path d={well} fill="none" stroke={plate.accent} stroke-width="0.8" />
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

		<div class="grid gap-3">
			<div class="flex items-center gap-2">
				<button
					type="button"
					class={stepButton}
					onclick={() => setZoom(crop.zoom - STEP)}
					disabled={!size || crop.zoom <= MIN_ZOOM}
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
					disabled={!size}
					aria-valuetext="{crop.zoom.toFixed(1)} times"
					class="min-h-touch flex-1 accent-accent"
				/>
				<button
					type="button"
					class={stepButton}
					onclick={() => setZoom(crop.zoom + STEP)}
					disabled={!size || crop.zoom >= MAX_ZOOM}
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
					onclick={() => (crop = { ...DEFAULT_CROP })}
					disabled={!size}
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
				disabled={!size || applying}
				class="inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
			>
				{applying ? 'Framing…' : 'Use photo'}
			</button>
		</div>
	{/snippet}
</Sheet>
