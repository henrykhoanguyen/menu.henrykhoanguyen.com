<script lang="ts">
	// Search, label chips, tag chips and sort for the menu. The search box
	// waits 200ms after typing stops before narrowing; chips apply at once.
	import type { LabelCount, TagCount } from '$lib/client/dishes';
	import { SORT_OPTIONS, isMenuSort, type MenuFilters } from '$lib/menu';

	let {
		filters = $bindable(),
		labels,
		tags,
		resultCount,
		busy = false
	}: {
		filters: MenuFilters;
		labels: LabelCount[];
		tags: TagCount[];
		resultCount: number;
		busy?: boolean;
	} = $props();

	const DEBOUNCE_MS = 200;
	const MAX_TAG_CHIPS = 12;

	// Local text so typing stays instant; filters.q follows after the pause.
	let text = $state('');
	let lastQ = '';
	$effect(() => {
		// Outside changes (Clear filters) reset the box.
		if (filters.q !== lastQ) {
			lastQ = filters.q;
			text = filters.q;
		}
	});
	$effect(() => {
		const value = text;
		if (value === lastQ) return;
		const timer = setTimeout(() => {
			lastQ = value;
			filters.q = value;
		}, DEBOUNCE_MS);
		return () => clearTimeout(timer);
	});

	// Keep an active tag visible even when it isn't among the most used.
	const tagChips = $derived.by(() => {
		const top = tags.slice(0, MAX_TAG_CHIPS).map((t) => t.tag);
		return filters.tag && !top.includes(filters.tag) ? [filters.tag, ...top] : top;
	});
	const labelChips = $derived.by(() => {
		const all = labels.map((l) => l.label);
		return filters.label && !all.includes(filters.label) ? [filters.label, ...all] : all;
	});

	function clearSearch(input: HTMLInputElement | null) {
		text = '';
		lastQ = '';
		filters.q = '';
		input?.focus();
	}

	let searchInput = $state<HTMLInputElement | null>(null);

	const chip =
		'inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm whitespace-nowrap transition-colors duration-150 ease-settle';
</script>

<section aria-label="Search and filter" class="grid gap-3">
	<div class="relative">
		<label for="menu-search" class="sr-only">Search the menu</label>
		<svg
			viewBox="0 0 24 24"
			class="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted"
			fill="none"
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linecap="round"
			aria-hidden="true"
		>
			<circle cx="11" cy="11" r="6.5" />
			<path d="m16 16 4 4" />
		</svg>
		<input
			id="menu-search"
			bind:this={searchInput}
			bind:value={text}
			type="search"
			enterkeyhint="search"
			autocomplete="off"
			placeholder="Search dishes, labels, notes, tags"
			onkeydown={(e) => {
				if (e.key === 'Enter') {
					lastQ = text;
					filters.q = text;
				}
			}}
			class="min-h-12 w-full rounded-full border border-line bg-surface pr-12 pl-11 text-base text-ink caret-accent placeholder:text-muted hover:border-muted focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
		/>
		{#if text}
			<button
				type="button"
				onclick={() => clearSearch(searchInput)}
				aria-label="Clear search"
				class="absolute top-1/2 right-0.5 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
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
					<path d="M6 6l12 12M18 6 6 18" />
				</svg>
			</button>
		{/if}
	</div>

	{#if labelChips.length > 0}
		<div
			role="group"
			aria-label="Filter by label"
			class="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 pb-1"
		>
			<button
				type="button"
				aria-pressed={!filters.label}
				onclick={() => (filters.label = '')}
				class={[
					chip,
					!filters.label
						? 'border-accent bg-accent/10 font-semibold text-ink'
						: 'border-line bg-surface text-ink hover:border-muted'
				]}
			>
				All
			</button>
			{#each labelChips as label (label)}
				<button
					type="button"
					aria-pressed={filters.label === label}
					onclick={() => (filters.label = filters.label === label ? '' : label)}
					class={[
						chip,
						filters.label === label
							? 'border-accent bg-accent/10 font-semibold text-ink'
							: 'border-line bg-surface text-ink hover:border-muted'
					]}
				>
					{label}
				</button>
			{/each}
		</div>
	{/if}

	{#if tagChips.length > 0}
		<div
			role="group"
			aria-label="Filter by ingredient"
			class="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 pb-1"
		>
			{#each tagChips as tag (tag)}
				<button
					type="button"
					aria-pressed={filters.tag === tag}
					aria-label={filters.tag === tag ? `Stop filtering by ${tag}` : `Filter by ${tag}`}
					onclick={() => (filters.tag = filters.tag === tag ? '' : tag)}
					class={[
						chip,
						'px-3.5',
						filters.tag === tag
							? 'border-sage bg-sage/25 font-semibold text-ink'
							: 'border-transparent bg-sage/12 text-ink hover:border-sage/60'
					]}
				>
					{tag}
					{#if filters.tag === tag}
						<svg
							viewBox="0 0 24 24"
							class="size-3.5"
							fill="none"
							stroke="currentColor"
							stroke-width="2.2"
							stroke-linecap="round"
							aria-hidden="true"
						>
							<path d="M6 6l12 12M18 6 6 18" />
						</svg>
					{/if}
				</button>
			{/each}
		</div>
	{/if}

	<div class="flex items-center justify-between gap-3">
		<p class="text-sm text-muted" aria-live="polite" aria-busy={busy}>
			{resultCount === 1 ? '1 dish' : `${resultCount} dishes`}
		</p>
		<label class="flex items-center gap-2 text-sm text-muted">
			Sort
			<select
				value={filters.sort}
				onchange={(e) => {
					const value = e.currentTarget.value;
					if (isMenuSort(value)) filters.sort = value;
				}}
				class="min-h-touch rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink hover:border-muted focus:border-accent focus:outline-none"
			>
				{#each SORT_OPTIONS as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
		</label>
	</div>
</section>
