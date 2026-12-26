<script lang="ts">
	// The food diary: what the household ate, newest first, grouped by day.
	import { untrack } from 'svelte';
	import { api } from '$lib/api';
	import {
		MEAL_SLOTS,
		SLOT_LABELS,
		TIMELINE_PAGE_SIZE,
		formatDayHeading,
		type MealSlot
	} from '$lib/calendar';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import type { DishOption, MealLog, MealPage } from '$lib/server/meals';
	import MealEntry from './MealEntry.svelte';

	let {
		page,
		today,
		dishes,
		dishFilter,
		slotFilter,
		onfilter,
		onedit,
		ondelete
	}: {
		/** The first page, loaded with the route. */
		page: MealPage;
		today: string;
		dishes: DishOption[];
		dishFilter: string | null;
		slotFilter: MealSlot | null;
		onfilter: (filter: { dish: string | null; slot: MealSlot | null }) => void;
		onedit: (meal: MealLog) => void;
		ondelete: (meal: MealLog) => Promise<void>;
	} = $props();

	let extra = $state<MealLog[]>([]);
	let cursor = $state<string | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);

	function query(before: string, limit: number) {
		const params: Record<string, string> = { mode: 'timeline', before, limit: String(limit) };
		if (dishFilter) params.dishId = dishFilter;
		if (slotFilter) params.slot = slotFilter;
		return `/api/meals?${new URLSearchParams(params)}`;
	}

	// A fresh first page (filters changed, or another member synced): keep
	// however many older entries were showing, refetched from the new page.
	$effect(() => {
		const first = page;
		untrack(() => {
			const keep = Math.min(extra.length, 100);
			extra = [];
			cursor = first.nextCursor;
			if (keep && first.nextCursor) void more(keep);
		});
	});

	async function more(limit = TIMELINE_PAGE_SIZE) {
		if (!cursor || loading) return;
		loading = true;
		error = null;
		const result = await api<MealPage>(query(cursor, limit));
		loading = false;
		if (!result.ok) {
			error = result.error;
			return;
		}
		const seen = new Set([...page.meals, ...extra].map((m) => m.id));
		extra = [...extra, ...result.data.meals.filter((m) => !seen.has(m.id))];
		cursor = result.data.nextCursor;
	}

	// Plans ahead belong to the calendar, not the diary.
	const meals = $derived([...page.meals, ...extra].filter((m) => m.mealDate <= today));
	const days = $derived.by(() => {
		const groups: { date: string; meals: MealLog[] }[] = [];
		for (const meal of meals) {
			const last = groups.at(-1);
			if (last?.date === meal.mealDate) last.meals.push(meal);
			else groups.push({ date: meal.mealDate, meals: [meal] });
		}
		return groups;
	});
	const filtering = $derived(dishFilter !== null || slotFilter !== null);
</script>

<section aria-label="Food diary" class="grid gap-4">
	<div class="grid grid-cols-2 gap-2">
		<label class="grid gap-1">
			<span class="text-xs font-medium tracking-[0.14em] text-muted uppercase">Meal</span>
			<select
				value={slotFilter ?? ''}
				onchange={(e) =>
					onfilter({
						dish: dishFilter,
						slot: (e.currentTarget.value || null) as MealSlot | null
					})}
				class="min-h-touch w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent"
			>
				<option value="">All meals</option>
				{#each MEAL_SLOTS as slot (slot)}
					<option value={slot}>{SLOT_LABELS[slot]}</option>
				{/each}
			</select>
		</label>
		<label class="grid gap-1">
			<span class="text-xs font-medium tracking-[0.14em] text-muted uppercase">Dish</span>
			<select
				value={dishFilter ?? ''}
				onchange={(e) => onfilter({ dish: e.currentTarget.value || null, slot: slotFilter })}
				class="min-h-touch w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent"
			>
				<option value="">All dishes</option>
				{#each dishes as dish (dish.id)}
					<option value={dish.id}>{dish.name}</option>
				{/each}
			</select>
		</label>
	</div>

	{#if days.length === 0}
		<div class="rounded-card border border-dashed border-line px-5 py-8 text-center">
			<p class="font-display text-xl text-ink">
				{filtering ? 'Nothing here yet' : 'Your diary is empty'}
			</p>
			<p class="mt-1 text-sm text-muted">
				{filtering
					? 'Try another meal or dish.'
					: 'Log a meal from the calendar and it will show up here.'}
			</p>
		</div>
	{:else}
		<ol class="grid gap-5">
			{#each days as day (day.date)}
				<li aria-labelledby="diary-{day.date}">
					<h3 id="diary-{day.date}" class="flex items-baseline gap-2 px-1">
						<span class="font-display text-lg text-ink">{formatDayHeading(day.date, today)}</span>
						{#if day.date === today}
							<!-- Sage is too light for text on linen; it marks the dot, muted carries the word. -->
							<span
								class="inline-flex items-center gap-1.5 text-xs font-medium tracking-[0.14em] text-muted uppercase"
							>
								<span class="size-1.5 rounded-full bg-sage" aria-hidden="true"></span>Today
							</span>
						{/if}
					</h3>
					<div class="mt-2 divide-y divide-line rounded-card bg-surface px-4 shadow-plate">
						{#each day.meals as meal (meal.id)}
							<MealEntry {meal} eyebrow={SLOT_LABELS[meal.slot]} {onedit} {ondelete} />
						{/each}
					</div>
				</li>
			{/each}
		</ol>
	{/if}

	<FormAlert message={error} />

	{#if cursor}
		<button
			type="button"
			onclick={() => more()}
			disabled={loading}
			class="mx-auto inline-flex min-h-touch items-center justify-center rounded-full border border-line px-6 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted disabled:cursor-progress disabled:opacity-70"
		>
			{loading ? 'Turning pages…' : 'Load more'}
		</button>
	{/if}
</section>
