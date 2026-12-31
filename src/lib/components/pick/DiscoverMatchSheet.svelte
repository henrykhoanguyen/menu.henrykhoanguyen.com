<script lang="ts">
	// The moment a second member likes the same recipe.
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import Sheet from '$lib/components/menu/Sheet.svelte';
	import { likerNames, type DiscoverLiker, type DiscoverPost } from '$lib/discover';
	import PickIcon from './PickIcon.svelte';

	let {
		match,
		meId,
		onsaved,
		onclose
	}: {
		match: { post: DiscoverPost; likedBy: DiscoverLiker[] } | null;
		meId: string | null;
		/** Open Saved / Shop. */
		onsaved: () => void;
		onclose: () => void;
	} = $props();
</script>

<Sheet open={match !== null} {onclose} labelledby="discover-match-title">
	{#if match}
		<div class="px-6 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center">
			<div class="relative mx-auto w-40">
				<DishPlate
					name={match.post.name}
					plateStyle={match.post.plateStyle}
					plateShape={match.post.plateShape}
				/>
				<span
					class="absolute -right-1 bottom-1 grid size-14 place-items-center rounded-full border-4 border-surface bg-accent text-accent-ink"
				>
					<PickIcon name="heart" filled class="size-7" />
				</span>
			</div>
			<h2 id="discover-match-title" class="mt-5 font-display text-3xl text-ink">It’s a Match!</h2>
			<p class="mt-2 text-base leading-relaxed text-ink">
				{match.post.name} won over {likerNames(match.likedBy, meId)}.
			</p>
			<div class="mt-6 grid gap-2">
				<button
					type="button"
					onclick={onsaved}
					class="inline-flex min-h-touch items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97]"
				>
					Open Saved / Shop
				</button>
				<button
					type="button"
					onclick={onclose}
					class="inline-flex min-h-touch items-center justify-center rounded-full px-6 text-sm font-semibold text-muted hover:text-ink"
				>
					Keep scrolling
				</button>
			</div>
		</div>
	{/if}
</Sheet>
