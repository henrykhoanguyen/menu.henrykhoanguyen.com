<script lang="ts">
	let { title, eyebrow }: { title: string; eyebrow?: string } = $props();
</script>

<svelte:head>
	<title>{title === 'Menu' ? 'Menu' : `${title} · Menu`}</title>
</svelte:head>

<header class="pt-6 pb-4">
	{#if eyebrow}
		<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">{eyebrow}</p>
	{/if}
	<h1 class="font-display text-3xl leading-tight text-ink">{title}</h1>
</header>
