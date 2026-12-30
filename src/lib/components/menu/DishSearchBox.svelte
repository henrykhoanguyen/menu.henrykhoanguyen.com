<script lang="ts">
	// Looks up a recipe to start a dish from. Typing searches as you go (stale
	// searches are cancelled), suggestion chips fill in a query, and picking a
	// result loads its recipe and photo for the form to fill itself with.
	import { onDestroy } from 'svelte';
	import {
		fetchRecipeImage,
		getRecipeDetail,
		searchRecipes,
		type RecipeDetail,
		type RecipeSearch,
		type RecipeSummary
	} from '$lib/client/assist';

	let {
		onselect,
		disabled = false
	}: {
		onselect: (detail: RecipeDetail, image: Blob | null) => void;
		disabled?: boolean;
	} = $props();

	const DEBOUNCE_MS = 250;
	const LISTBOX_ID = 'recipe-results';
	const optionId = (i: number) => `recipe-option-${i}`;

	let input = $state<HTMLInputElement>();
	let listbox = $state<HTMLUListElement>();
	let query = $state('');
	// Searching starts on first focus, so opening the form costs nothing.
	let started = $state(false);
	let search = $state.raw<RecipeSearch | null>(null);
	let searching = $state(false);
	let expanded = $state(false);
	let active = $state(-1);
	let loading = $state<RecipeSummary | null>(null);
	let error = $state<string | null>(null);
	let picking: AbortController | null = null;
	onDestroy(() => picking?.abort());

	const items = $derived(search?.items ?? []);
	const open = $derived(expanded && items.length > 0);
	const typed = $derived(query.trim());
	const status = $derived(
		loading
			? `Loading ${loading.name}…`
			: searching
				? 'Searching…'
				: search && typed.length >= 2 && search.query === typed && !items.length
					? `No recipes found for “${typed}”.`
					: open
						? `${items.length} recipes found. Use the arrow keys to look through them.`
						: ''
	);

	$effect(() => {
		if (!started) return;
		const q = typed;
		const controller = new AbortController();
		const timer = setTimeout(
			async () => {
				searching = true;
				const result = await searchRecipes(q, controller.signal);
				if (controller.signal.aborted) return;
				searching = false;
				if (!result.ok) {
					error = result.error;
					return;
				}
				error = null;
				search = result.data;
				active = -1;
				expanded = result.data.items.length > 0;
			},
			q ? DEBOUNCE_MS : 0
		);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	function suggest(text: string) {
		input?.focus();
		if (query === text) expanded = true;
		else query = text;
	}

	function highlight(i: number) {
		active = i;
		listbox?.querySelector(`#${optionId(i)}`)?.scrollIntoView({ block: 'nearest' });
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			if (!items.length) return;
			event.preventDefault();
			if (!open) {
				expanded = true;
				highlight(event.key === 'ArrowDown' ? 0 : items.length - 1);
			} else if (event.key === 'ArrowDown') highlight(Math.min(active + 1, items.length - 1));
			else highlight(Math.max(active - 1, 0));
		} else if (event.key === 'Enter') {
			// Never submit the dish form from the search box.
			event.preventDefault();
			if (open && active >= 0) choose(items[active]);
		} else if (event.key === 'Escape' && open) {
			// Close the list, not the sheet around it.
			event.preventDefault();
			event.stopPropagation();
			expanded = false;
			active = -1;
		}
	}

	async function choose(item: RecipeSummary) {
		expanded = false;
		active = -1;
		error = null;
		loading = item;
		picking?.abort();
		const job = new AbortController();
		picking = job;
		const [detail, summaryImage] = await Promise.all([
			getRecipeDetail(item.id, job.signal),
			item.proxyImageUrl ? fetchRecipeImage(item.proxyImageUrl).catch(() => null) : null
		]);
		if (job.signal.aborted) return;
		// Some recipes only get a photo with their detail (a recipe card or Wikipedia).
		let image = summaryImage;
		if (
			!image &&
			detail.ok &&
			detail.data.proxyImageUrl &&
			detail.data.proxyImageUrl !== item.proxyImageUrl
		) {
			image = await fetchRecipeImage(detail.data.proxyImageUrl).catch(() => null);
			if (job.signal.aborted) return;
		}
		loading = null;
		picking = null;
		if (detail.ok) onselect(detail.data, image);
		else error = detail.error;
	}

	const subtitle = (item: RecipeSummary) =>
		[item.category, item.cuisine].filter(Boolean).join(' · ') || 'Recipe';
</script>

<div class="grid gap-2">
	<label for="recipe-search" class="text-sm font-medium text-ink">Find a recipe</label>
	<input
		bind:this={input}
		bind:value={query}
		id="recipe-search"
		type="search"
		role="combobox"
		aria-expanded={open}
		aria-controls={LISTBOX_ID}
		aria-autocomplete="list"
		aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
		aria-describedby="recipe-search-hint"
		autocomplete="off"
		enterkeyhint="search"
		maxlength={80}
		placeholder="Pho, carbonara, banana bread…"
		disabled={disabled || loading !== null}
		onfocus={() => (started = true)}
		oninput={() => (expanded = true)}
		{onkeydown}
		class="min-h-touch w-full rounded-xl border border-line bg-bg px-3.5 text-base text-ink caret-accent transition-colors duration-150 ease-settle placeholder:text-muted hover:border-muted focus:border-accent disabled:opacity-60"
	/>
	<p id="recipe-search-hint" class="text-xs leading-relaxed text-muted">
		Fills in the name, ingredients, steps and photo. You can change any of it.
	</p>

	{#if search?.suggestions.length}
		<div
			class="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
			role="group"
			aria-label="Suggested dishes"
		>
			{#each search.suggestions as suggestion (suggestion)}
				<button
					type="button"
					onclick={() => suggest(suggestion)}
					disabled={disabled || loading !== null}
					class="inline-flex min-h-touch shrink-0 items-center rounded-full border border-line px-3.5 text-sm text-ink transition-colors duration-150 hover:border-muted disabled:opacity-50"
				>
					{suggestion}
				</button>
			{/each}
		</div>
	{/if}

	<!-- Five 3.5rem rows show at once; the rest scroll. -->
	<ul
		bind:this={listbox}
		id={LISTBOX_ID}
		role="listbox"
		aria-label="Recipes"
		hidden={!open}
		class="max-h-[calc(17.5rem+2px)] divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line bg-bg"
	>
		{#each items as item, i (item.id)}
			<!-- The input keeps focus and handles the keys; a click picks the row. -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<li
				id={optionId(i)}
				role="option"
				aria-selected={i === active}
				onmousedown={(event) => event.preventDefault()}
				onmousemove={() => (active = i)}
				onclick={() => choose(item)}
				class={[
					'flex h-14 cursor-pointer items-center gap-3 px-3 transition-colors duration-150',
					i === active && 'bg-surface'
				]}
			>
				<span
					class={[
						'relative size-10 shrink-0 overflow-hidden rounded-full border-2 bg-surface',
						i === active ? 'border-accent' : 'border-line'
					]}
				>
					{#if item.proxyImageUrl}
						<img
							src={item.proxyImageUrl}
							alt=""
							loading="lazy"
							decoding="async"
							onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)}
							class="size-full object-cover"
						/>
					{/if}
				</span>
				<span class="grid min-w-0">
					<span class={['truncate text-sm text-ink', i === active && 'font-semibold']}>
						{item.name}
					</span>
					<span class="truncate text-xs text-muted">{subtitle(item)}</span>
				</span>
			</li>
		{/each}
	</ul>

	<p class="text-xs text-muted" aria-live="polite">{status}</p>
	{#if error}
		<p class="text-sm font-medium text-ink" role="alert">
			<span class="text-accent" aria-hidden="true">●</span>
			{error}
		</p>
	{/if}
</div>
