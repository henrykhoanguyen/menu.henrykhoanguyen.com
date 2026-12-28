<script lang="ts">
	// A handmade plate from the catalog in $lib/plates, shown as its studio
	// photograph (static/plates, made by scripts/generate-plates.mjs). Pass a
	// photo to serve the dish in the well; without one the empty glaze shows.
	// A transparent food cutout (isCutout) sits on top of the whole plate, free
	// to overhang the rim, with a soft contact shadow; a full-bleed photo covers
	// the well, so its shadow falls outside the clip. Bowls and cups are seen
	// from three-quarters: a full photo lies in perspective on the food's
	// surface inside the mouth (see wellGeometry).
	import {
		getPlate,
		isValidPlateShape,
		plateBody,
		plateImageUrl,
		wellGeometry,
		type PlateShape
	} from '$lib/plates';

	let {
		plateStyle,
		plateShape = null,
		photoUrl = null,
		isCutout = false,
		label = null,
		size = '100%',
		class: className = ''
	}: {
		plateStyle: string | null | undefined;
		/** Overrides the plate's own shape when it is a valid shape. */
		plateShape?: string | null;
		photoUrl?: string | null;
		/** The photo is transparent food, served over the plate rather than in the well. */
		isCutout?: boolean;
		/** Accessible name; omit for a decorative plate. */
		label?: string | null;
		size?: string;
		class?: string;
	} = $props();

	const uid = $props.id();

	const plate = $derived(getPlate(plateStyle));
	const shape = $derived<PlateShape>(isValidPlateShape(plateShape) ? plateShape : plate.shape);
	const well = $derived(wellGeometry(shape));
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
		<clipPath id="{uid}-well"><path d={well.path} /></clipPath>
		<filter id="{uid}-soft" x="-10%" y="-10%" width="120%" height="120%">
			<feGaussianBlur stdDeviation="1.4" />
		</filter>
		<filter id="{uid}-contact" x="-20%" y="-20%" width="140%" height="140%">
			<feDropShadow
				dx="0.5"
				dy="0.9"
				stdDeviation="0.9"
				flood-color="#1E1610"
				flood-opacity="0.42"
			/>
		</filter>
	</defs>

	<!-- Plain glaze underneath, in case the photograph can't load. -->
	<path d={plateBody(shape)} fill={plate.glaze} />
	<image
		href={plateImageUrl(plate.id, shape)}
		width="100"
		height="100"
		preserveAspectRatio="none"
	/>

	{#if photoUrl && isCutout}
		<image
			data-dish-photo
			data-cutout
			href={photoUrl}
			x="0"
			y="0"
			width="100"
			height="100"
			preserveAspectRatio="xMidYMid meet"
			filter="url(#{uid}-contact)"
		/>
	{:else if photoUrl}
		<g clip-path="url(#{uid}-well)">
			<g transform={well.transform || undefined}>
				<image
					data-dish-photo
					href={photoUrl}
					{...well.photo}
					preserveAspectRatio="xMidYMid slice"
					filter="url(#{uid}-contact)"
				/>
			</g>
			<!-- The rim's shadow falls into the well, away from the top-left key light. -->
			<path
				d="M-10 -10H110V110H-10Z{well.mouth}"
				fill-rule="evenodd"
				fill="#1E1610"
				opacity={well.angled ? 0.5 : 0.4}
				transform="translate(0.9 1.2)"
				filter="url(#{uid}-soft)"
			/>
			<!-- Ambient occlusion where the food meets the glaze. -->
			<path
				d={well.path}
				fill="none"
				stroke="#1E1610"
				stroke-width="2"
				opacity="0.22"
				filter="url(#{uid}-soft)"
			/>
		</g>
	{/if}
</svg>
