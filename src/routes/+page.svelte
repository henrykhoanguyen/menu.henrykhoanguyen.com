<script lang="ts">
	// The household's menu: every dish on its plate, with search, filters and
	// the recipe and edit sheets. The server load gives the unfiltered menu;
	// filtered views come from GET /api/dishes. When another member changes
	// something, the root layout's invalidateAll reruns the load, and the
	// effects below refetch the filtered view and the open dish.
	import { invalidateAll } from '$app/navigation';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ShareCardSheet from '$lib/components/ShareCardSheet.svelte';
	import { getDish, listDishes, type Dish, type DishDetail } from '$lib/client/dishes';
	import DishCard from '$lib/components/menu/DishCard.svelte';
	import DishDetailSheet from '$lib/components/menu/DishDetailSheet.svelte';
	import DishFormSheet from '$lib/components/menu/DishFormSheet.svelte';
	import MenuFilters from '$lib/components/menu/MenuFilters.svelte';
	import {
		EMPTY_FILTERS,
		buildDishQuery,
		dishCountLabel,
		hasActiveFilters,
		type MenuFilters as Filters
	} from '$lib/menu';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let filters = $state<Filters>({ ...EMPTY_FILTERS });
	const query = $derived(buildDishQuery(filters));
	const filtered = $derived(hasActiveFilters(filters));

	// --- Menu list ----------------------------------------------------------------

	let results = $state<{ query: string; dishes: Dish[] } | null>(null);
	let loading = $state(false);
	let loadError = $state<string | null>(null);
	let requestSeq = 0;

	const dishes = $derived(query ? (results?.dishes ?? data.dishes) : data.dishes);
	const total = $derived(data.dishes.length);

	async function refresh(q: string) {
		const seq = ++requestSeq;
		loading = true;
		const result = await listDishes(q);
		if (seq !== requestSeq) return;
		loading = false;
		if (result.ok) {
			results = { query: q, dishes: result.data };
			loadError = null;
		} else loadError = result.error;
	}

	$effect(() => {
		const q = query;
		void data.dishes; // refetch the filtered view when the menu changes
		if (!q) {
			requestSeq++;
			results = null;
			loading = false;
			loadError = null;
			return;
		}
		void refresh(q);
	});

	function clearFilters() {
		filters = { ...EMPTY_FILTERS, sort: filters.sort };
	}

	// --- Dish detail ----------------------------------------------------------------

	let openId = $state<string | null>(null);
	let detail = $state<DishDetail | null>(null);
	let detailSeq = 0;
	const openDish = $derived.by(() => {
		if (!openId) return null;
		if (detail?.id === openId) return detail;
		return dishes.find((d) => d.id === openId) ?? data.dishes.find((d) => d.id === openId) ?? null;
	});

	$effect(() => {
		const id = openId;
		void data.dishes; // a sync refresh reloads the open dish too
		if (!id) return;
		const seq = ++detailSeq;
		void getDish(id).then((result) => {
			if (seq !== detailSeq || openId !== id) return;
			if (result.ok) detail = result.data;
			else if (result.status === 404) closeDetail();
		});
	});

	function openDetail(dish: Dish) {
		if (detail?.id !== dish.id) detail = null;
		openId = dish.id;
	}

	function closeDetail() {
		detailSeq++;
		openId = null;
		detail = null;
	}

	// --- Add / edit -----------------------------------------------------------------

	let formOpen = $state(false);
	let formDish = $state<DishDetail | null>(null);

	function openAdd() {
		formDish = null;
		formOpen = true;
	}

	function openEdit() {
		if (!detail) return;
		formDish = detail;
		formOpen = true;
	}

	async function onsaved(dish: DishDetail) {
		detailSeq++;
		formOpen = false;
		formDish = null;
		detail = dish;
		openId = dish.id;
		await invalidateAll();
	}

	async function ondeleted() {
		closeDetail();
		await invalidateAll();
	}

	// --- Share the menu ---------------------------------------------------------------

	let sharingMenu = $state(false);

	function filterByTag(tag: string) {
		closeDetail();
		filters = { ...EMPTY_FILTERS, sort: filters.sort, tag };
	}
</script>

<div class="flex items-end justify-between gap-3">
	<PageHeader title="Menu" eyebrow={dishCountLabel(total)} />
	{#if total > 0}
		<button
			type="button"
			onclick={openAdd}
			class="mb-4 inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-full bg-accent pr-5 pl-4 text-sm font-semibold text-accent-ink shadow-plate transition-transform duration-150 ease-settle active:scale-[0.97]"
		>
			<svg
				viewBox="0 0 24 24"
				class="size-4"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<path d="M12 5v14M5 12h14" />
			</svg>
			Add dish
		</button>
	{/if}
</div>

{#if total === 0}
	<section
		class="flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
	>
		<div
			class="mb-6 grid size-40 place-items-center rounded-full border-[6px] border-accent bg-surface shadow-plate"
			aria-hidden="true"
		>
			<div class="size-24 rounded-full bg-line/60"></div>
		</div>
		<h2 class="font-display text-xl text-ink">Your plate is empty</h2>
		<p class="mt-2 max-w-[30ch] text-sm leading-relaxed text-muted">
			Save the dishes your household cooks, and they’ll sit here as a menu to choose from.
		</p>
		<button
			type="button"
			onclick={openAdd}
			class="mt-6 inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97]"
		>
			Add your first dish
		</button>
	</section>
{:else}
	<MenuFilters
		bind:filters
		labels={data.labels}
		tags={data.tags}
		resultCount={dishes.length}
		busy={loading}
	/>

	{#if loadError}
		<p class="mt-4 rounded-xl border border-accent px-3.5 py-3 text-sm text-ink" role="alert">
			{loadError}
		</p>
	{/if}

	{#if dishes.length === 0 && filtered}
		<section
			class="mt-6 flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
		>
			<h2 class="font-display text-xl text-ink">Nothing on the menu matches</h2>
			<p class="mt-2 max-w-[30ch] text-sm leading-relaxed text-muted">
				Try another word, or see the whole menu again.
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
		<ul
			class={[
				'mt-5 grid grid-cols-2 gap-x-3 gap-y-5 transition-opacity duration-150 sm:grid-cols-3',
				loading && 'opacity-70'
			]}
			aria-label="Dishes"
			aria-busy={loading}
		>
			{#each dishes as dish (dish.id)}
				<li>
					<DishCard {dish} onopen={openDetail} />
				</li>
			{/each}
		</ul>
	{/if}

	{#if dishes.length > 0}
		<div class="mt-8 flex justify-center">
			<button
				type="button"
				onclick={() => (sharingMenu = true)}
				class="inline-flex min-h-touch items-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted"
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
					<path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
				</svg>
				Share menu
			</button>
		</div>
	{/if}
{/if}

<ShareCardSheet
	open={sharingMenu}
	card={{ kind: 'menu', dishes: data.dishes, householdName: data.householdName }}
	onclose={() => (sharingMenu = false)}
/>

<DishDetailSheet
	dish={openDish}
	open={openId !== null && openDish !== null}
	onclose={closeDetail}
	onedit={openEdit}
	{ondeleted}
	onchanged={(dish) => {
		detail = dish;
		void invalidateAll();
	}}
	onlogged={() => void invalidateAll()}
	ontag={filterByTag}
/>

{#if formOpen}
	<DishFormSheet
		dish={formDish}
		labels={data.labels}
		onclose={() => (formOpen = false)}
		{onsaved}
	/>
{/if}
