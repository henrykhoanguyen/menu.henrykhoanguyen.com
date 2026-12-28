<script lang="ts">
	// A dish served on its plate. Without a photo the empty glaze shows, marked
	// with the dish's initial in the rim colour so every plate stays legible.
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
	import { dishInitial } from '$lib/menu';
	import { getPlate } from '$lib/plates';

	let {
		name,
		plateStyle,
		plateShape,
		photoUrl = null,
		isCutout = false,
		label = null,
		class: className = ''
	}: {
		name: string;
		plateStyle: string | null | undefined;
		plateShape?: string | null;
		photoUrl?: string | null;
		/** The photo is a transparent food cutout that sits on top of the plate. */
		isCutout?: boolean;
		/** Accessible name; omit when nearby text already names the dish. */
		label?: string | null;
		class?: string;
	} = $props();

	const initial = $derived(dishInitial(name));
	const rim = $derived(getPlate(plateStyle).rim);
</script>

<span class={['@container relative block aspect-square w-full', className]}>
	<CeramicPlate {plateStyle} {plateShape} {photoUrl} {isCutout} {label} />
	{#if !photoUrl && initial}
		<span
			class="pointer-events-none absolute inset-0 grid place-items-center font-display text-[30cqw] leading-none opacity-70"
			style:color={rim}
			aria-hidden="true"
		>
			{initial}
		</span>
	{/if}
</span>
