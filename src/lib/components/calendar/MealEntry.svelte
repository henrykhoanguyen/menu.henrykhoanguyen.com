<script lang="ts">
	// One logged meal: the dish on its plate (or the first meal photo), the
	// note, a strip of photos, and edit/delete actions.
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
	import type { MealLog } from '$lib/server/meals';

	let {
		meal,
		eyebrow = null,
		onedit,
		ondelete
	}: {
		meal: MealLog;
		/** Small label above the name, e.g. the slot in the diary. */
		eyebrow?: string | null;
		onedit?: (meal: MealLog) => void;
		ondelete?: (meal: MealLog) => Promise<void> | void;
	} = $props();

	let confirming = $state(false);
	let deleting = $state(false);

	const title = $derived(meal.dish?.name ?? meal.note ?? 'A meal');
	const note = $derived(meal.dish ? meal.note : null);
	const plateUrl = $derived(meal.dish?.coverUrl ?? meal.photos[0]?.url ?? null);
	// Only the dish's own cover can be a cutout; a meal photo is always full.
	const plateIsCutout = $derived(!!meal.dish?.coverUrl && !!meal.dish.coverIsCutout);

	async function confirmDelete() {
		deleting = true;
		try {
			await ondelete?.(meal);
		} finally {
			deleting = false;
			confirming = false;
		}
	}
</script>

<article class="grid gap-2 py-3" data-meal-id={meal.id}>
	<div class="flex items-start gap-3">
		<CeramicPlate
			plateStyle={meal.dish?.plateStyle}
			plateShape={meal.dish?.plateShape}
			photoUrl={plateUrl}
			isCutout={plateIsCutout}
			size="3.25rem"
			class="shrink-0"
		/>
		<div class="min-w-0 flex-1 pt-0.5">
			{#if eyebrow}
				<p class="text-[0.6875rem] font-medium tracking-[0.14em] text-muted uppercase">
					{eyebrow}
				</p>
			{/if}
			<p
				class={[
					'text-ink',
					meal.dish ? 'font-display text-lg leading-snug' : 'text-base leading-snug'
				]}
			>
				{title}
			</p>
			{#if note}
				<p class="mt-0.5 text-sm leading-relaxed whitespace-pre-line text-muted">{note}</p>
			{/if}
		</div>
		{#if onedit && !confirming}
			<div class="-mr-2 flex shrink-0">
				<button
					type="button"
					onclick={() => onedit(meal)}
					aria-label="Edit {title}"
					class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink"
				>
					<svg
						viewBox="0 0 24 24"
						class="size-5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
					</svg>
				</button>
				{#if ondelete}
					<button
						type="button"
						onclick={() => (confirming = true)}
						aria-label="Delete {title}"
						class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink"
					>
						<svg
							viewBox="0 0 24 24"
							class="size-5"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M5 7h14M10 4h4M7 7l1 13h8l1-13M10 11v5M14 11v5" />
						</svg>
					</button>
				{/if}
			</div>
		{/if}
	</div>

	{#if meal.photos.length}
		<ul class="flex gap-2 overflow-x-auto pl-16" aria-label="Photos">
			{#each meal.photos as photo, i (photo.id)}
				<li class="shrink-0">
					<img
						src={photo.url}
						alt="Photo {i + 1} of {title}"
						loading="lazy"
						width="64"
						height="64"
						class="size-16 rounded-xl border border-line object-cover"
					/>
				</li>
			{/each}
		</ul>
	{/if}

	{#if confirming}
		<div
			class="ml-16 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-bg px-3 py-1"
			role="group"
			aria-label="Confirm delete"
		>
			<p class="flex-1 text-sm text-ink">
				Remove this meal{meal.photos.length ? ' and its photos' : ''}?
			</p>
			<button
				type="button"
				onclick={() => (confirming = false)}
				class="min-h-touch rounded-xl px-3 text-sm font-medium text-muted hover:text-ink"
			>
				Keep
			</button>
			<button
				type="button"
				onclick={confirmDelete}
				disabled={deleting}
				class="min-h-touch rounded-xl px-3 text-sm font-semibold text-accent underline-offset-4 hover:underline disabled:opacity-60"
			>
				{deleting ? 'Removing…' : 'Remove'}
			</button>
		</div>
	{/if}
</article>
