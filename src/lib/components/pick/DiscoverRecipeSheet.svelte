<script lang="ts">
	// A discovery recipe at a glance, or as a checklist while cooking. It isn't
	// on the menu yet, so there is no history, photos or editing.
	import { keepScreenAwake } from '$lib/client/wakelock';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import CookCheckItem from '$lib/components/menu/CookCheckItem.svelte';
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import Sheet from '$lib/components/menu/Sheet.svelte';
	import type { DiscoverPost } from '$lib/discover';
	import PickIcon from './PickIcon.svelte';

	let {
		post,
		open,
		cooking = $bindable(),
		likedByMe,
		onlike,
		onclose
	}: {
		post: DiscoverPost | null;
		open: boolean;
		cooking: boolean;
		likedByMe: boolean;
		/** Resolves to what went wrong, or null. */
		onlike: (post: DiscoverPost, liked: boolean) => Promise<string | null>;
		onclose: () => void;
	} = $props();

	let awake = $state(false);
	let checked = $state<string[]>([]);
	let error = $state<string | null>(null);

	// A fresh sheet each time it opens.
	$effect(() => {
		if (!open) return;
		checked = [];
		error = null;
	});

	$effect(() => {
		if (open && cooking) return keepScreenAwake((held) => (awake = held));
	});

	function toggleCheck(key: string) {
		checked = checked.includes(key) ? checked.filter((k) => k !== key) : [...checked, key];
	}

	const heading = 'mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase';
</script>

<Sheet open={open && post !== null} {onclose} labelledby="discover-recipe-title">
	{#if post}
		<article class="px-4 pt-2 pb-6 sm:px-6">
			<div class="flex justify-end">
				<button
					type="button"
					onclick={onclose}
					class="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
					aria-label="Close"
				>
					<PickIcon name="close" />
				</button>
			</div>

			{#if !cooking}
				<DishPlate
					name={post.name}
					plateStyle={post.plateStyle}
					plateShape={post.plateShape}
					class="mx-auto max-w-40"
				/>
			{/if}
			<header class="mt-4 text-center">
				<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">{post.cuisine}</p>
				<h2 id="discover-recipe-title" class="mt-1 font-display text-3xl leading-tight text-ink">
					{post.name}
				</h2>
				<p class="mt-2 text-sm text-muted">{post.prepMinutes} min</p>
			</header>

			{#if cooking}
				<div class="mt-4 flex min-h-touch items-center justify-between gap-3">
					<p
						class="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-sm text-muted"
					>
						<span
							class={['size-2 rounded-full', awake ? 'bg-sage' : 'border border-muted']}
							aria-hidden="true"
						></span>
						{awake ? 'Screen awake' : 'Cooking mode'}
					</p>
					{#if checked.length > 0}
						<button
							type="button"
							onclick={() => (checked = [])}
							class="inline-flex min-h-touch items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
						>
							Reset checks
						</button>
					{/if}
				</div>
			{/if}

			<section class="mt-6" aria-labelledby="discover-ingredients-heading">
				<h3 id="discover-ingredients-heading" class={heading}>Ingredients</h3>
				{#if cooking}
					<ul class="-mx-2 grid gap-1">
						{#each post.ingredients as ingredient (ingredient)}
							<li>
								<CookCheckItem
									text={ingredient}
									checked={checked.includes(ingredient)}
									ontoggle={() => toggleCheck(ingredient)}
								/>
							</li>
						{/each}
					</ul>
				{:else}
					<ul class="flex flex-wrap gap-2">
						{#each post.ingredients as ingredient (ingredient)}
							<li class="rounded-full bg-sage/15 px-3.5 py-1.5 text-sm text-ink">{ingredient}</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="mt-6" aria-labelledby="discover-steps-heading">
				<h3 id="discover-steps-heading" class={heading}>Steps</h3>
				{#if cooking}
					<ol class="-mx-2 grid gap-2">
						{#each post.steps as step, i (step)}
							<li>
								<CookCheckItem
									text={step}
									stepNumber={i + 1}
									checked={checked.includes(step)}
									ontoggle={() => toggleCheck(step)}
								/>
							</li>
						{/each}
					</ol>
				{:else}
					<ol class="grid gap-4">
						{#each post.steps as step, i (step)}
							<li class="flex gap-3">
								<span
									class="w-7 shrink-0 pt-0.5 text-right font-display text-xl leading-snug text-muted"
									aria-hidden="true"
								>
									{i + 1}.
								</span>
								<p class="max-w-[65ch] text-lg leading-relaxed text-ink">
									<span class="sr-only">{`Step ${i + 1}: `}</span>{step}
								</p>
							</li>
						{/each}
					</ol>
				{/if}
			</section>
		</article>
	{/if}

	{#snippet footer()}
		{#if post}
			<div class="grid gap-3">
				<FormAlert message={error} />
				<div class="grid grid-cols-2 gap-2">
					<button
						type="button"
						aria-pressed={likedByMe}
						onclick={async () => {
							error = null;
							error = await onlike(post, !likedByMe);
						}}
						class={[
							'inline-flex min-h-touch items-center justify-center gap-2 rounded-full border px-4 text-sm font-semibold text-ink transition-colors duration-150',
							likedByMe ? 'border-accent' : 'border-line hover:border-muted'
						]}
					>
						<span class={likedByMe ? 'text-accent' : undefined}>
							<PickIcon name="heart" filled={likedByMe} />
						</span>
						{likedByMe ? 'Unlike' : 'Like'}
					</button>
					<button
						type="button"
						onclick={() => (cooking = !cooking)}
						class="inline-flex min-h-touch items-center justify-center rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97]"
					>
						{cooking ? 'Done cooking' : 'Cook Now'}
					</button>
				</div>
			</div>
		{/if}
	{/snippet}
</Sheet>
