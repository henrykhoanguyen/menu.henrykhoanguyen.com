<script lang="ts">
	// A handmade plate drawn in SVG from the catalog in $lib/plates. Pass a
	// photo to serve the dish in the well; without one the empty glaze shows.
	import {
		WELL_RATIO,
		getPlate,
		isValidPlateShape,
		plateOutline,
		plateSpeckles,
		type PlateShape
	} from '$lib/plates';

	let {
		plateStyle,
		plateShape = null,
		photoUrl = null,
		label = null,
		size = '100%',
		class: className = ''
	}: {
		plateStyle: string | null | undefined;
		/** Overrides the plate's own shape when it is a valid shape. */
		plateShape?: string | null;
		photoUrl?: string | null;
		/** Accessible name; omit for a decorative plate. */
		label?: string | null;
		size?: string;
		class?: string;
	} = $props();

	const uid = $props.id();
	const R = 46;

	const plate = $derived(getPlate(plateStyle));
	const shape = $derived<PlateShape>(isValidPlateShape(plateShape) ? plateShape : plate.shape);
	const wellR = $derived(R * WELL_RATIO[shape]);
	const body = $derived(plateOutline(shape, R));
	const well = $derived(plateOutline(shape, wellR));
	const flecks = $derived(
		plate.finish === 'speckled' || plate.speckle
			? plateSpeckles(plate.id, plate.finish === 'speckled' ? 34 : 14, R - 4)
			: []
	);
	// Crackle: short broken lines reusing the fleck generator as a seed.
	const cracks = $derived(
		plate.finish === 'crackle'
			? plateSpeckles(`${plate.id}-crackle`, 16, R - 6).map((p, i, all) => {
					const q = all[(i + 5) % all.length];
					const mx = ((p.x + q.x) / 2 + (i % 2 ? 3 : -3)).toFixed(2);
					const my = ((p.y + q.y) / 2 + (i % 3 ? -2 : 2)).toFixed(2);
					return `M${p.x} ${p.y}L${mx} ${my}L${((p.x + q.x * 2) / 3).toFixed(2)} ${((p.y + q.y * 2) / 3).toFixed(2)}`;
				})
			: []
	);
	const rimWidth = $derived(plate.finish === 'rimmed' ? 3.2 : 1.4);
</script>

<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role={label ? 'img' : undefined}
	aria-label={label ?? undefined}
	aria-hidden={label ? undefined : 'true'}
	data-plate={plate.id}
	data-shape={shape}
>
	<defs>
		<clipPath id="{uid}-body"><path d={body} /></clipPath>
		<clipPath id="{uid}-well"><path d={well} /></clipPath>
		<radialGradient id="{uid}-depth" cx="50%" cy="45%" r="55%">
			<stop offset="0%" stop-color="#000" stop-opacity="0" />
			<stop offset="75%" stop-color="#000" stop-opacity={shape === 'bowl' ? 0.1 : 0.03} />
			<stop offset="100%" stop-color="#000" stop-opacity={shape === 'bowl' ? 0.22 : 0.08} />
		</radialGradient>
		<radialGradient id="{uid}-pool" cx="50%" cy="50%" r="50%">
			<stop offset="0%" stop-color={plate.glaze} />
			<stop offset="100%" stop-color={plate.accent} />
		</radialGradient>
	</defs>

	<!-- Pottery-on-linen shadow: low and soft, never floating. -->
	<path d={body} transform="translate(0 2.2)" fill="#2B241E" opacity="0.12" />

	<path d={body} fill={plate.glaze} stroke={plate.rim} stroke-width={rimWidth} />

	{#if plate.finish === 'striped'}
		<path d={plateOutline(shape, R - 4)} fill="none" stroke={plate.accent} stroke-width="1.6" />
		<path d={plateOutline(shape, R - 7)} fill="none" stroke={plate.rim} stroke-width="0.6" />
	{/if}

	<path
		d={well}
		fill={plate.finish === 'celadon'
			? `url(#${uid}-pool)`
			: plate.finish === 'terracotta'
				? plate.accent
				: plate.glaze}
		stroke={plate.accent}
		stroke-width={plate.finish === 'rimmed' ? 1.2 : 0.8}
	/>
	<path d={well} fill="url(#{uid}-depth)" />

	{#if flecks.length}
		<g clip-path="url(#{uid}-body)" fill={plate.speckle ?? plate.rim} opacity="0.7">
			{#each flecks as fleck, i (i)}
				<circle cx={fleck.x} cy={fleck.y} r={fleck.r} />
			{/each}
		</g>
	{/if}

	{#if cracks.length}
		<g
			clip-path="url(#{uid}-body)"
			fill="none"
			stroke={plate.accent}
			stroke-width="0.35"
			stroke-linecap="round"
			opacity="0.7"
		>
			{#each cracks as d, i (i)}
				<path {d} />
			{/each}
		</g>
	{/if}

	{#if photoUrl}
		<image
			href={photoUrl}
			x={50 - wellR}
			y={50 - wellR}
			width={wellR * 2}
			height={wellR * 2}
			preserveAspectRatio="xMidYMid slice"
			clip-path="url(#{uid}-well)"
		/>
		<path d={well} fill="none" stroke={plate.accent} stroke-width="0.8" />
	{/if}

	<!-- Glaze sheen. -->
	<ellipse
		cx="36"
		cy="30"
		rx="16"
		ry="8"
		transform="rotate(-30 36 30)"
		fill="#FFFFFF"
		opacity={plate.finish === 'matte' || plate.finish === 'terracotta' ? 0.08 : 0.18}
		clip-path="url(#{uid}-body)"
	/>
</svg>
