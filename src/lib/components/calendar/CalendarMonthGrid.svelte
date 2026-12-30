<script lang="ts">
	// A month of days as plate-shelf cells. Days with meals carry small dots:
	// sage for what was eaten, terracotta for what is planned.
	import {
		buildMonthGrid,
		compareMonths,
		formatMonthTitle,
		markCells,
		weekdayHeaders,
		type WeekStart
	} from '$lib/calendar';
	import CalendarFrame from './CalendarFrame.svelte';

	let {
		year,
		month,
		weekStart,
		today,
		selectedDate,
		maxDate,
		mealCounts,
		onmonth,
		onselect,
		ontoday
	}: {
		year: number;
		month: number;
		weekStart: WeekStart;
		today: string;
		selectedDate: string;
		/** The last plannable date (today + 6 months). */
		maxDate: string;
		/** Meals per date for the visible weeks. */
		mealCounts: Record<string, number>;
		onmonth: (year: number, month: number) => void;
		onselect: (date: string) => void;
		ontoday: () => void;
	} = $props();

	const cells = $derived(
		markCells(buildMonthGrid(year, month, weekStart, today), {
			mealCounts,
			selectedDate,
			maxDate,
			today
		})
	);
	const headers = $derived(weekdayHeaders(weekStart));
	const maxMonth = $derived<[number, number]>([
		Number(maxDate.slice(0, 4)),
		Number(maxDate.slice(5, 7))
	]);
	const atLimit = $derived(compareMonths([year, month], maxMonth) >= 0);
	const showingToday = $derived(
		today.startsWith(`${year}-${String(month).padStart(2, '0')}`) && selectedDate === today
	);

	function shift(delta: number) {
		const index = year * 12 + (month - 1) + delta;
		onmonth(Math.floor(index / 12), (index % 12) + 1);
	}
</script>

<CalendarFrame
	span="month"
	title={formatMonthTitle(year, month)}
	{today}
	{maxDate}
	{atLimit}
	{showingToday}
	onshift={shift}
	{ontoday}
>
	<div class="mt-2 grid grid-cols-7 text-center" role="presentation">
		{#each headers as header (header.short)}
			<abbr
				title={header.long}
				class="py-1 text-[0.6875rem] font-medium tracking-[0.1em] text-muted uppercase no-underline"
			>
				{header.short.slice(0, 2)}
			</abbr>
		{/each}
	</div>

	<div class="grid grid-cols-7 gap-y-0.5">
		{#each cells as cell (cell.date)}
			<button
				type="button"
				onclick={() => onselect(cell.date)}
				disabled={cell.disabled}
				aria-pressed={cell.selected}
				aria-label={cell.label}
				aria-current={cell.isToday ? 'date' : undefined}
				data-date={cell.date}
				class={[
					'relative mx-auto flex size-11 flex-col items-center justify-center rounded-full text-sm tabular-nums transition-colors duration-150 ease-settle',
					cell.selected
						? 'bg-accent font-semibold text-accent-ink'
						: cell.isToday
							? 'border-2 border-accent font-semibold text-ink'
							: cell.inMonth
								? 'text-ink hover:bg-bg'
								: 'text-muted hover:bg-bg',
					cell.disabled && 'cursor-not-allowed opacity-30 hover:bg-transparent'
				]}
			>
				<span>{cell.day}</span>
				{#if cell.count}
					<span class="absolute bottom-1 flex gap-0.5" aria-hidden="true">
						{#each Array.from({ length: Math.min(cell.count, 3) }, (_, i) => i) as i (i)}
							<span
								class={[
									'size-1 rounded-full',
									cell.selected ? 'bg-accent-ink' : cell.planned ? 'bg-accent' : 'bg-sage'
								]}
							></span>
						{/each}
					</span>
				{/if}
			</button>
		{/each}
	</div>
</CalendarFrame>
