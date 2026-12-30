<script lang="ts">
	// Meal calendar and food diary. View, span, month, day and diary filters live in
	// the URL so a household sync (invalidateAll) reloads exactly this screen.
	import { onMount } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import {
		isWithinPlanWindow,
		maxPlanDateIso,
		todayIso,
		type MealSlot,
		type WeekStart
	} from '$lib/calendar';
	import CalendarMonthGrid from '$lib/components/calendar/CalendarMonthGrid.svelte';
	import CalendarWeekStrip from '$lib/components/calendar/CalendarWeekStrip.svelte';
	import DaySlots from '$lib/components/calendar/DaySlots.svelte';
	import LogMealSheet from '$lib/components/calendar/LogMealSheet.svelte';
	import MealTimeline from '$lib/components/calendar/MealTimeline.svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import type { MealLog } from '$lib/server/meals';

	let { data } = $props();

	// The server guesses today in UTC; the device knows the real local day.
	let now = $state<Date | null>(null);
	const today = $derived(now ? todayIso(now) : data.today);
	const maxDate = $derived(maxPlanDateIso(now ?? new Date(`${data.today}T12:00:00`)));

	let weekStartOverride = $state<WeekStart | null>(null);
	const weekStart = $derived(weekStartOverride ?? data.weekStart);
	let error = $state<string | null>(null);

	type Sheet = { meal: MealLog | null; date: string; slot: MealSlot };
	let sheet = $state<Sheet | null>(null);

	// Reassigned when a meal is copied, so it shows at once; the next load
	// resets it to what the server says.
	let meals = $derived(data.meals);
	const mealCounts = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const meal of meals) counts[meal.mealDate] = (counts[meal.mealDate] ?? 0) + 1;
		return counts;
	});
	const dayMeals = $derived(meals.filter((meal) => meal.mealDate === data.selectedDate));

	onMount(() => {
		now = new Date();
		// No day in the URL means "today": correct the server's UTC guess.
		const local = todayIso(now);
		if (!page.url.searchParams.has('date') && local !== data.selectedDate) {
			navigate({ date: local, month: local.slice(0, 7) });
		}
	});

	function navigate(updates: Record<string, string | null>) {
		const params = Object.fromEntries(page.url.searchParams);
		for (const [key, value] of Object.entries(updates)) {
			if (value === null) delete params[key];
			else params[key] = value;
		}
		const query = new URLSearchParams(params).toString();
		// Same page, only the query changes; resolve() has no query support.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		return goto(`${resolve('/calendar')}${query ? `?${query}` : ''}`, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	}

	const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;

	function showMonth(year: number, month: number) {
		const key = monthKey(year, month);
		// Keep the selection inside the month: today if it's here, else the 1st.
		navigate({ month: key, date: today.startsWith(key) ? today : `${key}-01` });
	}

	function selectDay(date: string) {
		navigate({ date, month: date.slice(0, 7) });
	}

	function setView(view: 'calendar' | 'diary') {
		navigate({ view: view === 'diary' ? 'diary' : null });
	}

	function setSpan(span: 'month' | 'week') {
		navigate({ span: span === 'week' ? 'week' : null, month: data.selectedDate.slice(0, 7) });
	}

	async function setWeekStart(next: WeekStart) {
		if (next === weekStart) return;
		error = null;
		weekStartOverride = next;
		const result = await api('/api/household', { method: 'PATCH', body: { weekStart: next } });
		if (!result.ok) error = result.error;
		await invalidateAll();
		weekStartOverride = null;
	}

	function openLog(slot: MealSlot) {
		const date = data.selectedDate;
		sheet = { meal: null, date: isWithinPlanWindow(date, now ?? undefined) ? date : today, slot };
	}

	function openEdit(meal: MealLog) {
		sheet = { meal, date: meal.mealDate, slot: meal.slot };
	}

	async function deleteMeal(meal: MealLog) {
		error = null;
		const result = await api(`/api/meals/${meal.id}`, { method: 'DELETE' });
		if (!result.ok && result.status !== 404) error = result.error;
		await invalidateAll();
	}

	/** Copies the dish and note (not the photos). Resolves to an error message, or null. */
	async function repeatMeal(meal: MealLog, mealDate: string, slot: MealSlot) {
		const result = await api<MealLog>('/api/meals', {
			method: 'POST',
			body: { mealDate, slot, dishId: meal.dishId, note: meal.note }
		});
		if (!result.ok) return result.error;
		const copy = result.data;
		if (!meals.some((m) => m.id === copy.id)) meals = [...meals, copy];
		void invalidateAll();
		return null;
	}

	function closeSheet(changed: boolean) {
		sheet = null;
		if (changed) void invalidateAll();
	}

	const segment = (active: boolean) => [
		'min-h-touch rounded-lg px-3 text-sm transition-colors duration-150 ease-settle',
		active
			? 'bg-surface font-semibold text-ink shadow-plate ring-1 ring-accent'
			: 'text-muted hover:text-ink'
	];
</script>

<!-- An app left open overnight must not copy "today" to yesterday. -->
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'visible') now = new Date();
	}}
/>

<div class="flex items-end justify-between gap-3">
	<PageHeader title="Calendar" eyebrow="Meal log" />
	<a
		href={resolve('/recap')}
		class="mb-4 inline-flex min-h-touch shrink-0 items-center gap-1 rounded-full px-3 text-sm font-medium text-muted transition-colors duration-150 hover:text-ink"
	>
		Recap
		<svg
			viewBox="0 0 24 24"
			class="size-4"
			fill="none"
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="m9 6 6 6-6 6" />
		</svg>
	</a>
</div>

<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
	<div
		class="flex w-full max-w-60 gap-1 rounded-xl border border-line bg-bg p-1"
		role="group"
		aria-label="View"
	>
		<button
			type="button"
			aria-pressed={data.view === 'calendar'}
			onclick={() => setView('calendar')}
			class={[segment(data.view === 'calendar'), 'flex-1']}
		>
			Calendar
		</button>
		<button
			type="button"
			aria-pressed={data.view === 'diary'}
			onclick={() => setView('diary')}
			class={[segment(data.view === 'diary'), 'flex-1']}
		>
			Diary
		</button>
	</div>

	{#if data.view === 'calendar' && data.available}
		<div class="flex w-full flex-wrap items-center justify-between gap-2">
			<div
				class="flex gap-1 rounded-xl border border-line bg-bg p-1"
				role="group"
				aria-label="Calendar span"
			>
				<button
					type="button"
					aria-pressed={data.span === 'month'}
					onclick={() => setSpan('month')}
					class={segment(data.span === 'month')}
				>
					Month
				</button>
				<button
					type="button"
					aria-pressed={data.span === 'week'}
					onclick={() => setSpan('week')}
					class={segment(data.span === 'week')}
				>
					Week
				</button>
			</div>
			<div class="flex items-center gap-2" role="group" aria-label="Week starts on">
				<span class="text-xs text-muted" aria-hidden="true">Week starts</span>
				<div class="flex gap-1 rounded-xl border border-line bg-bg p-1">
					<button
						type="button"
						aria-pressed={weekStart === 'mon'}
						aria-label="Start weeks on Monday"
						onclick={() => setWeekStart('mon')}
						class={[segment(weekStart === 'mon'), 'min-w-11 px-2']}
					>
						Mon
					</button>
					<button
						type="button"
						aria-pressed={weekStart === 'sun'}
						aria-label="Start weeks on Sunday"
						onclick={() => setWeekStart('sun')}
						class={[segment(weekStart === 'sun'), 'min-w-11 px-2']}
					>
						Sun
					</button>
				</div>
			</div>
		</div>
	{/if}
</div>

<FormAlert message={error} />

{#if !data.available}
	<div class="rounded-card border border-dashed border-line px-5 py-8 text-center">
		<p class="font-display text-xl text-ink">The kitchen is closed</p>
		<p class="mt-1 text-sm text-muted">The meal log can’t be reached right now. Try again soon.</p>
	</div>
{:else if data.view === 'diary' && data.timeline}
	<MealTimeline
		page={data.timeline}
		{today}
		dishes={data.dishes}
		dishFilter={data.filters.dishId}
		slotFilter={data.filters.slot}
		onfilter={({ dish, slot }) => navigate({ dish, slot })}
		onedit={openEdit}
		ondelete={deleteMeal}
	/>
{:else}
	<div class="pb-4">
		{#if data.span === 'week'}
			<CalendarWeekStrip
				{weekStart}
				{today}
				selectedDate={data.selectedDate}
				{maxDate}
				{mealCounts}
				onselect={selectDay}
			/>
		{:else}
			<CalendarMonthGrid
				year={data.month.year}
				month={data.month.month}
				{weekStart}
				{today}
				selectedDate={data.selectedDate}
				{maxDate}
				{mealCounts}
				onmonth={showMonth}
				onselect={selectDay}
				ontoday={() => selectDay(today)}
			/>
		{/if}
		<DaySlots
			date={data.selectedDate}
			{today}
			{maxDate}
			meals={dayMeals}
			canPlan={data.selectedDate <= maxDate}
			onlog={openLog}
			onedit={openEdit}
			ondelete={deleteMeal}
			onrepeat={repeatMeal}
		/>
	</div>
{/if}

{#if sheet}
	<LogMealSheet
		meal={sheet.meal}
		initialDate={sheet.date}
		initialSlot={sheet.slot}
		dishes={data.dishes}
		{today}
		{maxDate}
		onclose={closeSheet}
		onsaved={() => invalidateAll()}
	/>
{/if}
