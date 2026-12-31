<script lang="ts">
	// "What to cook": a feed of recipe videos to like together, or a spin of the
	// household's own menu. Liked recipes collect in Saved / Shop.
	import { onMount, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { maxPlanDateIso, todayIso } from '$lib/calendar';
	import LogMealSheet from '$lib/components/calendar/LogMealSheet.svelte';
	import DiscoverFeed, { type FeedNotice } from '$lib/components/pick/DiscoverFeed.svelte';
	import DiscoverMatchSheet from '$lib/components/pick/DiscoverMatchSheet.svelte';
	import DiscoverRecipeSheet from '$lib/components/pick/DiscoverRecipeSheet.svelte';
	import DiscoverSavedSheet from '$lib/components/pick/DiscoverSavedSheet.svelte';
	import PickIcon from '$lib/components/pick/PickIcon.svelte';
	import SpinPicker from '$lib/components/pick/SpinPicker.svelte';
	import type { DiscoverLiker, DiscoverPost } from '$lib/discover';
	import { DiscoverStore } from '$lib/stores/discover.svelte';
	import { sync } from '$lib/stores/sync.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const MODES = [
		{ id: 'feed', label: 'Feed' },
		{ id: 'spin', label: 'Spin' }
	] as const;
	let mode = $state<(typeof MODES)[number]['id']>('feed');

	// Seeded by the load, then kept current by its own requests.
	const discover = untrack(() => new DiscoverStore(data.discover, data.user));
	onMount(() => sync.onChange(() => void discover.refresh()));

	// --- Likes --------------------------------------------------------------------

	let notice = $state<FeedNotice | null>(null);
	let match = $state<{ post: DiscoverPost; likedBy: DiscoverLiker[] } | null>(null);

	/** Resolves to what went wrong, or null. */
	async function like(post: DiscoverPost, liked: boolean): Promise<string | null> {
		notice = liked ? { text: `${post.name} is saved.`, undo: () => void like(post, false) } : null;
		const result = await discover.setLike(post.id, liked);
		if (!result.ok) {
			notice = { text: result.error };
			return result.error;
		}
		if (result.data.justMatched) match = { post, likedBy: result.data.likedBy };
		return null;
	}

	// --- Sheets -------------------------------------------------------------------

	let savedOpen = $state(false);
	let recipe = $state<DiscoverPost | null>(null);
	let recipeOpen = $state(false);
	let cooking = $state(false);
	const recipeLiked = $derived(
		discover.saved.some((entry) => entry.id === recipe?.id && entry.likedByMe)
	);

	function openRecipe(post: DiscoverPost, cook = false) {
		recipe = post;
		cooking = cook;
		recipeOpen = true;
	}

	function openSaved() {
		match = null;
		recipeOpen = false;
		scheduled = null;
		savedOpen = true;
	}

	// --- Menu and calendar ----------------------------------------------------------

	let scheduling = $state<{ dishId: string; name: string } | null>(null);
	let scheduled = $state<string | null>(null);

	async function promote(post: DiscoverPost): Promise<string | null> {
		const result = await discover.promote(post.id);
		if (!result.ok) return result.error;
		// Spin and the calendar form pick from the menu, so bring the dish in.
		await invalidateAll();
		return null;
	}

	async function schedule(post: DiscoverPost): Promise<string | null> {
		scheduled = null;
		const dishOf = () => discover.saved.find((entry) => entry.id === post.id)?.promotedDishId;
		if (!data.dishes.some((dish) => dish.id === dishOf())) {
			// Not on the menu, or not any more: this returns its dish either way.
			const problem = await promote(post);
			if (problem) return problem;
		}
		const dishId = dishOf();
		if (dishId) scheduling = { dishId, name: post.name };
		return null;
	}
</script>

<svelte:head>
	<title>What to cook · Menu</title>
</svelte:head>

<div class={mode === 'feed' ? 'feed-page flex flex-col' : undefined}>
	<header class="grid gap-2 pt-3 pb-3">
		<div class="flex items-center justify-between gap-3">
			<h1 class="font-display text-2xl leading-tight text-ink">What to cook</h1>
			<button
				type="button"
				onclick={openSaved}
				class="inline-flex min-h-touch shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted"
			>
				Saved / Shop
				<span
					class="grid min-w-6 place-items-center rounded-full bg-line px-1.5 text-xs leading-6 tabular-nums"
					data-testid="saved-count"
				>
					{discover.saved.length}
				</span>
				{#if discover.matches.length > 0}
					<span class="text-accent" data-testid="match-indicator">
						<PickIcon name="heart" filled class="size-4" />
						<span class="sr-only">Match!</span>
					</span>
				{/if}
			</button>
		</div>
		<div
			role="group"
			aria-label="Pick mode"
			class="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface px-1"
		>
			{#each MODES as option (option.id)}
				<button
					type="button"
					aria-pressed={mode === option.id}
					onclick={() => (mode = option.id)}
					class={[
						'min-h-touch border-b-2 text-sm transition-colors duration-150',
						mode === option.id
							? 'border-accent font-semibold text-ink'
							: 'border-transparent text-muted hover:text-ink'
					]}
				>
					{option.label}
				</button>
			{/each}
		</div>
	</header>

	{#if mode === 'feed'}
		<div class="-mx-4 flex min-h-0 flex-1 flex-col">
			<DiscoverFeed
				{discover}
				held={savedOpen || recipeOpen || match !== null}
				{notice}
				onlike={(post, liked) => void like(post, liked)}
				onrecipe={(post) => openRecipe(post)}
				ondismiss={() => (notice = null)}
			/>
		</div>
	{:else}
		<SpinPicker {data} onmenuchange={() => void discover.refresh()} />
	{/if}
</div>

<DiscoverSavedSheet
	{discover}
	open={savedOpen}
	{scheduled}
	onpromote={promote}
	oncook={(post) => openRecipe(post, true)}
	onschedule={schedule}
	onclose={() => (savedOpen = false)}
/>

<DiscoverRecipeSheet
	post={recipe}
	open={recipeOpen}
	bind:cooking
	likedByMe={recipeLiked}
	onlike={like}
	onclose={() => (recipeOpen = false)}
/>

<DiscoverMatchSheet
	{match}
	meId={discover.me?.id ?? null}
	onsaved={openSaved}
	onclose={() => (match = null)}
/>

{#if scheduling}
	<LogMealSheet
		initialDate={todayIso()}
		initialSlot="dinner"
		initialDishId={scheduling.dishId}
		dishes={data.dishes}
		today={todayIso()}
		maxDate={maxPlanDateIso()}
		onclose={() => (scheduling = null)}
		onsaved={async () => {
			scheduled = scheduling?.name ?? null;
			await invalidateAll();
		}}
	/>
{/if}

<style>
	/* The deck fills what the shell leaves: the screen less the safe areas and
	   the bottom nav (3.5rem and its hairline). The shell reserves 4.5rem below
	   the page, so the rest is taken back with a negative margin. */
	.feed-page {
		height: calc(100dvh - 3.5rem - 1px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
		min-height: 30rem;
		margin-bottom: calc(-1rem + 1px);
	}
</style>
