<script lang="ts">
	let { message }: { message: string | null } = $props();
</script>

<!-- Always mounted so screen readers announce the message when it appears. -->
<div role="alert" aria-live="assertive">
	{#if message}
		<p
			class="flex items-start gap-2.5 rounded-xl border border-accent bg-bg px-3.5 py-3 text-sm leading-relaxed font-medium text-ink"
		>
			<svg
				viewBox="0 0 24 24"
				class="mt-0.5 size-4 shrink-0 text-accent"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="9" />
				<path d="M12 7.5v5.5M12 16.5h.01" />
			</svg>
			<span>{message}</span>
		</p>
	{/if}
</div>
