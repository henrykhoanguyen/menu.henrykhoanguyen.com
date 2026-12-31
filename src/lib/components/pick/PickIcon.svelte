<script lang="ts" module>
	// 24px stroke icons for the Pick screen.
	const PATHS = {
		heart:
			'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z',
		close: 'M6 6l12 12M18 6 6 18',
		recipe:
			'M6 4h11a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1Zm-1 14a2 2 0 0 1 2-2h11M9 8h5',
		sound: 'M4 10v4h3l5 4V6L7 10H4Zm11.5-1a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
		muted: 'M4 10v4h3l5 4V6L7 10H4Zm12 0 4 4m0-4-4 4',
		play: 'M8 5.5v13l10.5-6.5L8 5.5Z',
		pause: 'M9 6v12M15 6v12',
		check: 'M5 12.5l4.5 4.5L19 7.5'
	};
	export type PickIconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let {
		name,
		filled = false,
		class: className = 'size-5'
	}: { name: PickIconName; filled?: boolean; class?: string } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	class={['shrink-0', className]}
	fill={filled ? 'currentColor' : 'none'}
	stroke="currentColor"
	stroke-width="1.8"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path d={PATHS[name]} />
</svg>
