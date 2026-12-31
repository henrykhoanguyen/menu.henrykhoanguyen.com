<script lang="ts" module>
	/** Sheets can stack; the page scrolls again once the last one closes. */
	let openSheets = 0;
</script>

<script lang="ts">
	// A bottom sheet on phones and a centred dialog on wider screens, built on
	// the native modal <dialog>: it traps focus, closes on Escape, sits in the
	// top layer and hands focus back to the opener when it closes.
	import type { Snippet } from 'svelte';

	let {
		open,
		onclose,
		labelledby,
		children,
		footer
	}: {
		open: boolean;
		onclose: () => void;
		/** Id of the heading that names the sheet. */
		labelledby: string;
		children: Snippet;
		/** Sticky action bar along the bottom edge. */
		footer?: Snippet;
	} = $props();

	let dialog = $state<HTMLDialogElement>();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});

	// Keep the page behind still while the sheet is up.
	$effect(() => {
		if (!open) return;
		const root = document.documentElement;
		openSheets++;
		root.style.overflow = 'hidden';
		return () => {
			if (--openSheets === 0) root.style.overflow = '';
		};
	});

	function onclick(event: MouseEvent) {
		// Clicks on the ::backdrop land on the dialog element itself.
		if (event.target === dialog) onclose();
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby={labelledby}
	{onclick}
	onclose={() => {
		if (open) onclose();
	}}
	class="sheet fixed inset-x-0 top-auto bottom-0 m-0 mx-auto flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-card bg-surface p-0 text-ink shadow-plate sm:top-0 sm:my-auto sm:max-h-[88dvh] sm:w-[calc(100%-2rem)] sm:rounded-card"
>
	{#if open}
		<div class="flex min-h-0 flex-1 flex-col">
			<!-- Grab handle: a visual cue that this is a sheet; Escape or Close dismiss it. -->
			<div class="flex justify-center pt-2 sm:hidden" aria-hidden="true">
				<span class="h-1 w-10 rounded-full bg-line"></span>
			</div>
			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
				{@render children()}
			</div>
			{#if footer}
				<div
					class="border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
				>
					{@render footer()}
				</div>
			{/if}
		</div>
	{/if}
</dialog>

<style>
	.sheet:not([open]) {
		display: none;
	}

	.sheet::backdrop {
		/* A warm clay scrim; the same in every theme because it only darkens. */
		background: rgb(27 24 21 / 0.45);
	}

	.sheet[open] {
		animation: sheet-rise 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	.sheet[open]::backdrop {
		animation: sheet-fade 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	@media (min-width: 40rem) {
		.sheet[open] {
			animation-name: sheet-settle;
		}
	}

	@keyframes sheet-rise {
		from {
			transform: translateY(24px);
			opacity: 0;
		}
	}

	@keyframes sheet-settle {
		from {
			transform: scale(0.97);
			opacity: 0;
		}
	}

	@keyframes sheet-fade {
		from {
			opacity: 0;
		}
	}
</style>
