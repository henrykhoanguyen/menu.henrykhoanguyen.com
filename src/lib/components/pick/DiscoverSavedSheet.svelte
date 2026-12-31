<script lang="ts">
	// Saved / Shop: the recipes the household likes, matches first, and one
	// shopping list for all of them.
	import { onDestroy } from 'svelte';
	import { resolve } from '$app/paths';
	import type { ApiResult } from '$lib/api';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import DishPlate from '$lib/components/menu/DishPlate.svelte';
	import Sheet from '$lib/components/menu/Sheet.svelte';
	import {
		aggregateShoppingList,
		formatShoppingListText,
		likerNames,
		type DiscoverPost
	} from '$lib/discover';
	import type { DiscoverStore } from '$lib/stores/discover.svelte';
	import MatchBadge from './MatchBadge.svelte';
	import PickIcon from './PickIcon.svelte';

	let {
		discover,
		open,
		scheduled,
		onpromote,
		oncook,
		onschedule,
		onclose
	}: {
		discover: DiscoverStore;
		open: boolean;
		/** The dish just put on the calendar, to confirm it. */
		scheduled: string | null;
		/** Puts the post on the menu; resolves to what went wrong, or null. */
		onpromote: (post: DiscoverPost) => Promise<string | null>;
		oncook: (post: DiscoverPost) => void;
		/** Opens the calendar form, putting the post on the menu first if needed. */
		onschedule: (post: DiscoverPost) => Promise<string | null>;
		onclose: () => void;
	} = $props();

	type Tab = 'cook' | 'shop';
	let tab = $state<Tab>('cook');
	let tabButtons = $state<Partial<Record<Tab, HTMLButtonElement>>>({});
	let busy = $state<{ id: string; action: 'promote' | 'schedule' } | null>(null);
	let error = $state<string | null>(null);

	const items = $derived(aggregateShoppingList(discover.saved, discover.shopChecks));
	const unchecked = $derived(items.filter((item) => !item.checked).length);

	$effect(() => {
		if (open) error = null;
	});

	function selectTab(next: Tab) {
		tab = next;
		error = null;
	}

	function onTabKey(event: KeyboardEvent) {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		selectTab(tab === 'cook' ? 'shop' : 'cook');
		tabButtons[tab]?.focus();
	}

	async function show(change: Promise<ApiResult<unknown>>) {
		error = null;
		const result = await change;
		if (!result.ok) error = result.error;
	}

	async function run(post: DiscoverPost, action: 'promote' | 'schedule') {
		if (busy) return;
		busy = { id: post.id, action };
		error = null;
		error = await (action === 'promote' ? onpromote(post) : onschedule(post));
		busy = null;
	}

	// --- Copy -------------------------------------------------------------------

	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(copyTimer));

	async function copyList() {
		error = null;
		try {
			await navigator.clipboard.writeText(formatShoppingListText(items));
		} catch {
			error = 'The list couldn’t be copied from this browser.';
			return;
		}
		copied = true;
		clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copied = false), 2000);
	}

	const button =
		'inline-flex min-h-touch items-center justify-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted disabled:cursor-progress disabled:opacity-60';
</script>

{#snippet tabButton(id: Tab, label: string)}
	<button
		bind:this={tabButtons[id]}
		type="button"
		role="tab"
		id={`saved-tab-${id}`}
		aria-selected={tab === id}
		aria-controls="saved-panel"
		tabindex={tab === id ? 0 : -1}
		onclick={() => selectTab(id)}
		onkeydown={onTabKey}
		class={[
			'min-h-touch rounded-lg px-2 text-sm transition-colors duration-150',
			tab === id
				? 'bg-surface font-semibold text-ink ring-1 ring-accent'
				: 'text-muted hover:text-ink'
		]}
	>
		{label}
	</button>
{/snippet}

<Sheet {open} {onclose} labelledby="saved-title">
	<div class="px-4 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
		<div class="flex items-center justify-between">
			<h2 id="saved-title" class="font-display text-2xl text-ink">Saved / Shop</h2>
			<button
				type="button"
				onclick={onclose}
				class="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
				aria-label="Close"
			>
				<PickIcon name="close" />
			</button>
		</div>

		<div
			role="tablist"
			aria-label="Saved recipes"
			class="mt-2 mb-4 grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1"
		>
			{@render tabButton('cook', `Cook Later (${discover.saved.length})`)}
			{@render tabButton('shop', `Shop (${unchecked}/${items.length})`)}
		</div>

		<FormAlert message={error} />

		<div id="saved-panel" role="tabpanel" aria-labelledby={`saved-tab-${tab}`}>
			{#if discover.saved.length === 0}
				<div
					class="grid justify-items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
				>
					<h3 class="font-display text-xl text-ink">
						{tab === 'cook' ? 'Nothing saved yet' : 'Nothing to buy yet'}
					</h3>
					<p class="mt-2 max-w-[32ch] text-sm leading-relaxed text-muted">
						{tab === 'cook'
							? 'Like a recipe in the feed and it waits here for a free evening.'
							: 'Like a recipe in the feed and its ingredients land on this list.'}
						{#if tab === 'cook' && discover.memberCount > 1}
							When two of you like the same one, it’s a match.
						{/if}
					</p>
				</div>
			{:else if tab === 'cook'}
				<div role="status">
					{#if scheduled}
						<p
							class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sage/60 bg-sage/10 px-3.5 py-1 text-sm text-ink"
						>
							<span>{scheduled} is on the calendar.</span>
							<a
								href={resolve('/calendar')}
								class="inline-flex min-h-touch items-center font-medium underline decoration-line decoration-2 underline-offset-4 hover:decoration-accent"
							>
								See the calendar
							</a>
						</p>
					{/if}
				</div>
				<ul aria-label="Cook Later" class="grid gap-3">
					{#each discover.saved as entry (entry.id)}
						<li
							class={[
								'rounded-card border p-3',
								entry.isMatch ? 'border-accent bg-accent/5' : 'border-line'
							]}
						>
							<div class="flex items-start gap-3">
								<DishPlate
									name={entry.name}
									plateStyle={entry.plateStyle}
									plateShape={entry.plateShape}
									class="max-w-16 shrink-0"
								/>
								<div class="min-w-0 flex-1">
									{#if entry.isMatch}<MatchBadge />{/if}
									<h3 class="font-display text-xl leading-tight text-ink">{entry.name}</h3>
									<p class="mt-0.5 text-sm text-muted">
										{entry.cuisine} · {entry.prepMinutes} min
									</p>
									<p class="text-sm text-muted">
										Liked by {likerNames(entry.likedBy, discover.me?.id ?? null)}
									</p>
								</div>
								{#if entry.likedByMe}
									<button
										type="button"
										aria-label={`Remove ${entry.name}`}
										onclick={() => show(discover.setLike(entry.id, false))}
										class="-mt-1 -mr-1 grid size-touch shrink-0 place-items-center rounded-full text-muted hover:text-ink"
									>
										<PickIcon name="close" class="size-4" />
									</button>
								{/if}
							</div>
							<div class="mt-3 flex flex-wrap gap-2">
								{#if entry.promotedDishId}
									<a
										href={resolve('/')}
										class="inline-flex min-h-touch items-center gap-1.5 rounded-full border border-sage/60 bg-sage/15 px-4 text-sm font-semibold text-ink hover:border-sage"
									>
										<PickIcon name="check" class="size-4" />
										On Menu
									</a>
								{:else}
									<button
										type="button"
										disabled={busy !== null}
										onclick={() => run(entry, 'promote')}
										class={button}
									>
										{busy?.id === entry.id && busy.action === 'promote' ? 'Adding…' : 'Add to Menu'}
									</button>
								{/if}
								<button type="button" onclick={() => oncook(entry)} class={button}>Cook</button>
								<button
									type="button"
									disabled={busy !== null}
									onclick={() => run(entry, 'schedule')}
									class={button}
								>
									Schedule
								</button>
							</div>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
					<button type="button" onclick={copyList} class={button}>
						<span aria-live="polite">{copied ? 'Copied' : 'Copy list'}</span>
					</button>
					{#if unchecked < items.length}
						<button
							type="button"
							onclick={() => show(discover.clearChecked())}
							class="min-h-touch rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
						>
							Clear checked
						</button>
					{/if}
				</div>
				<ul aria-label="Shopping list" class="divide-y divide-line">
					{#each items as item (item.key)}
						<li>
							<label class="flex min-h-touch cursor-pointer items-center gap-3 py-2">
								<input
									type="checkbox"
									checked={item.checked}
									onchange={(e) => show(discover.setChecked(item.key, e.currentTarget.checked))}
									class="size-6 shrink-0 accent-accent"
								/>
								<span class="min-w-0">
									<span
										class={[
											'block text-base',
											item.checked ? 'text-muted line-through' : 'text-ink'
										]}
									>
										{item.name}
									</span>
									<span class="block text-xs text-muted">{item.dishes.join(', ')}</span>
								</span>
							</label>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
</Sheet>
