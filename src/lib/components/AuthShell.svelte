<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, lede, children }: { title: string; lede?: string; children: Snippet } = $props();
</script>

<svelte:head>
	<title>{title} · Mynu</title>
</svelte:head>

<div
	class="flex min-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col justify-center py-10"
>
	<header class="mb-8 flex flex-col items-center text-center">
		<!-- The Mynu plate: a glazed rim around an empty well. -->
		<div
			class="mb-5 grid size-16 place-items-center rounded-full border-[5px] border-accent bg-surface shadow-plate"
			aria-hidden="true"
		>
			<div class="size-7 rounded-full bg-line"></div>
		</div>
		<h1 class="font-display text-3xl leading-tight text-balance text-ink">{title}</h1>
		{#if lede}
			<p class="mt-2 max-w-[34ch] text-sm leading-relaxed text-pretty text-muted">{lede}</p>
		{/if}
	</header>

	<div class="rounded-card bg-surface p-6 shadow-plate">
		{@render children()}
	</div>
</div>
