<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';

	const slots = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
</script>

<PageHeader title="Calendar" eyebrow="Meal log" />

<ul class="grid gap-3">
	{#each slots as slot (slot)}
		<li
			class="flex min-h-touch items-center justify-between rounded-card border border-dashed border-line px-4 py-3"
		>
			<span class="font-medium text-ink">{slot}</span>
			<span class="text-sm text-muted">Nothing logged</span>
		</li>
	{/each}
</ul>
