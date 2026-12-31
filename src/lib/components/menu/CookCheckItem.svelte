<script lang="ts">
	// One ingredient or step to tick off while cooking, sized for arm's length.
	let {
		text,
		checked,
		ontoggle,
		stepNumber
	}: {
		text: string;
		checked: boolean;
		ontoggle: () => void;
		/** Set for a step; ingredients have no number. */
		stepNumber?: number;
	} = $props();
</script>

<label
	class="flex min-h-touch cursor-pointer items-start gap-3 rounded-xl px-2 py-2 transition-colors duration-150 hover:bg-bg"
>
	<input type="checkbox" {checked} onchange={ontoggle} class="mt-1 size-6 shrink-0 accent-accent" />
	{#if stepNumber}
		<span class="font-display text-xl leading-relaxed text-muted" aria-hidden="true">
			{stepNumber}.
		</span>
	{/if}
	<span
		class={[
			'max-w-[65ch] min-w-0 text-xl leading-relaxed break-words whitespace-pre-line transition-colors duration-150',
			checked ? 'text-muted line-through' : 'text-ink'
		]}
	>
		{#if stepNumber}<span class="sr-only">{`Step ${stepNumber}: `}</span>{/if}{text}
	</span>
</label>
