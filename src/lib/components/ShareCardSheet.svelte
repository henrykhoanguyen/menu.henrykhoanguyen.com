<script lang="ts" module>
	import type { ShareDish, ShareMenuDish } from '$lib/client/share-card';

	export type ShareCard =
		| { kind: 'dish'; dish: ShareDish }
		| { kind: 'menu'; dishes: readonly ShareMenuDish[]; householdName: string };
</script>

<script lang="ts">
	// Turns a dish or the whole menu into a PNG card, drawn on the device. The
	// card follows the theme picked here (the app's own theme to start with),
	// shows a live preview, and saves or shares the image. Nothing leaves the
	// device until the person downloads or shares it.
	import FormAlert from '$lib/components/FormAlert.svelte';
	import Sheet from '$lib/components/menu/Sheet.svelte';
	import {
		canShareFiles,
		downloadPng,
		renderDishCardPng,
		renderMenuCardPng,
		sharePng
	} from '$lib/client/share-card';
	import { shareCardFilename } from '$lib/share-card';
	import { THEME_IDS, THEMES, currentTheme, type ThemeId } from '$lib/theme';

	let {
		card,
		open,
		onclose
	}: {
		card: ShareCard | null;
		open: boolean;
		onclose: () => void;
	} = $props();

	const SHORT_LABELS: Record<ThemeId, string> = {
		warm: 'Warm Ceramic',
		dark: 'Dark Kiln',
		bw: 'Monochrome'
	};

	let theme = $state<ThemeId>('warm');
	let blob = $state<Blob | null>(null);
	let previewUrl = $state<string | null>(null);
	let rendering = $state(false);
	let error = $state<string | null>(null);
	let shareable = $state(false);

	const title = $derived(
		card?.kind === 'dish' ? card.dish.name : card ? card.householdName || 'Our menu' : ''
	);
	const filename = $derived(card ? shareCardFilename(card.kind, title) : 'mynu.png');
	const heading = $derived(card?.kind === 'menu' ? 'Share the menu' : 'Share this dish');

	// Each time the sheet opens, start from the app's current theme.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) {
			theme = currentTheme();
			shareable = canShareFiles();
			error = null;
		}
		wasOpen = open;
	});

	// Draw the card whenever what it shows or its theme changes.
	let renderSeq = 0;
	$effect(() => {
		if (!open || !card) return;
		const seq = ++renderSeq;
		const current = card;
		const themeId = theme;
		rendering = true;
		error = null;
		const job =
			current.kind === 'dish'
				? renderDishCardPng(current.dish, themeId)
				: renderMenuCardPng(current.dishes, current.householdName, themeId);
		job
			.then((png) => {
				if (seq !== renderSeq) return;
				blob = png;
				setPreview(URL.createObjectURL(png));
			})
			.catch((err: unknown) => {
				if (seq !== renderSeq) return;
				error = err instanceof Error ? err.message : 'The card could not be drawn.';
			})
			.finally(() => {
				if (seq === renderSeq) rendering = false;
			});
	});

	function setPreview(url: string | null) {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = url;
	}

	// Let go of the preview when the sheet closes or the component goes away.
	$effect(() => {
		if (open) return;
		renderSeq++;
		blob = null;
		setPreview(null);
	});
	$effect(() => () => {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
	});

	function download() {
		if (blob) downloadPng(blob, filename);
	}

	async function share() {
		if (!blob) return;
		error = null;
		const shared = await sharePng(blob, filename, title);
		if (!shared && !canShareFiles()) {
			shareable = false;
			error = 'Sharing isn’t available here. Download the card instead.';
		}
	}
</script>

<Sheet {open} {onclose} labelledby="share-card-title">
	{#if card}
		<div class="px-4 pt-2 pb-6 sm:px-6">
			<div class="flex items-start justify-between gap-3">
				<div>
					<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">Share card</p>
					<h2 id="share-card-title" class="font-display text-xl text-ink">{heading}</h2>
				</div>
				<button
					type="button"
					onclick={onclose}
					class="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:text-ink"
					aria-label="Close"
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
						<path d="M6 6l12 12M18 6 6 18" />
					</svg>
				</button>
			</div>

			<div
				class="relative mx-auto mt-4 aspect-[4/5] w-full max-w-72 overflow-hidden rounded-xl border border-line bg-bg"
			>
				{#if previewUrl}
					<img
						src={previewUrl}
						alt={card.kind === 'dish'
							? `Share card for ${title}`
							: `Share card for the ${title} menu`}
						class={[
							'size-full object-contain transition-opacity duration-200 ease-settle',
							rendering && 'opacity-60'
						]}
					/>
				{/if}
				{#if rendering && !previewUrl}
					<p class="absolute inset-0 grid place-items-center text-sm text-muted">
						Setting the table…
					</p>
				{/if}
			</div>

			<fieldset class="mt-5">
				<legend class="mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase">
					Card theme
				</legend>
				<div class="grid grid-cols-3 gap-2">
					{#each THEME_IDS as id (id)}
						<label
							class={[
								'flex min-h-touch cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-center transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
								theme === id ? 'border-accent font-semibold' : 'border-line hover:border-muted'
							]}
						>
							<input
								type="radio"
								name="share-theme"
								value={id}
								checked={theme === id}
								onchange={() => (theme = id)}
								class="sr-only"
							/>
							<span
								class="size-6 rounded-full border-4"
								style:background={THEMES[id].tokens.bg}
								style:border-color={THEMES[id].tokens.accent}
								aria-hidden="true"
							></span>
							<span class="text-xs text-ink">{SHORT_LABELS[id]}</span>
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="mt-4">
				<FormAlert message={error} />
			</div>

			<div class="mt-4 grid gap-2">
				<button
					type="button"
					onclick={download}
					disabled={!blob || rendering}
					class="inline-flex min-h-touch items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
				>
					Download PNG
				</button>
				{#if shareable}
					<button
						type="button"
						onclick={share}
						disabled={!blob || rendering}
						class="inline-flex min-h-touch items-center justify-center rounded-full border border-line px-6 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted disabled:opacity-60"
					>
						Share
					</button>
				{/if}
				<p class="text-center text-xs text-muted">
					Drawn on this device. Nothing is shared until you send it.
				</p>
			</div>
		</div>
	{/if}
</Sheet>
