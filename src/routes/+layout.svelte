<script lang="ts">
	import { onMount } from 'svelte';
	import { dev } from '$app/environment';
	import { invalidateAll } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import BottomNav from '$lib/components/BottomNav.svelte';
	import { sync } from '$lib/stores/sync.svelte';
	import '../app.css';

	let { children, data } = $props();

	// Sign-in and invite screens stand alone, without the app's tab bar.
	const standalone = $derived(
		page.route.id === '/login' || (page.route.id ?? '').startsWith('/invite/')
	);

	onMount(() => {
		// A hydration marker, so end-to-end tests wait for it instead of retrying taps.
		document.documentElement.dataset.hydrated = '';
		// The dev server rebuilds constantly; a service worker would serve stale pages.
		if (!dev && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {});
		}
		// Another member changed something: refetch whatever this page shows,
		// unless a navigation is already in flight (which loads fresh data and
		// would otherwise be cancelled by invalidateAll).
		return sync.onChange(() => {
			if (!navigating.to) void invalidateAll();
		});
	});

	$effect(() => {
		if (data.user) return sync.start();
	});
</script>

<div class="flex min-h-dvh flex-col pt-safe">
	<main
		class={[
			'mx-auto w-full max-w-lg flex-1 px-safe',
			standalone ? 'pb-safe' : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))]'
		]}
	>
		{@render children()}
	</main>
	{#if !standalone}
		<BottomNav />
	{/if}
</div>
