<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import HouseholdCard from '$lib/components/HouseholdCard.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import {
		DEFAULT_THEME,
		THEME_IDS,
		THEMES,
		applyTheme,
		currentTheme,
		type ThemeId
	} from '$lib/theme';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let selected = $state<ThemeId>(DEFAULT_THEME);

	onMount(() => {
		selected = currentTheme();
	});

	function choose(id: ThemeId) {
		selected = id;
		applyTheme(id);
	}
</script>

<PageHeader title="Settings" />

<fieldset class="rounded-card bg-surface p-4 shadow-plate">
	<legend class="sr-only">Theme</legend>
	<p class="mb-3 text-xs font-medium tracking-[0.14em] text-muted uppercase">Theme</p>
	<div class="grid gap-2">
		{#each THEME_IDS as id (id)}
			<label
				class={[
					'flex min-h-touch cursor-pointer items-center gap-3 rounded-xl border px-3 transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
					selected === id ? 'border-accent' : 'border-line'
				]}
			>
				<input
					type="radio"
					name="theme"
					value={id}
					checked={selected === id}
					onchange={() => choose(id)}
					class="sr-only"
				/>
				<span
					class="size-7 rounded-full border-4"
					style:background={THEMES[id].tokens.bg}
					style:border-color={THEMES[id].tokens.accent}
					aria-hidden="true"
				></span>
				<span class="text-sm font-medium text-ink">{THEMES[id].label}</span>
			</label>
		{/each}
	</div>
</fieldset>

{#if page.data.user}
	<HouseholdCard user={page.data.user} household={data.household} />
{/if}

<a
	href={resolve('/recap')}
	class="group mt-3 flex min-h-touch items-center gap-4 rounded-card bg-surface p-4 shadow-plate transition-colors duration-150"
>
	<span
		class="grid size-12 shrink-0 place-items-center rounded-full border-4 border-accent bg-bg"
		aria-hidden="true"
	>
		<span class="size-4 rounded-full bg-sage/60"></span>
	</span>
	<span class="min-w-0 flex-1">
		<span class="block text-xs font-medium tracking-[0.14em] text-muted uppercase">
			Annual recap
		</span>
		<span class="block font-display text-lg text-ink">View your year at the table</span>
	</span>
	<svg
		viewBox="0 0 24 24"
		class="size-5 shrink-0 text-muted transition-transform duration-150 ease-settle group-hover:translate-x-0.5 group-hover:text-ink"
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
