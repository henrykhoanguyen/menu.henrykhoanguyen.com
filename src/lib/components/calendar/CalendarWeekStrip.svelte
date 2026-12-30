<script lang="ts">
	// One week of days in a strip: the compact alternative to the month grid.
	// Provisional and self-contained; it moves only by selecting another day.
	import {
		addDaysIso,
		buildWeek,
		formatShortDate,
		markCells,
		weekdayHeaders,
		type WeekStart
	} from '$lib/calendar';
	import CalendarFrame from './CalendarFrame.svelte';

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
		markCells(buildWeek(selectedDate, weekStart, today), {
			mealCounts,
			selectedDate,
			maxDate,
			today
		})
	);
	const atLimit = $derived(cells[6].date >= maxDate);

	/** Same weekday next (or last) week, held at the last plannable day. */
	function shift(delta: number) {
		const date = addDaysIso(selectedDate, delta * 7);
		onselect(date > maxDate ? maxDate : date);
	}
</script>

<CalendarFrame
	span="week"
	title="{formatShortDate(cells[0].date, today)} – {formatShortDate(cells[6].date, today)}"
	{today}
	{maxDate}
	{atLimit}
	showingToday={selectedDate === today}
	onshift={shift}
	ontoday={() => onselect(today)}
>
	<div class="mt-2 grid grid-cols-7">
		{#each cells as cell, i (cell.date)}
			<button
				type="button"
				onclick={() => onselect(cell.date)}
				disabled={cell.disabled}
				aria-pressed={cell.selected}
				aria-label={cell.label}
				aria-current={cell.isToday ? 'date' : undefined}
				data-date={cell.date}
				class="group flex flex-col items-center gap-1 rounded-xl py-1 disabled:cursor-not-allowed disabled:opacity-30"
			>
				<span class="text-[0.6875rem] font-medium tracking-[0.1em] text-muted uppercase">
					{headers[i].short}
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
</CalendarFrame>
