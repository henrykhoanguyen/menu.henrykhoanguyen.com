<script lang="ts">
	// A month of days as plate-shelf cells. Days with meals carry small dots:
	// sage for what was eaten, terracotta for what is planned.
	import {
		buildMonthGrid,
		compareMonths,
		formatDayHeading,
		formatMonthTitle,
		formatShortDate,
		weekdayHeaders,
		type WeekStart
	} from '$lib/calendar';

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
		buildMonthGrid(year, month, weekStart, today).map((cell) => ({
			...cell,
			count: mealCounts[cell.date] ?? 0,
			disabled: cell.date > maxDate,
			selected: cell.date === selectedDate,
			planned: cell.date > today
		}))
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

	function dayLabel(date: string, count: number, disabled: boolean) {
		const parts = [formatDayHeading(date, today)];
		if (date === today) parts.push('today');
		if (count) parts.push(`${count} ${count === 1 ? 'meal' : 'meals'}`);
		if (disabled) parts.push('too far ahead to plan');
		return parts.join(', ');
	}
</script>

<section aria-label="Month" class="rounded-card bg-surface p-3 shadow-plate sm:p-4">
	<div class="flex items-center gap-1">
		<button
			type="button"
			onclick={() => shift(-1)}
			aria-label="Previous month"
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
			{formatMonthTitle(year, month)}
		</h2>
		<button
			type="button"
			onclick={() => shift(1)}
			disabled={atLimit}
			aria-label={atLimit ? 'Next month (plans open 6 months ahead)' : 'Next month'}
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
				aria-label={dayLabel(cell.date, cell.count, cell.disabled)}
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
