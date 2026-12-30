<script lang="ts">
	// One week of days in a strip: the compact alternative to the month grid.
	// Provisional and self-contained; it moves only by selecting another day.
	import {
		buildWeek,
		formatDayHeading,
		formatShortDate,
		shiftDate,
		weekdayHeaders,
		type WeekStart
	} from '$lib/calendar';

	let {
		weekStart,
		today,
		selectedDate,
		maxDate,
		mealCounts,
		onselect
	}: {
		weekStart: WeekStart;
		today: string;
		/** The strip shows the week containing this day. */
		selectedDate: string;
		/** The last plannable date (today + 6 months). */
		maxDate: string;
		/** Meals per date for the visible week. */
		mealCounts: Record<string, number>;
		onselect: (date: string) => void;
	} = $props();

	const headers = $derived(weekdayHeaders(weekStart));
	const cells = $derived(
		buildWeek(selectedDate, weekStart, today).map((cell, i) => ({
			...cell,
			weekday: headers[i].short,
			count: mealCounts[cell.date] ?? 0,
			disabled: cell.date > maxDate,
			selected: cell.date === selectedDate,
			planned: cell.date > today
		}))
	);
	const atLimit = $derived(cells[6].date >= maxDate);

	/** Same weekday next (or last) week, held at the last plannable day. */
	function shiftWeek(days: number) {
		const date = shiftDate(selectedDate, days);
		onselect(date > maxDate ? maxDate : date);
	}

	function dayLabel(date: string, count: number, disabled: boolean) {
		const parts = [formatDayHeading(date, today)];
		if (date === today) parts.push('today');
		if (count) parts.push(`${count} ${count === 1 ? 'meal' : 'meals'}`);
		if (disabled) parts.push('too far ahead to plan');
		return parts.join(', ');
	}
</script>

<section aria-label="Week" class="rounded-card bg-surface p-3 shadow-plate sm:p-4">
	<div class="flex items-center gap-1">
		<button
			type="button"
			onclick={() => shiftWeek(-7)}
			aria-label="Previous week"
			class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink"
		>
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
				<path d="m15 5-7 7 7 7" />
			</svg>
		</button>
		<h2 class="flex-1 text-center font-display text-xl text-ink" aria-live="polite">
			{formatShortDate(cells[0].date, today)} – {formatShortDate(cells[6].date, today)}
		</h2>
		<button
			type="button"
			onclick={() => shiftWeek(7)}
			disabled={atLimit}
			aria-label={atLimit ? 'Next week (plans open 6 months ahead)' : 'Next week'}
			class="grid size-touch place-items-center rounded-xl text-muted transition-colors duration-150 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-muted"
		>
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
				<path d="m9 5 7 7-7 7" />
			</svg>
		</button>
	</div>

	<div class="mt-2 grid grid-cols-7">
		{#each cells as cell (cell.date)}
			<button
				type="button"
				onclick={() => onselect(cell.date)}
				disabled={cell.disabled}
				aria-pressed={cell.selected}
				aria-label={dayLabel(cell.date, cell.count, cell.disabled)}
				aria-current={cell.isToday ? 'date' : undefined}
				data-date={cell.date}
				class="group flex flex-col items-center gap-1 rounded-xl py-1 disabled:cursor-not-allowed disabled:opacity-30"
			>
				<span class="text-[0.6875rem] font-medium tracking-[0.1em] text-muted uppercase">
					{cell.weekday}
				</span>
				<span
					class={[
						'grid size-10 place-items-center rounded-full text-sm tabular-nums transition-colors duration-150 ease-settle',
						cell.selected
							? 'bg-accent font-semibold text-accent-ink'
							: cell.isToday
								? 'border-2 border-accent font-semibold text-ink'
								: 'text-ink group-hover:bg-bg'
					]}
				>
					{cell.day}
				</span>
				<span class="flex h-1.5 gap-0.5" aria-hidden="true">
					{#each Array.from({ length: Math.min(cell.count, 4) }, (_, i) => i) as i (i)}
						<span class={['size-1.5 rounded-full', cell.planned ? 'bg-accent' : 'bg-sage']}></span>
					{/each}
				</span>
			</button>
		{/each}
	</div>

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
			onclick={() => onselect(today)}
			disabled={selectedDate === today}
			class="min-h-touch rounded-xl px-3 text-sm font-medium text-ink transition-colors duration-150 hover:text-accent disabled:text-muted disabled:hover:text-muted"
		>
			Today
		</button>
	</div>
</section>
