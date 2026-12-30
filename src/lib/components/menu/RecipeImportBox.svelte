<script lang="ts">
	// Imports a recipe from a link: a recipe page, a TikTok or an Instagram Reel.
	// Nothing is fetched until Import is pressed. When a site won't share its
	// recipe, or on request, a text box opens to paste the caption instead.
	import { onDestroy, tick } from 'svelte';
	import { importRecipe, type ImportedRecipe } from '$lib/client/assist';
	import { checkLinkUrl } from '$lib/menu';

	let {
		onimport,
		disabled = false
	}: {
		onimport: (recipe: ImportedRecipe) => void;
		disabled?: boolean;
	} = $props();

	let captionInput = $state<HTMLTextAreaElement>();
	let url = $state('');
	let caption = $state('');
	let pasting = $state(false);
	let busy = $state<'url' | 'text' | null>(null);
	// Why the caption is needed; a hint, not an error.
	let reason = $state<string | null>(null);
	let error = $state<string | null>(null);
	let job: AbortController | null = null;
	onDestroy(() => job?.abort());

	async function openCaption() {
		pasting = true;
		await tick();
		captionInput?.focus();
	}

	async function run(kind: 'url' | 'text') {
		if (busy || disabled) return;
		const checked = checkLinkUrl(url);
		error = null;
		if (kind === 'url') {
			reason = null;
			if (!checked.ok) {
				error = checked.error;
				return;
			}
		} else if (!caption.trim()) return;

		const current = new AbortController();
		job = current;
		busy = kind;
		const result = await importRecipe(
			kind === 'url' && checked.ok
				? { url: checked.url }
				: { text: caption.trim(), ...(checked.ok && { sourceUrl: checked.url }) },
			current.signal
		);
		if (current.signal.aborted) return;
		busy = null;
		if (!result.ok) {
			error = result.error;
		} else if (result.data.ok) {
			url = caption = '';
			reason = null;
			pasting = false;
			onimport(result.data.recipe);
		} else {
			reason = result.data.reason;
			await openCaption();
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		// Never submit the dish form from the import box.
		event.preventDefault();
		run('url');
	}

	const field =
		'w-full min-w-0 rounded-xl border border-line bg-bg px-3.5 text-base text-ink caret-accent transition-colors duration-150 ease-settle placeholder:text-muted hover:border-muted focus:border-accent disabled:opacity-60';
	const quietButton =
		'inline-flex min-h-touch shrink-0 items-center rounded-full border border-line px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted disabled:opacity-50';
</script>

<div class="grid gap-2">
	<label for="import-url" class="text-sm font-medium text-ink">Import from URL</label>
	<div class="flex gap-2">
		<input
			bind:value={url}
			id="import-url"
			type="url"
			inputmode="url"
			autocomplete="off"
			enterkeyhint="go"
			maxlength={2048}
			placeholder="https://"
			aria-describedby="import-url-hint"
			disabled={disabled || busy !== null}
			{onkeydown}
			class={[field, 'min-h-touch flex-1']}
		/>
		<button
			type="button"
			onclick={() => run('url')}
			disabled={disabled || busy !== null || !url.trim()}
			class={quietButton}
		>
			{busy === 'url' ? 'Importing…' : 'Import'}
		</button>
	</div>
	<p id="import-url-hint" class="text-xs leading-relaxed text-muted">
		A recipe page, TikTok or Instagram Reel.
	</p>
	<p class="text-sm text-ink empty:hidden" aria-live="polite">{reason}</p>

	{#if pasting}
		<label for="import-caption" class="text-sm font-medium text-ink">Caption or recipe text</label>
		<textarea
			bind:this={captionInput}
			bind:value={caption}
			id="import-caption"
			rows="4"
			maxlength={8000}
			placeholder="Paste the caption, ingredients and steps."
			disabled={disabled || busy !== null}
			class={[field, 'min-h-24 py-2.5 leading-relaxed']}></textarea>
		<button
			type="button"
			onclick={() => run('text')}
			disabled={disabled || busy !== null || !caption.trim()}
			class={[quietButton, 'justify-self-start']}
		>
			{busy === 'text' ? 'Reading…' : 'Parse recipe'}
		</button>
	{:else}
		<button
			type="button"
			onclick={openCaption}
			disabled={disabled || busy !== null}
			class={[quietButton, 'justify-self-start']}
		>
			Paste caption / text
		</button>
	{/if}

	{#if error}
		<p class="text-sm font-medium text-ink" role="alert">
			<span class="text-accent" aria-hidden="true">●</span>
			{error}
		</p>
	{/if}
</div>
