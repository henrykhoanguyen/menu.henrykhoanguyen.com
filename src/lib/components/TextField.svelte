<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	type Props = Omit<HTMLInputAttributes, 'value'> & {
		label: string;
		value?: string;
		hint?: string;
	};

	let { label, value = $bindable(''), hint, id, name, ...rest }: Props = $props();

	const fieldId = $derived(id ?? `field-${name}`);
</script>

<div class="grid gap-1.5">
	<label for={fieldId} class="text-sm font-medium text-ink">{label}</label>
	<input
		id={fieldId}
		{name}
		bind:value
		aria-describedby={hint ? `${fieldId}-hint` : undefined}
		class="min-h-touch w-full rounded-xl border border-line bg-bg px-3.5 text-base text-ink caret-accent transition-colors duration-150 ease-settle placeholder:text-muted hover:border-muted focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
		{...rest}
	/>
	{#if hint}
		<p id="{fieldId}-hint" class="text-xs leading-relaxed text-muted">{hint}</p>
	{/if}
</div>
