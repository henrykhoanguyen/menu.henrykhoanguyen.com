<script lang="ts">
	// Choose the plate a dish is served on, then optionally a different shape.
	// Both are radio groups: arrow keys move the choice, Tab leaves the group.
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
	import { gridKeyMove } from '$lib/menu';
	import { PLATES, PLATE_SHAPES, getPlate, type PlateShape } from '$lib/plates';
	import { tick } from 'svelte';

	let {
		plateStyle = $bindable(),
		plateShape = $bindable(),
		photoUrl = null,
		isCutout = false
	}: {
		plateStyle: string;
		plateShape: string;
		/** Shown in the shape previews so the household sees the real dish. */
		photoUrl?: string | null;
		/** `photoUrl` is a transparent food cutout that sits on top of the plate. */
		isCutout?: boolean;
	} = $props();

	const SHAPE_NAMES: Record<PlateShape, string> = {
		round: 'Round',
		coupe: 'Coupe',
		oval: 'Oval',
		scalloped: 'Scalloped',
		'soft-square': 'Soft square',
		bowl: 'Bowl',
		cup: 'Cup'
	};
	const COLS = 4;

	const plate = $derived(getPlate(plateStyle));
	const plateIndex = $derived(
		Math.max(
			0,
			PLATES.findIndex((p) => p.id === plate.id)
		)
	);
	const shapeIndex = $derived(
		Math.max(
			0,
			PLATE_SHAPES.findIndex((s) => s === plateShape)
		)
	);

	let plateGroup = $state<HTMLElement>();
	let shapeGroup = $state<HTMLElement>();

	function choosePlate(id: string) {
		plateStyle = id;
		// A new plate comes in its own shape; the shape row can override it.
		plateShape = getPlate(id).shape;
	}

	async function moveFocus(group: HTMLElement | undefined, index: number) {
		await tick();
		group?.querySelectorAll<HTMLElement>('[role="radio"]')[index]?.focus();
	}

	function onPlateKey(event: KeyboardEvent) {
		const next = gridKeyMove(event.key, plateIndex, PLATES.length, COLS);
		if (next === null) return;
		event.preventDefault();
		choosePlate(PLATES[next].id);
		void moveFocus(plateGroup, next);
	}

	/** How many options sit in the group's first row: the shape grid reflows. */
	function columnsOf(group: HTMLElement | undefined): number {
		const items = group ? [...group.querySelectorAll<HTMLElement>('[role="radio"]')] : [];
		const top = items[0]?.offsetTop;
		const row = items.findIndex((el) => el.offsetTop !== top);
		return Math.max(1, row === -1 ? items.length : row);
	}

	function onShapeKey(event: KeyboardEvent) {
		const next = gridKeyMove(event.key, shapeIndex, PLATE_SHAPES.length, columnsOf(shapeGroup));
		if (next === null) return;
		event.preventDefault();
		plateShape = PLATE_SHAPES[next];
		void moveFocus(shapeGroup, next);
	}
</script>

<div class="grid gap-5">
	<div class="grid gap-2">
		<p id="plate-picker-label" class="text-sm font-medium text-ink">
			Plate <span class="font-normal text-muted">· {plate.name}</span>
		</p>
		<div
			bind:this={plateGroup}
			role="radiogroup"
			aria-labelledby="plate-picker-label"
			tabindex="-1"
			onkeydown={onPlateKey}
			class="grid grid-cols-4 gap-x-1 gap-y-2"
		>
			{#each PLATES as option, i (option.id)}
				<button
					type="button"
					role="radio"
					aria-checked={option.id === plate.id}
					aria-label={option.name}
					tabindex={i === plateIndex ? 0 : -1}
					onclick={() => choosePlate(option.id)}
					class={[
						'flex min-h-touch flex-col items-center gap-1 rounded-xl border-2 px-1 pt-1.5 pb-1 transition-colors duration-150 ease-settle',
						option.id === plate.id ? 'border-accent bg-bg' : 'border-transparent hover:border-line'
					]}
				>
					<span class="block aspect-square w-full max-w-16">
						<CeramicPlate plateStyle={option.id} />
					</span>
					<span
						class={[
							'line-clamp-2 text-center text-[0.6875rem] leading-tight',
							option.id === plate.id ? 'font-semibold text-ink' : 'text-muted'
						]}
					>
						{option.name}
					</span>
				</button>
			{/each}
		</div>
	</div>

	<div class="grid gap-2">
		<p id="shape-picker-label" class="text-sm font-medium text-ink">
			Shape <span class="font-normal text-muted">· {SHAPE_NAMES[PLATE_SHAPES[shapeIndex]]}</span>
		</p>
		<div
			bind:this={shapeGroup}
			role="radiogroup"
			aria-labelledby="shape-picker-label"
			tabindex="-1"
			onkeydown={onShapeKey}
			class="grid grid-cols-4 gap-1.5 sm:grid-cols-7"
		>
			{#each PLATE_SHAPES as shape, i (shape)}
				<button
					type="button"
					role="radio"
					aria-checked={i === shapeIndex}
					tabindex={i === shapeIndex ? 0 : -1}
					onclick={() => (plateShape = shape)}
					class={[
						'flex min-h-touch min-w-0 flex-col items-center gap-0.5 rounded-xl border-2 px-1 pt-1 pb-1.5 text-center text-[0.6875rem] leading-tight transition-colors duration-150 ease-settle',
						i === shapeIndex
							? 'border-accent bg-bg font-semibold text-ink'
							: 'border-line text-muted hover:border-muted'
					]}
				>
					<span class="block size-9 shrink-0">
						<CeramicPlate plateStyle={plate.id} plateShape={shape} {photoUrl} {isCutout} />
					</span>
					<span>{SHAPE_NAMES[shape]}</span>
				</button>
			{/each}
		</div>
	</div>
</div>
