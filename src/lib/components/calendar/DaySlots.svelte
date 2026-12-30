<script lang="ts">
	// The selected day's four meal slots. A slot can hold several entries
	// (two dishes and a drink at dinner); empty slots show a dashed outline.
	import { MEAL_SLOTS, SLOT_LABELS, formatDayHeading, type MealSlot } from '$lib/calendar';
	import type { MealLog } from '$lib/server/meals';
	import MealEntry from './MealEntry.svelte';

	let {
		date,
		today,
		maxDate,
		meals,
		canPlan,
		onlog,
		onedit,
		ondelete,
		onrepeat
	}: {
		date: string;
		today: string;
		/** The last plannable date (today + 6 months). */
		maxDate: string;
		/** Meals on `date`, in slot order. */
		meals: MealLog[];
		/** False when the date is beyond the 6-month window. */
		canPlan: boolean;
		onlog: (slot: MealSlot) => void;
		onedit: (meal: MealLog) => void;
		ondelete: (meal: MealLog) => Promise<void>;
		/** Copies a meal to a day and slot; resolves to an error message or null. */
		onrepeat: (meal: MealLog, date: string, slot: MealSlot) => Promise<string | null>;
	} = $props();

	const bySlot = $derived(
		Object.fromEntries(
			MEAL_SLOTS.map((slot) => [slot, meals.filter((m) => m.slot === slot)])
		) as Record<MealSlot, MealLog[]>
	);
	const empty = $derived(date > today ? 'Nothing planned' : 'Nothing logged');
</script>

<section aria-labelledby="day-heading" class="mt-6">
	<h2 id="day-heading" class="font-display text-2xl leading-tight text-ink">
		{formatDayHeading(date, today)}
	</h2>
	<p class="mt-0.5 text-sm text-muted">
		{date === today ? 'Today' : date > today ? 'Planned ahead' : 'From the diary'}
	</p>

	<ul class="mt-4 grid gap-3">
		{#each MEAL_SLOTS as slot (slot)}
			<li
				class={[
					'rounded-card px-4 pt-2 pb-1',
					bySlot[slot].length ? 'bg-surface shadow-plate' : 'border border-dashed border-line'
				]}
				aria-labelledby="slot-{slot}"
			>
				<div class="flex min-h-touch items-center justify-between gap-3">
					<h3 id="slot-{slot}" class="font-medium text-ink">
						{SLOT_LABELS[slot]}
						{#if !bySlot[slot].length}
							<span class="ml-2 text-sm font-normal text-muted">{empty}</span>
						{/if}
					</h3>
					{#if canPlan}
						<button
							type="button"
							onclick={() => onlog(slot)}
							aria-label="Log {SLOT_LABELS[slot].toLowerCase()}"
							class="-mr-2 inline-flex min-h-touch items-center gap-1 rounded-xl px-3 text-sm font-medium text-ink transition-colors duration-150 hover:text-accent"
						>
							<svg
								viewBox="0 0 24 24"
								class="size-4"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								aria-hidden="true"
							>
								<path d="M12 5v14M5 12h14" />
							</svg>
							Log
						</button>
					{/if}
				</div>
				{#if bySlot[slot].length}
					<div class="divide-y divide-line border-t border-line">
						{#each bySlot[slot] as meal (meal.id)}
							<MealEntry {meal} {today} {maxDate} {onedit} {ondelete} {onrepeat} />
						{/each}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
</section>
