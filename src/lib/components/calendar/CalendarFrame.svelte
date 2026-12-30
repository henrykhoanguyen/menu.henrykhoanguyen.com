<script lang="ts">
	// The card around the month grid and the week strip: its title between the
	// previous and next buttons, the days, then the dot legend and Today.
	import type { Snippet } from 'svelte';
	import { formatShortDate } from '$lib/calendar';

	let {
		span,
		title,
		today,
		maxDate,
		atLimit,
		showingToday,
		onshift,
		ontoday,
		children
	}: {
		span: 'month' | 'week';
		title: string;
		today: string;
		/** The last plannable date (today + 6 months). */
		maxDate: string;
		/** Nothing further ahead can be planned. */
		atLimit: boolean;
		showingToday: boolean;
		/** Moves one month or week back (-1) or ahead (1). */
		onshift: (delta: -1 | 1) => void;
		ontoday: () => void;
		children: Snippet;
	} = $props();
</script>

{#snippet chevron(path: string)}
	<svg
		viewBox="0 0 24 24"
		class="size-5"
		fill="none"
		stroke="currentColor"
		stroke-width="1.8"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d={path} />
	</svg>
{/snippet}

<section
	aria-label={span === 'month' ? 'Month' : 'Week'}
	class="rounded-card bg-surface p-3 shadow-plate sm:p-4"
>
	<div class="flex items-center gap-1">
		<button
			type="button"
			onclick={() => onshift(-1)}
			aria-label="Previous {span}"
			class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink"
		>
			{@render chevron('m15 5-7 7 7 7')}
		</button>
		<h2 class="flex-1 text-center font-display text-xl text-ink" aria-live="polite">{title}</h2>
		<button
			type="button"
			onclick={() => onshift(1)}
			disabled={atLimit}
			aria-label={atLimit ? `Next ${span} (plans open 6 months ahead)` : `Next ${span}`}
			class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-muted"
		>
			{@render chevron('m9 5 7 7-7 7')}
		</button>
	</div>

	{@render children()}

	<div class="mt-2 flex min-h-touch items-center justify-between gap-2 border-t border-line pt-2">
		<p class="text-xs text-muted">
			{#if atLimit}
				Plans open through {formatShortDate(maxDate, today)}
			{:else}
				<span class="inline-flex items-center gap-1.5">
					<span class="size-1.5 rounded-full bg-sage" aria-hidden="true"></span>Eaten
					<span class="ml-2 size-1.5 rounded-full bg-accent" aria-hidden="true"></span>Planned
				</span>
			{/if}
		</p>
		<button
			type="button"
			onclick={ontoday}
			disabled={showingToday}
			class="min-h-touch rounded-xl px-3 text-sm font-medium text-ink transition-colors duration-150 hover:text-accent disabled:text-muted disabled:hover:text-muted"
		>
			Today
		</button>
	</div>
</section>
