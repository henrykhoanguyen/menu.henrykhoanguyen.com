<script lang="ts">
	import type { Dish } from '$lib/client/dishes';
	import DishPlate from './DishPlate.svelte';

	let { dish, onopen }: { dish: Dish; onopen: (dish: Dish) => void } = $props();
</script>

<button
	type="button"
	onclick={() => onopen(dish)}
	class="group flex w-full flex-col items-center rounded-card px-1 pt-1 pb-2 text-center"
	data-dish-id={dish.id}
>
	<DishPlate
		name={dish.name}
		plateStyle={dish.plateStyle}
		plateShape={dish.plateShape}
		photoUrl={dish.coverUrl}
		isCutout={dish.coverIsCutout}
		class="transition-transform duration-200 ease-settle group-hover:-translate-y-0.5 group-active:scale-[0.97]"
	/>
	<span class="mt-2 line-clamp-2 font-display text-lg leading-snug text-ink">{dish.name}</span>
	{#if dish.label}
		<span class="mt-0.5 text-[0.6875rem] font-medium tracking-[0.14em] text-muted uppercase">
			{dish.label}
		</span>
	{/if}
	{#if dish.cookCount > 0}
		<span class="mt-1 inline-flex items-center gap-1.5 text-xs text-muted">
			<span class="size-1.5 rounded-full bg-sage" aria-hidden="true"></span>
			<span aria-hidden="true">Cooked {dish.cookCount}×</span>
			<span class="sr-only">
				Cooked {dish.cookCount === 1 ? 'once' : `${dish.cookCount} times`}
			</span>
		</span>
	{/if}
</button>
