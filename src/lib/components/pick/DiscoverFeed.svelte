<script lang="ts" module>
	export type FeedNotice = { text: string; undo?: () => void };
</script>

<script lang="ts">
	// The discovery deck: one recipe per screen, snapping as you scroll. The
	// filtered posts repeat for as long as anyone keeps going: more slots are
	// added near the end, and only the slots next to the open card hold a card.
	import { onDestroy } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import {
		DISCOVER_CUISINES,
		filterDiscoverPosts,
		type DiscoverCuisine,
		type DiscoverPost
	} from '$lib/discover';
	import type { DiscoverStore } from '$lib/stores/discover.svelte';
	import DiscoverCard from './DiscoverCard.svelte';
	import PickIcon from './PickIcon.svelte';

	let {
		discover,
		held,
		notice,
		onlike,
		onrecipe,
		ondismiss
	}: {
		discover: DiscoverStore;
		/** A sheet covers the feed, so the video waits. */
		held: boolean;
		notice: FeedNotice | null;
		onlike: (post: DiscoverPost, liked: boolean) => void;
		onrecipe: (post: DiscoverPost) => void;
		ondismiss: () => void;
	} = $props();

	const QUICK_MINUTES = 25;
	const SLOTS = 5;
	const NOTICE_MS = 6000;

	let cuisine = $state<DiscoverCuisine | null>(null);
	let quick = $state(false);
	const posts = $derived(
		filterDiscoverPosts(discover.posts, { cuisine, maxMinutes: quick ? QUICK_MINUTES : null })
	);

	let deck = $state<HTMLElement>();
	let slots = $state(SLOTS);
	let active = $state(0);
	let muted = $state(true);
	const current = $derived(posts.length ? posts[active % posts.length] : null);
	/** The posts over and over, one per slot. */
	const looped = $derived(
		posts.length ? Array.from({ length: slots }, (_, slot) => posts[slot % posts.length]) : []
	);
	const savedById = $derived(new Map(discover.saved.map((entry) => [entry.id, entry])));
	const likedByMe = $derived(Boolean(current && savedById.get(current.id)?.likedByMe));

	function setFilter(next: { cuisine?: DiscoverCuisine | null; quick?: boolean }) {
		if (next.cuisine !== undefined) cuisine = next.cuisine;
		if (next.quick !== undefined) quick = next.quick;
		active = 0;
		slots = SLOTS;
		deck?.scrollTo({ top: 0 });
	}

	// --- Which card is open -------------------------------------------------------

	let observer: IntersectionObserver | undefined;
	onDestroy(() => observer?.disconnect());

	function watchSlot(node: HTMLElement) {
		observer ??= new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.intersectionRatio < 0.6) continue;
					active = Number((entry.target as HTMLElement).dataset.slot);
					if (active >= slots - 3) slots += SLOTS;
				}
			},
			{ threshold: 0.6 }
		);
		const watching = observer;
		watching.observe(node);
		return () => watching.unobserve(node);
	}

	function next() {
		if (!deck) return;
		deck.scrollTo({
			top: (active + 1) * deck.getBoundingClientRect().height,
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth'
		});
	}

	// --- Notice -------------------------------------------------------------------

	$effect(() => {
		if (!notice) return;
		const timer = setTimeout(ondismiss, NOTICE_MS);
		return () => clearTimeout(timer);
	});

	const chip =
		'inline-flex min-h-touch shrink-0 items-center rounded-full border px-3.5 text-sm whitespace-nowrap text-ink transition-colors duration-150 ease-settle';
	const chipState = (on: boolean) =>
		on ? 'border-accent bg-bg font-semibold' : 'border-line bg-bg/75 hover:border-muted';
	const quiet = 'border-line text-ink';
	const action =
		'pointer-events-auto grid size-12 place-items-center rounded-full border bg-bg/75 transition-transform duration-150 ease-settle active:scale-[0.94]';
</script>

<!-- Always in the dark kiln: the text sits on food video, whatever the theme. -->
<section
	aria-label="Discover recipes"
	data-theme="dark"
	class="deck relative min-h-0 flex-1 overflow-hidden bg-bg text-ink sm:rounded-card"
>
	{#if current}
		<div
			bind:this={deck}
			data-testid="discover-deck"
			class="h-full snap-y snap-mandatory [scrollbar-width:none] overflow-x-hidden overflow-y-auto overscroll-contain"
		>
			<div>
				<!-- Sticks inside the scroller, so a swipe that starts on a button still scrolls. -->
				<div class="sticky top-0 z-10 h-0">
					<div class="pointer-events-none flex h-[100cqh] items-end justify-end p-4">
						<div class="grid gap-3" role="group" aria-label={`Actions for ${current.name}`}>
							<button
								type="button"
								aria-label="Like"
								aria-pressed={likedByMe}
								onclick={() => onlike(current, !likedByMe)}
								class={[action, likedByMe ? 'border-accent text-accent' : quiet]}
							>
								<PickIcon name="heart" filled={likedByMe} class="size-6" />
							</button>
							<button
								type="button"
								aria-label="Recipe"
								onclick={() => onrecipe(current)}
								class={[action, quiet]}
							>
								<PickIcon name="recipe" class="size-6" />
							</button>
							{#if !prefersReducedMotion.current}
								<button
									type="button"
									aria-label={muted ? 'Unmute' : 'Mute'}
									onclick={() => (muted = !muted)}
									class={[action, quiet]}
								>
									<PickIcon name={muted ? 'muted' : 'sound'} class="size-6" />
								</button>
							{/if}
							<button type="button" aria-label="Skip" onclick={next} class={[action, quiet]}>
								<PickIcon name="close" class="size-6" />
							</button>
						</div>
					</div>
				</div>

				{#each looped as post, slot (slot)}
					<div
						{@attach watchSlot}
						data-slot={slot}
						inert={slot !== active}
						class="h-[100cqh] snap-start snap-always overflow-hidden"
					>
						{#if Math.abs(slot - active) <= 1}
							{#key post.id}
								<DiscoverCard
									{post}
									saved={savedById.get(post.id)}
									meId={discover.me?.id ?? null}
									active={slot === active}
									{held}
									{muted}
									still={prefersReducedMotion.current}
									onlike={() => {
										if (!savedById.get(post.id)?.likedByMe) onlike(post, true);
									}}
									onskip={next}
									onrecipe={() => onrecipe(post)}
								/>
							{/key}
						{/if}
					</div>
				{/each}
			</div>
		</div>
	{:else}
		<div class="grid h-full place-content-center justify-items-center px-6 text-center">
			<h2 class="font-display text-xl">Nothing that quick here</h2>
			<p class="mt-2 max-w-[30ch] text-sm leading-relaxed text-muted">
				Try another cuisine, or give dinner a few more minutes.
			</p>
			<button
				type="button"
				onclick={() => setFilter({ cuisine: null, quick: false })}
				class={[chip, 'mt-5 border-line bg-surface px-6 font-semibold']}
			>
				Show everything
			</button>
		</div>
	{/if}

	<div
		role="group"
		aria-label="Filter recipes"
		class="absolute inset-x-0 top-0 z-20 flex [scrollbar-width:none] gap-2 overflow-x-auto p-3"
	>
		<button
			type="button"
			aria-pressed={!cuisine && !quick}
			onclick={() => setFilter({ cuisine: null, quick: false })}
			class={[chip, chipState(!cuisine && !quick)]}
		>
			All
		</button>
		<button
			type="button"
			aria-pressed={quick}
			onclick={() => setFilter({ quick: !quick })}
			class={[chip, chipState(quick)]}
		>
			≤ {QUICK_MINUTES} min
		</button>
		{#each DISCOVER_CUISINES as option (option)}
			<button
				type="button"
				aria-pressed={cuisine === option}
				onclick={() => setFilter({ cuisine: cuisine === option ? null : option })}
				class={[chip, chipState(cuisine === option)]}
			>
				{option}
			</button>
		{/each}
	</div>

	<!-- Always mounted so screen readers announce the notice. -->
	<div role="status" class="pointer-events-none absolute inset-x-3 top-18 z-20">
		{#if notice}
			<div
				class="pointer-events-auto flex min-h-touch items-center justify-between gap-3 rounded-xl border border-line bg-surface py-1 pr-1 pl-4 text-sm"
			>
				<span>{notice.text}</span>
				{#if notice.undo}
					<button
						type="button"
						onclick={notice.undo}
						class="min-h-touch shrink-0 rounded-xl px-4 font-semibold text-accent"
					>
						Undo
					</button>
				{/if}
			</div>
		{/if}
	</div>
</section>

<style>
	/* 100cqh is one card, whatever is left between the header and the nav. */
	.deck {
		container-type: size;
	}

	/* Monochrome has no terracotta; its accent is ink, here on dark. */
	:global([data-theme='bw']) .deck {
		--color-accent: var(--color-ink);
		--color-accent-ink: var(--color-bg);
	}
</style>
