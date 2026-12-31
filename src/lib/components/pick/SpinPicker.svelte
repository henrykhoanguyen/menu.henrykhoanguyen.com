<script lang="ts">
	// Spin: draws one dish from the menu, gently favouring the ones
	// not cooked for a while ($lib/picker). The picked dish can be logged for
	// today, shared as a card, or opened as its recipe.
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api } from '$lib/api';
	import { MEAL_SLOTS, SLOT_LABELS, todayIso, type MealSlot } from '$lib/calendar';
	import {
		getDish,
		type Dish,
		type DishDetail,
		type LabelCount,
		type TagCount
	} from '$lib/client/dishes';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import DishDetailSheet from '$lib/components/menu/DishDetailSheet.svelte';
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import ShareCardSheet from '$lib/components/ShareCardSheet.svelte';
	import { cookStamp } from '$lib/menu';
	import { filterCandidates, pickRandomDish } from '$lib/picker';

	let {
		data,
		onmenuchange
	}: {
		data: { available: boolean; dishes: Dish[]; labels: LabelCount[]; tags: TagCount[] };
		/** A dish was deleted here, so a saved post may be off the menu again. */
		onmenuchange: () => void;
	} = $props();

	let label = $state('');
	let tag = $state('');
	let pickedId = $state<string | null>(null);
	/** Bumps on every pick so the plate settles again even for the same dish. */
	let spins = $state(0);

	const candidates = $derived(filterCandidates(data.dishes, { label, tag }));
	const picked = $derived(data.dishes.find((dish) => dish.id === pickedId) ?? null);
	const filtered = $derived(Boolean(label || tag));

	function pick() {
		const next = pickRandomDish(data.dishes, {
			label,
			tag,
			excludeId: pickedId,
			today: todayIso()
		});
		pickedId = next?.id ?? null;
		spins++;
		resetLog();
	}

	function setLabel(value: string) {
		label = value;
		pickedId = null;
		resetLog();
	}

	function setTag(value: string) {
		tag = value;
		pickedId = null;
		resetLog();
	}

	function clearFilters() {
		label = '';
		tag = '';
		pickedId = null;
		resetLog();
	}

	// --- Log for today ----------------------------------------------------------------

	let logging = $state(false);
	let slot = $state<MealSlot>('dinner');
	let logBusy = $state(false);
	let logError = $state<string | null>(null);
	let logged = $state<{ dishId: string; slot: MealSlot } | null>(null);

	function resetLog() {
		logging = false;
		logError = null;
		logged = null;
		slot = 'dinner';
	}

	async function logToday() {
		if (!picked) return;
		logBusy = true;
		logError = null;
		const result = await api('/api/meals', {
			method: 'POST',
			body: { mealDate: todayIso(), slot, dishId: picked.id }
		});
		logBusy = false;
		if (!result.ok) {
			logError = result.error;
			return;
		}
		logged = { dishId: picked.id, slot };
		logging = false;
		await invalidateAll();
	}

	// --- Recipe and share sheets ------------------------------------------------------

	let sharing = $state(false);
	let recipeOpen = $state(false);
	let detail = $state<DishDetail | null>(null);
	const recipeDish = $derived(detail?.id === pickedId ? detail : picked);

	function openRecipe() {
		if (!picked) return;
		const id = picked.id;
		if (detail?.id !== id) detail = null;
		recipeOpen = true;
		loadDetail(id);
	}

	function loadDetail(id: string) {
		void getDish(id).then((result) => {
			if (pickedId !== id) return;
			if (result.ok) detail = result.data;
			else if (result.status === 404) closeRecipe();
		});
	}

	/** Logged from the recipe sheet: confirm it here too, and refresh the cook count. */
	function onlogged(dishId: string, loggedSlot: MealSlot) {
		if (pickedId === dishId) {
			logged = { dishId, slot: loggedSlot };
			logging = false;
			loadDetail(dishId);
		}
		void invalidateAll();
	}

	function closeRecipe() {
		recipeOpen = false;
	}

	async function ondeleted() {
		recipeOpen = false;
		pickedId = null;
		detail = null;
		resetLog();
		onmenuchange();
		await invalidateAll();
	}

	const chip =
		'inline-flex min-h-touch shrink-0 items-center rounded-full border px-4 text-sm whitespace-nowrap transition-colors duration-150 ease-settle';
	const secondary =
		'inline-flex min-h-touch items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted';
</script>

{#if data.dishes.length === 0}
	<section
		class="flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
	>
		<div
			class="mb-6 grid size-32 place-items-center rounded-full border-[6px] border-line bg-surface"
			aria-hidden="true"
		>
			<div class="size-20 rounded-full bg-line/60"></div>
		</div>
		<h2 class="font-display text-xl text-ink">Nothing to pick from yet</h2>
		<p class="mt-2 max-w-[32ch] text-sm leading-relaxed text-muted">
			{data.available
				? 'Save a few dishes to the menu and the picker will suggest one, favouring the ones you haven’t made in a while.'
				: 'The menu can’t be reached right now. Try again soon.'}
		</p>
		{#if data.available}
			<a
				href={resolve('/')}
				class="mt-6 inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97]"
			>
				Go to the menu
			</a>
		{/if}
	</section>
{:else}
	<section aria-label="Narrow the pick" class="grid gap-3">
		{#if data.labels.length > 0}
			<div
				role="group"
				aria-label="Filter by label"
				class="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 pb-1"
			>
				<button
					type="button"
					aria-pressed={!label}
					onclick={() => setLabel('')}
					class={[
						chip,
						!label
							? 'border-accent bg-accent/10 font-semibold text-ink'
							: 'border-line bg-surface text-ink hover:border-muted'
					]}
				>
					All
				</button>
				{#each data.labels as item (item.label)}
					<button
						type="button"
						aria-pressed={label === item.label}
						onclick={() => setLabel(label === item.label ? '' : item.label)}
						class={[
							chip,
							label === item.label
								? 'border-accent bg-accent/10 font-semibold text-ink'
								: 'border-line bg-surface text-ink hover:border-muted'
						]}
					>
						{item.label}
					</button>
				{/each}
			</div>
		{/if}

		{#if data.tags.length > 0}
			<label class="flex items-center gap-3 text-sm text-muted">
				<span class="shrink-0">With</span>
				<select
					value={tag}
					onchange={(e) => setTag(e.currentTarget.value)}
					class="min-h-touch w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink hover:border-muted focus:border-accent"
					aria-label="Ingredient"
				>
					<option value="">Any ingredient</option>
					{#each data.tags as item (item.tag)}
						<option value={item.tag}>{item.tag}</option>
					{/each}
				</select>
			</label>
		{/if}
	</section>

	{#if candidates.length === 0}
		<section
			class="mt-6 flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
		>
			<h2 class="font-display text-xl text-ink">Nothing on the menu matches</h2>
			<p class="mt-2 max-w-[30ch] text-sm leading-relaxed text-muted">
				No dish fits both of those. Widen the net and spin again.
			</p>
			<button
				type="button"
				onclick={clearFilters}
				class="mt-6 inline-flex min-h-touch items-center rounded-full border border-line bg-surface px-6 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted"
			>
				Clear filters
			</button>
		</section>
	{:else}
		<section class="mt-6 rounded-card bg-surface p-5 shadow-plate" aria-live="polite">
			{#if picked}
				{#key spins}
					<div class="settle mx-auto w-full max-w-60">
						<DishPlate
							name={picked.name}
							plateStyle={picked.plateStyle}
							plateShape={picked.plateShape}
							photoUrl={picked.coverUrl}
							isCutout={picked.coverIsCutout}
							label={picked.coverUrl ? `${picked.name} on its plate` : null}
						/>
					</div>
				{/key}
				<div class="mt-5 text-center">
					<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">Tonight, maybe</p>
					<h2 class="mt-1 font-display text-3xl leading-tight text-ink" data-testid="picked-dish">
						{picked.name}
					</h2>
					<div class="mt-2 flex flex-wrap items-center justify-center gap-2 text-sm text-muted">
						{#if picked.label}
							<span class="rounded-full border border-line px-3 py-0.5 text-xs text-ink">
								{picked.label}
							</span>
						{/if}
						<span class="inline-flex items-center gap-2">
							<span
								class={[
									'size-2 rounded-full',
									picked.cookCount > 0 ? 'bg-sage' : 'border border-line'
								]}
								aria-hidden="true"
							></span>
							{cookStamp(picked.cookCount, picked.lastCookedDate)}
						</span>
					</div>
				</div>
			{:else}
				<div class="flex flex-col items-center py-4 text-center">
					<div
						class="grid size-40 place-items-center rounded-full border-2 border-dashed border-line"
						aria-hidden="true"
					>
						<div class="size-24 rounded-full bg-line/50"></div>
					</div>
					<h2 class="mt-5 font-display text-xl text-ink">Can’t decide?</h2>
					<p class="mt-1 max-w-[30ch] text-sm text-muted">
						{candidates.length === 1
							? 'One dish fits. Let it come to the table.'
							: `Let the menu choose from ${candidates.length} dishes.`}
					</p>
				</div>
			{/if}

			<div class="mt-6 grid">
				<button
					type="button"
					onclick={pick}
					class="inline-flex min-h-touch items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink shadow-plate transition-transform duration-150 ease-settle active:scale-[0.97]"
				>
					{picked ? 'Spin again' : 'Pick a dish'}
				</button>
			</div>

			{#if picked}
				<div class="mt-3 grid grid-cols-3 gap-2">
					<button
						type="button"
						onclick={() => {
							logging = !logging;
							logged = null;
							logError = null;
						}}
						aria-expanded={logging}
						class={[secondary, 'px-2', logging && 'border-accent']}
					>
						Log for today
					</button>
					<button type="button" onclick={() => (sharing = true)} class={[secondary, 'px-2']}>
						Share card
					</button>
					<button type="button" onclick={openRecipe} class={[secondary, 'px-2']}>
						View recipe
					</button>
				</div>

				{#if logging}
					<div class="mt-3 grid gap-3 rounded-xl border border-line bg-bg p-3">
						<fieldset>
							<legend class="mb-2 text-sm font-medium text-ink">Which meal today?</legend>
							<div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
								{#each MEAL_SLOTS as option (option)}
									<label
										class={[
											'flex min-h-touch cursor-pointer items-center justify-center rounded-xl border bg-surface px-2 text-sm transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
											slot === option
												? 'border-accent font-semibold text-ink'
												: 'border-line text-ink hover:border-muted'
										]}
									>
										<input
											type="radio"
											name="pick-slot"
											value={option}
											checked={slot === option}
											onchange={() => (slot = option)}
											class="sr-only"
										/>
										{SLOT_LABELS[option]}
									</label>
								{/each}
							</div>
						</fieldset>
						<FormAlert message={logError} />
						<button
							type="button"
							onclick={logToday}
							disabled={logBusy}
							class="inline-flex min-h-touch items-center justify-center rounded-full border-2 border-accent px-5 text-sm font-semibold text-ink disabled:cursor-progress disabled:opacity-60"
						>
							{logBusy ? 'Logging…' : `Log ${SLOT_LABELS[slot].toLowerCase()}`}
						</button>
					</div>
				{/if}

				{#if logged && logged.dishId === picked.id}
					<p
						class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sage/60 bg-sage/10 px-3.5 py-2 text-sm text-ink"
						role="status"
					>
						<span>Logged for {SLOT_LABELS[logged.slot].toLowerCase()} today.</span>
						<a
							href={resolve('/calendar')}
							class="inline-flex min-h-touch items-center font-medium underline decoration-line decoration-2 underline-offset-4 hover:decoration-accent"
						>
							See the calendar
						</a>
					</p>
				{/if}
			{/if}
		</section>

		{#if filtered}
			<p class="mt-3 text-center text-sm text-muted">
				Picking from {candidates.length === 1 ? '1 dish' : `${candidates.length} dishes`}.
				<button
					type="button"
					onclick={clearFilters}
					class="min-h-touch px-1 font-medium text-ink underline-offset-4 hover:underline"
				>
					Clear filters
				</button>
			</p>
		{/if}
	{/if}
{/if}

<ShareCardSheet
	open={sharing && picked !== null}
	card={picked ? { kind: 'dish', dish: picked } : null}
	onclose={() => (sharing = false)}
/>

<DishDetailSheet
	dish={recipeDish}
	open={recipeOpen && recipeDish !== null}
	onclose={closeRecipe}
	{ondeleted}
	onchanged={(dish) => {
		detail = dish;
		void invalidateAll();
	}}
	{onlogged}
	ontag={(value) => {
		closeRecipe();
		label = '';
		setTag(value);
	}}
/>

<style>
	/* The picker's one signature moment: the plate turns and settles once. */
	.settle {
		animation: plate-settle 420ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	@keyframes plate-settle {
		from {
			transform: rotate(-24deg) scale(0.94);
			opacity: 0.4;
		}
	}
</style>
