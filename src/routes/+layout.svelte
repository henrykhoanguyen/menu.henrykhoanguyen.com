<script lang="ts">
	import { onMount } from 'svelte';
	import { dev } from '$app/environment';
	import BottomNav from '$lib/components/BottomNav.svelte';
	import '../app.css';

	let { children } = $props();

	onMount(() => {
		// The dev server rebuilds constantly; a service worker would serve stale pages.
		if (!dev && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {});
		}
	});
</script>

<div class="flex min-h-dvh flex-col pt-safe">
	<main
		class="mx-auto w-full max-w-lg flex-1 px-safe pb-[calc(4.5rem+env(safe-area-inset-bottom))]"
	>
		{@render children()}
	</main>
	<BottomNav />
</div>
