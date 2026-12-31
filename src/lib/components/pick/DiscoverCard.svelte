<script lang="ts">
	// One recipe video, edge to edge. Tap to pause, double-tap or swipe right to
	// like, swipe left to skip. Vertical drags stay with the browser
	// (touch-action: pan-y), so scrolling the feed never fights a swipe.
	import { onDestroy } from 'svelte';
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import { likerNames, type DiscoverPost, type SavedEntry } from '$lib/discover';
	import MatchBadge from './MatchBadge.svelte';
	import PickIcon from './PickIcon.svelte';

	let {
		post,
		saved,
		meId,
		active,
		held,
		muted,
		still,
		onlike,
		onskip,
		onrecipe
	}: {
		post: DiscoverPost;
		/** The household's likes, when there are any. */
		saved: SavedEntry | undefined;
		meId: string | null;
		/** The card is the one snapped into view. */
		active: boolean;
		/** Something covers the feed, so the video waits. */
		held: boolean;
		muted: boolean;
		/** Reduced motion: show the poster, never the video. */
		still: boolean;
		onlike: () => void;
		onskip: () => void;
		onrecipe: () => void;
	} = $props();

	const PILLS = 4;
	const DOUBLE_TAP_MS = 260;
	/** Movement before a press counts as a drag. */
	const DRAG_SLOP = 10;

	// --- Video ------------------------------------------------------------------

	let video = $state<HTMLVideoElement>();
	let videoFailed = $state(false);
	let posterFailed = $state(false);
	let paused = $state(false);
	/** Bumps with each tap, to flash the play or pause mark. */
	let toggles = $state(0);
	const showPoster = $derived(still || videoFailed);

	$effect(() => {
		// The server-rendered video may have failed before this page woke up.
		if (video?.error) videoFailed = true;
	});

	$effect(() => {
		if (!active) paused = false;
	});

	$effect(() => {
		if (!video) return;
		if (active && !held && !paused) {
			video.play().catch((err: unknown) => {
				// Autoplay refused, e.g. by low power mode: a tap plays it.
				if (err instanceof DOMException && err.name === 'NotAllowedError') paused = true;
			});
		} else video.pause();
	});

	function togglePlay() {
		if (showPoster) return;
		paused = !paused;
		toggles++;
	}

	// --- Taps -------------------------------------------------------------------

	let hearts = $state(0);
	let tapTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(tapTimer));

	function like() {
		hearts++;
		onlike();
	}

	function onTap(event: MouseEvent) {
		// A key press has no second tap to wait for.
		if (event.detail === 0) return togglePlay();
		if (tapTimer) {
			clearTimeout(tapTimer);
			tapTimer = undefined;
			like();
			return;
		}
		tapTimer = setTimeout(() => {
			tapTimer = undefined;
			togglePlay();
		}, DOUBLE_TAP_MS);
	}

	// --- Swipes -----------------------------------------------------------------

	let dx = $state(0);
	let dragging = $state(false);
	let press: { id: number; x: number; y: number; at: number } | null = null;
	/** The click that ends a drag must not also press what is under it. */
	let swallowClick = false;
	const pull = $derived(Math.min(1, Math.abs(dx) / 110));

	function onpointerdown(event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0) return;
		press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
	}

	function onpointermove(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (!press || event.pointerId !== press.id) return;
		const x = event.clientX - press.x;
		const y = event.clientY - press.y;
		if (!dragging) {
			if (Math.hypot(x, y) < DRAG_SLOP) return;
			if (Math.abs(x) <= Math.abs(y)) {
				press = null;
				return;
			}
			dragging = true;
			swallowClick = true;
			event.currentTarget.setPointerCapture(event.pointerId);
		}
		dx = x;
	}

	function onpointerup(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (press && dragging) {
			const speed = Math.abs(dx) / Math.max(1, event.timeStamp - press.at);
			const far = Math.abs(dx) > Math.min(120, event.currentTarget.clientWidth * 0.28);
			if (far || (speed > 0.5 && Math.abs(dx) > 40)) {
				if (dx > 0) like();
				else onskip();
			}
		}
		release();
	}

	function release() {
		press = null;
		dragging = false;
		dx = 0;
		setTimeout(() => (swallowClick = false));
	}

	function onclickcapture(event: MouseEvent) {
		if (!swallowClick) return;
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<article
	aria-label={post.name}
	class={[
		'relative size-full touch-pan-y overflow-hidden bg-surface select-none',
		!dragging && 'transition-transform duration-200 ease-settle'
	]}
	style:transform={dx ? `translateX(${dx}px) rotate(${dx / 28}deg)` : undefined}
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={release}
	{onclickcapture}
>
	{#if !showPoster}
		<video
			bind:this={video}
			src={post.videoUrl}
			poster={post.posterUrl}
			{muted}
			loop
			playsinline
			preload="metadata"
			onerror={() => (videoFailed = true)}
			class="absolute inset-0 size-full object-cover"
			tabindex="-1"
			aria-hidden="true"
		></video>
	{:else if !posterFailed}
		<img
			src={post.posterUrl}
			alt=""
			draggable="false"
			onerror={() => (posterFailed = true)}
			class="ken-burns absolute inset-0 size-full object-cover"
		/>
	{:else}
		<div class="absolute inset-x-0 top-[18%] mx-auto w-3/5">
			<DishPlate name={post.name} plateStyle={post.plateStyle} plateShape={post.plateShape} />
		</div>
	{/if}

	<button
		type="button"
		onclick={onTap}
		aria-label={showPoster ? post.name : paused ? 'Play video' : 'Pause video'}
		class="absolute inset-0 size-full -outline-offset-4"
	></button>

	{#key toggles}
		{#if toggles}
			<span class="flash pointer-events-none absolute inset-0 grid place-items-center">
				<span class="grid size-20 place-items-center rounded-full bg-bg/70 text-ink">
					<PickIcon name={paused ? 'pause' : 'play'} class="size-9" />
				</span>
			</span>
		{/if}
	{/key}
	{#key hearts}
		{#if hearts}
			<span
				class="burst pointer-events-none absolute inset-0 grid place-items-center text-accent"
				data-testid="heart-burst"
			>
				<PickIcon name="heart" filled class="size-32" />
			</span>
		{/if}
	{/key}

	<span
		class="pointer-events-none absolute top-24 left-6 -rotate-12 rounded-xl border-4 border-accent bg-bg/70 px-4 py-1 text-3xl font-bold tracking-widest text-accent"
		style:opacity={dx > 0 ? pull : 0}
		aria-hidden="true"
	>
		LIKE
	</span>
	<span
		class="pointer-events-none absolute top-24 right-6 rotate-12 rounded-xl border-4 border-ink bg-bg/70 px-4 py-1 text-3xl font-bold tracking-widest text-ink"
		style:opacity={dx < 0 ? pull : 0}
		aria-hidden="true"
	>
		SKIP
	</span>

	<div class="scrim pointer-events-none absolute inset-x-0 bottom-0 pt-28 pr-20 pb-4 pl-4">
		{#if saved}
			<div class="mb-1 flex flex-wrap items-center gap-2 text-sm text-ink">
				{#if saved.isMatch}<MatchBadge />{/if}
				<span class="flex -space-x-1.5" aria-hidden="true">
					{#each saved.likedBy as liker (liker.id)}
						<span
							class="grid size-6 place-items-center rounded-full border border-ink bg-bg text-xs font-semibold"
						>
							{liker.name.slice(0, 1).toUpperCase()}
						</span>
					{/each}
				</span>
				<span>Liked by {likerNames(saved.likedBy, meId)}</span>
			</div>
		{/if}
		<h2>
			<button
				type="button"
				onclick={onrecipe}
				class="pointer-events-auto min-h-touch text-left font-display text-3xl leading-tight text-ink"
			>
				{post.name}
			</button>
		</h2>
		<p class="flex flex-wrap items-center gap-2 text-sm text-ink">
			<span class="rounded-full border border-ink/60 px-2.5 py-0.5 text-xs">{post.cuisine}</span>
			<span>{post.prepMinutes} min</span>
		</p>
		<p class="mt-2 text-sm leading-relaxed text-ink">{post.tagline}</p>
		<button
			type="button"
			onclick={onrecipe}
			aria-label={`All ingredients for ${post.name}`}
			class="pointer-events-auto flex min-h-touch flex-wrap items-center gap-1.5 py-2 text-left text-xs text-ink"
		>
			{#each post.ingredients.slice(0, PILLS) as ingredient (ingredient)}
				<span class="rounded-full bg-bg/70 px-2.5 py-1">{ingredient}</span>
			{/each}
			{#if post.ingredients.length > PILLS}
				<span class="px-1">+{post.ingredients.length - PILLS}</span>
			{/if}
		</button>
	</div>
</article>

<style>
	/* Warm clay under the text, so it reads over any frame of the video. */
	.scrim {
		background: linear-gradient(
			to top,
			rgb(27 24 21 / 0.94),
			rgb(27 24 21 / 0.72) 55%,
			rgb(27 24 21 / 0)
		);
	}

	.flash {
		animation: flash 600ms ease-out forwards;
	}

	.burst {
		animation: burst 700ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
	}

	@keyframes flash {
		to {
			opacity: 0;
		}
	}

	@keyframes burst {
		from {
			transform: scale(0.5);
			opacity: 0;
		}
		35% {
			transform: scale(1);
			opacity: 1;
		}
		to {
			transform: scale(1.1);
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.ken-burns {
			animation: ken-burns 16s ease-in-out infinite alternate;
		}
	}

	@keyframes ken-burns {
		to {
			transform: scale(1.1) translateY(-2%);
		}
	}
</style>
