<script lang="ts">
	import { onMount } from 'svelte';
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
					'flex min-h-touch cursor-pointer items-center gap-3 rounded-xl border px-3 transition-colors duration-150',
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
	<HouseholdCard user={page.data.user} />
{/if}
