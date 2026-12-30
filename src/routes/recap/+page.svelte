<script lang="ts">
	// A year at the table: what the household logged, most-cooked dishes, the
	// rhythm of the months, meal slots and favourite labels. Memory, not
	// metrics: no targets, no scores, nothing to beat.
	import { resolve } from '$app/paths';
	import { MEAL_SLOTS, SLOT_LABELS } from '$lib/calendar';
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const recap = $derived(data.recap);
	const empty = $derived(recap.totalMeals === 0);
	const maxMonth = $derived(Math.max(1, ...recap.monthlyCounts.map((m) => m.count)));
	const months = $derived(
		recap.monthlyCounts.map((month) => ({
			month,
			busiest: recap.busiestMonth?.month === month.month
		}))
	);
	const slots = $derived(MEAL_SLOTS.map((slot) => ({ slot, count: recap.slotBreakdown[slot] })));
	const maxSlot = $derived(Math.max(1, ...slots.map((s) => s.count)));

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const yearHref = (year: number) => `${resolve('/recap')}?year=${year}`;

	const stats = $derived([
		{ label: 'Meals logged', value: recap.totalMeals, note: 'across the year' },
		{ label: 'Days at the table', value: recap.uniqueDays, note: 'with something logged' },
		{ label: 'Dishes cooked', value: recap.uniqueDishes, note: 'from your menu' },
		{
			label: 'Longest streak',
			value: recap.longestStreakDays,
			note: recap.longestStreakDays === 1 ? 'day' : 'days in a row'
		}
	]);

	const eyebrow = 'text-xs font-medium tracking-[0.14em] text-muted uppercase';
</script>

<div class="pt-4">
	<a
		href={resolve('/calendar')}
		class="-ml-2 inline-flex min-h-touch items-center gap-1 rounded-full px-2 text-sm font-medium text-muted hover:text-ink"
	>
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
			<path d="m15 6-6 6 6 6" />
		</svg>
		Meal log
	</a>
</div>

<PageHeader title="Year at the Table" eyebrow={`Recap · ${recap.year}`} />

{#if recap.availableYears.length > 0}
	<nav aria-label="Year" class="-mx-4 mb-5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4">
		{#each recap.availableYears as year (year)}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve() has no query support -->
			<a
				href={yearHref(year)}
				aria-current={year === recap.year ? 'page' : undefined}
				data-sveltekit-reset="false"
				class={[
					'inline-flex min-h-touch shrink-0 items-center rounded-full border px-4 text-sm transition-colors duration-150 ease-settle',
					year === recap.year
						? 'border-accent bg-accent/10 font-semibold text-ink'
						: 'border-line bg-surface text-ink hover:border-muted'
				]}
			>
				{year}
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/each}
	</nav>
{/if}

{#if empty}
	<section
		class="flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
	>
		<div
			class="mb-6 grid size-32 place-items-center rounded-full border-[6px] border-line bg-surface"
			aria-hidden="true"
		>
			<div class="size-20 rounded-full bg-line/60"></div>
		</div>
		<h2 class="font-display text-xl text-ink">A quiet year at the table</h2>
		<p class="mt-2 max-w-[32ch] text-sm leading-relaxed text-muted">
			{data.available
				? `Nothing was logged in ${recap.year}. Log meals in the calendar and they’ll gather here.`
				: 'The meal log can’t be reached right now. Try again soon.'}
		</p>
		<a
			href={resolve('/calendar')}
			class="mt-6 inline-flex min-h-touch items-center rounded-full border border-line bg-surface px-6 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted"
		>
			Open the calendar
		</a>
	</section>
{:else}
	<section aria-label="The year in numbers">
		<dl class="grid grid-cols-2 gap-3">
			{#each stats as stat (stat.label)}
				<div class="rounded-card bg-surface p-4 shadow-plate">
					<dt class={eyebrow}>{stat.label}</dt>
					<dd class="mt-2">
						<span class="block font-display text-5xl leading-none text-ink">{stat.value}</span>
						<span class="mt-1 block text-xs text-muted">{stat.note}</span>
					</dd>
				</div>
			{/each}
		</dl>
		{#if recap.totalPhotos > 0}
			<p class="mt-3 text-sm text-muted">
				{plural(recap.totalPhotos, 'photo', 'photos')} kept along the way.
			</p>
		{/if}
	</section>

	{#if recap.topDishes.length > 0}
		<section class="mt-8" aria-labelledby="top-dishes-heading">
			<h2 id="top-dishes-heading" class="font-display text-xl text-ink">Most cooked dishes</h2>
			<ol class="mt-3 grid grid-cols-1 gap-2">
				{#each recap.topDishes as dish, i (dish.dishId)}
					<li class="flex items-center gap-4 rounded-card bg-surface p-3 shadow-plate">
						<span
							class="w-5 shrink-0 text-right font-display text-lg text-muted"
							aria-hidden="true"
						>
							{i + 1}
						</span>
						<div class="w-16 shrink-0">
							<DishPlate
								name={dish.name}
								plateStyle={dish.plateStyle}
								plateShape={dish.plateShape}
								photoUrl={dish.coverUrl}
								isCutout={dish.coverIsCutout}
							/>
						</div>
						<div class="min-w-0 flex-1">
							<p class="truncate font-display text-lg text-ink">{dish.name}</p>
							{#if dish.label}
								<p class="truncate text-xs text-muted">{dish.label}</p>
							{/if}
						</div>
						<p class="shrink-0 text-sm text-ink">
							<span class="font-semibold">{dish.count}</span>
							<span class="text-muted">{dish.count === 1 ? 'time' : 'times'}</span>
						</p>
					</li>
				{/each}
			</ol>
		</section>
	{/if}

	<section class="mt-8 rounded-card bg-surface p-4 shadow-plate" aria-labelledby="rhythm-heading">
		<div class="flex items-baseline justify-between gap-3">
			<h2 id="rhythm-heading" class="font-display text-xl text-ink">Rhythm of the year</h2>
			{#if recap.busiestMonth}
				<p class="text-xs text-muted">
					Fullest: <span class="font-semibold text-ink">{recap.busiestMonth.label}</span>
				</p>
			{/if}
		</div>
		<ol class="mt-4 grid h-40 grid-cols-12 items-end gap-1.5" aria-label="Meals logged each month">
			{#each months as { month, busiest } (month.month)}
				<li class="flex h-full flex-col items-center justify-end gap-1.5">
					<span class="sr-only">{month.label}: {plural(month.count, 'meal', 'meals')}</span>
					<span
						class={[
							'w-full rounded-t-md',
							month.count === 0 ? 'h-0.5 bg-line' : busiest ? 'bg-accent' : 'bg-sage/70'
						]}
						style:height={month.count === 0 ? undefined : `${(month.count / maxMonth) * 100}%`}
						aria-hidden="true"
					></span>
					<span
						class={[
							'text-[0.625rem] leading-none',
							busiest ? 'font-semibold text-ink' : 'text-muted'
						]}
						aria-hidden="true"
					>
						{month.label.slice(0, 1)}
					</span>
				</li>
			{/each}
		</ol>
	</section>

	<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
		<section class="rounded-card bg-surface p-4 shadow-plate" aria-labelledby="slots-heading">
			<h2 id="slots-heading" class="font-display text-xl text-ink">Meal slots</h2>
			<dl class="mt-3 grid gap-2.5">
				{#each slots as { slot, count } (slot)}
					<div>
						<div class="flex items-baseline justify-between text-sm">
							<dt class="text-ink">{SLOT_LABELS[slot]}</dt>
							<dd class="text-muted">{count}</dd>
						</div>
						<div class="mt-1 h-1.5 rounded-full bg-bg" aria-hidden="true">
							<div
								class="h-full rounded-full bg-sage/70"
								style:width={`${(count / maxSlot) * 100}%`}
							></div>
						</div>
					</div>
				{/each}
			</dl>
		</section>

		<section class="rounded-card bg-surface p-4 shadow-plate" aria-labelledby="labels-heading">
			<h2 id="labels-heading" class="font-display text-xl text-ink">Favourite categories</h2>
			{#if recap.topLabels.length > 0}
				<ol class="mt-3 grid grid-cols-1 gap-1">
					{#each recap.topLabels as item (item.label)}
						<li class="flex min-h-9 items-center justify-between gap-3 text-sm">
							<span class="truncate text-ink">{item.label}</span>
							<span class="shrink-0 text-muted">{plural(item.count, 'meal', 'meals')}</span>
						</li>
					{/each}
				</ol>
			{:else}
				<p class="mt-3 text-sm text-muted">Label your dishes on the menu to see them here.</p>
			{/if}
		</section>
	</div>
{/if}
