<script lang="ts">
	import { resolve } from '$app/paths';
	import PageHeader from '$lib/components/PageHeader.svelte';
</script>

<PageHeader title="Mynu" eyebrow="Tonight's menu" />

<section
	class="flex flex-col items-center rounded-card bg-surface px-6 py-10 text-center shadow-plate"
>
	<!-- An empty plate: the menu fills with dishes once recipes exist (T4). -->
	<div
		class="mb-6 grid size-40 place-items-center rounded-full border-[6px] border-accent bg-surface"
		aria-hidden="true"
	>
		<div class="size-24 rounded-full bg-line/60"></div>
	</div>
	<h2 class="font-display text-xl text-ink">Your plate is empty</h2>
	<p class="mt-2 max-w-[28ch] text-sm leading-relaxed text-muted">
		Dishes you save show up here as a menu for the household to choose from.
	</p>
	<a
		href={resolve('/pick')}
		class="mt-6 inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97]"
	>
		What should we cook?
	</a>
</section>
