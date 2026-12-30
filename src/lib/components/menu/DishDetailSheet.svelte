<script lang="ts">
	// One dish, readable at arm's length: plate, history, tags, notes, steps,
	// links and step photos, with Share, Edit and a two-step Delete. Cook mode
	// keeps the screen on and turns ingredients and steps into a checklist.
	import { SLOT_LABELS, type MealSlot } from '$lib/calendar';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import ShareCardSheet from '$lib/components/ShareCardSheet.svelte';
	import {
		deleteDish,
		updateDish,
		type Dish,
		type DishDetail,
		type Photo
	} from '$lib/client/dishes';
	import { logDishNow } from '$lib/client/meals';
	import { keepScreenAwake } from '$lib/client/wakelock';
	import { cookStamp, linkText } from '$lib/menu';
	import DishPlate from './DishPlate.svelte';
	import Sheet from './Sheet.svelte';

	let {
		dish,
		open,
		onclose,
		onedit,
		ondeleted,
		onchanged,
		onlogged,
		ontag
	}: {
		/** The list entry while the full detail loads, then the detail. */
		dish: Dish | DishDetail | null;
		open: boolean;
		onclose: () => void;
		/** Omit to hide the Edit button. */
		onedit?: () => void;
		ondeleted: (id: string) => void;
		onchanged: (dish: DishDetail) => void;
		/** The dish was logged for today; refetch anything showing cook history. */
		onlogged: (dishId: string, slot: MealSlot) => void;
		ontag: (tag: string) => void;
	} = $props();

	let confirming = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let viewing = $state<Photo | null>(null);
	let sharing = $state(false);

	let cooking = $state(false);
	let awake = $state(false);
	/** Keys of ticked items; a step's key holds its text, so an edited step unticks. */
	let checked = $state<string[]>([]);
	const cookActive = $derived(open && dish !== null && cooking);

	let logBusy = $state(false);
	let logError = $state<string | null>(null);
	let loggedSlot = $state<MealSlot | null>(null);
	/** Bumps with each fresh sheet, so a late answer can't land on another dish. */
	let sheetSeq = 0;

	const photos = $derived(dish && 'photos' in dish ? dish.photos : []);
	const stepPhotos = $derived(photos.filter((p) => p.kind === 'dish_step'));
	const loaded = $derived(Boolean(dish && 'photos' in dish));

	// A fresh sheet for each dish.
	let shownId: string | null = null;
	$effect(() => {
		const id = open ? (dish?.id ?? null) : null;
		if (id !== shownId) {
			shownId = id;
			confirming = false;
			busy = false;
			error = null;
			viewing = null;
			sharing = false;
			cooking = false;
			checked = [];
			logBusy = false;
			logError = null;
			loggedSlot = null;
			sheetSeq++;
		}
	});

	$effect(() => {
		if (cookActive) return keepScreenAwake((held) => (awake = held));
	});

	function toggleCheck(key: string) {
		checked = checked.includes(key) ? checked.filter((k) => k !== key) : [...checked, key];
	}

	async function logMeal() {
		if (!dish || logBusy) return;
		const { id } = dish;
		const seq = sheetSeq;
		logBusy = true;
		logError = null;
		const result = await logDishNow(id);
		if (result.ok) onlogged(id, result.data.slot);
		if (seq !== sheetSeq) return;
		logBusy = false;
		if (result.ok) loggedSlot = result.data.slot;
		else logError = result.error;
	}

	async function remove() {
		if (!dish) return;
		busy = true;
		error = null;
		const result = await deleteDish(dish.id);
		busy = false;
		if (!result.ok) {
			error = result.error;
			return;
		}
		ondeleted(dish.id);
	}

	async function makeCover(photo: Photo) {
		if (!dish) return;
		busy = true;
		error = null;
		const result = await updateDish(dish.id, { coverPhotoId: photo.id });
		busy = false;
		if (!result.ok) {
			error = result.error;
			return;
		}
		viewing = null;
		onchanged(result.data);
	}
</script>

{#snippet checkItem(key: string, text: string, stepNumber?: number)}
	<label
		class="flex min-h-touch cursor-pointer items-start gap-3 rounded-xl px-2 py-2 transition-colors duration-150 hover:bg-bg"
	>
		<input
			type="checkbox"
			checked={checked.includes(key)}
			onchange={() => toggleCheck(key)}
			class="mt-1 size-6 shrink-0 accent-accent"
		/>
		{#if stepNumber}
			<span class="font-display text-xl leading-relaxed text-muted" aria-hidden="true">
				{stepNumber}.
			</span>
		{/if}
		<span
			class={[
				'max-w-[65ch] min-w-0 text-xl leading-relaxed break-words whitespace-pre-line transition-colors duration-150',
				checked.includes(key) ? 'text-muted line-through' : 'text-ink'
			]}
		>
			{#if stepNumber}<span class="sr-only">{`Step ${stepNumber}: `}</span>{/if}{text}
		</span>
	</label>
{/snippet}

<Sheet {open} {onclose} labelledby="dish-detail-title">
	{#if dish}
		<article class="px-4 pt-2 pb-6 sm:px-6">
			<div class="flex justify-end">
				<button
					type="button"
					onclick={onclose}
					class="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
					aria-label="Close"
				>
					<svg
						viewBox="0 0 24 24"
						class="size-5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
						aria-hidden="true"
					>
						<path d="M6 6l12 12M18 6 6 18" />
					</svg>
				</button>
			</div>

			<DishPlate
				name={dish.name}
				plateStyle={dish.plateStyle}
				plateShape={dish.plateShape}
				photoUrl={dish.coverUrl}
				isCutout={dish.coverIsCutout}
				label={dish.coverUrl ? `${dish.name} on its plate` : null}
				class="mx-auto max-w-64"
			/>

			<header class="mt-5 text-center">
				{#if dish.label}
					<p class="text-xs font-medium tracking-[0.14em] text-muted uppercase">{dish.label}</p>
				{/if}
				<h2 id="dish-detail-title" class="mt-1 font-display text-3xl leading-tight text-ink">
					{dish.name}
				</h2>
				<p class="mt-2 inline-flex items-center gap-2 text-sm text-muted">
					<span
						class={['size-2 rounded-full', dish.cookCount > 0 ? 'bg-sage' : 'border border-line']}
						aria-hidden="true"
					></span>
					{cookStamp(dish.cookCount, dish.lastCookedDate)}
				</p>
			</header>

			<div class="mt-5 grid gap-3">
				<div class="flex flex-wrap justify-center gap-2">
					<button
						type="button"
						aria-pressed={cooking}
						onclick={() => (cooking = !cooking)}
						class={[
							'inline-flex min-h-touch items-center rounded-full border px-5 text-sm text-ink transition-colors duration-150',
							cooking
								? 'border-accent bg-accent/10 font-semibold'
								: 'border-line font-medium hover:border-muted'
						]}
					>
						Cook mode
					</button>
					{#if !loggedSlot}
						<button
							type="button"
							onclick={logMeal}
							disabled={logBusy}
							class="inline-flex min-h-touch items-center rounded-full border border-line px-5 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted disabled:cursor-progress disabled:opacity-60"
						>
							{logBusy ? 'Logging…' : 'Log this meal'}
						</button>
					{/if}
				</div>
				<!-- Always mounted so screen readers announce the confirmation. -->
				<div role="status">
					{#if loggedSlot}
						<p
							class="rounded-xl border border-sage/60 bg-sage/10 px-3.5 py-3 text-center text-sm text-ink"
						>
							Logged for today’s {SLOT_LABELS[loggedSlot].toLowerCase()}
						</p>
					{/if}
				</div>
				<FormAlert message={logError} />
				{#if cooking}
					<div class="flex min-h-touch items-center justify-between gap-3">
						<p
							class="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-sm text-muted"
						>
							<span
								class={['size-2 rounded-full', awake ? 'bg-sage' : 'border border-muted']}
								aria-hidden="true"
							></span>
							{awake ? 'Screen awake' : 'Cooking mode'}
						</p>
						{#if checked.length > 0}
							<button
								type="button"
								onclick={() => (checked = [])}
								class="inline-flex min-h-touch items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
							>
								Reset checks
							</button>
						{/if}
					</div>
				{/if}
			</div>

			{#if dish.tags.length > 0}
				<section class="mt-6" aria-labelledby="dish-tags-heading">
					<h3
						id="dish-tags-heading"
						class="mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase"
					>
						Ingredients
					</h3>
					{#if cooking}
						<ul class="-mx-2 grid gap-1">
							{#each dish.tags as tag (tag)}
								<li>{@render checkItem(`tag:${tag}`, tag)}</li>
							{/each}
						</ul>
					{:else}
						<ul class="flex flex-wrap gap-2">
							{#each dish.tags as tag (tag)}
								<li>
									<button
										type="button"
										onclick={() => ontag(tag)}
										aria-label={`Show dishes with ${tag}`}
										class="inline-flex min-h-touch items-center rounded-full border border-transparent bg-sage/15 px-3.5 text-sm text-ink transition-colors duration-150 hover:border-sage/60"
									>
										{tag}
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			{/if}

			{#if dish.notes}
				<section class="mt-6" aria-labelledby="dish-notes-heading">
					<h3
						id="dish-notes-heading"
						class="mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase"
					>
						Notes
					</h3>
					<p class="max-w-[65ch] text-base leading-relaxed whitespace-pre-line text-ink">
						{dish.notes}
					</p>
				</section>
			{/if}

			{#if dish.steps.length > 0}
				<section class="mt-6" aria-labelledby="dish-steps-heading">
					<h3
						id="dish-steps-heading"
						class="mb-3 text-xs font-medium tracking-[0.14em] text-muted uppercase"
					>
						Steps
					</h3>
					{#if cooking}
						<ol class="-mx-2 grid gap-2">
							{#each dish.steps as step, i (i)}
								<li>{@render checkItem(`step:${i}:${step}`, step, i + 1)}</li>
							{/each}
						</ol>
					{:else}
						<ol class="grid gap-4">
							{#each dish.steps as step, i (i)}
								<li class="flex gap-3">
									<span
										class="w-7 shrink-0 pt-0.5 text-right font-display text-xl leading-snug text-muted"
										aria-hidden="true"
									>
										{i + 1}.
									</span>
									<p class="max-w-[65ch] text-lg leading-relaxed whitespace-pre-line text-ink">
										<span class="sr-only">{`Step ${i + 1}: `}</span>{step}
									</p>
								</li>
							{/each}
						</ol>
					{/if}
				</section>
			{/if}

			{#if dish.links.length > 0}
				<section class="mt-6" aria-labelledby="dish-links-heading">
					<h3
						id="dish-links-heading"
						class="mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase"
					>
						Links
					</h3>
					<ul class="grid gap-1">
						{#each dish.links as link, i (i)}
							<li>
								<!-- eslint-disable svelte/no-navigation-without-resolve -- external recipe sites -->
								<a
									href={link.url}
									target="_blank"
									rel="noopener noreferrer"
									class="inline-flex min-h-touch max-w-full items-center gap-2 text-base text-ink underline decoration-line decoration-2 underline-offset-4 hover:decoration-accent"
								>
									<svg
										viewBox="0 0 24 24"
										class="size-4 shrink-0 text-muted"
										fill="none"
										stroke="currentColor"
										stroke-width="1.8"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
										<path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
									</svg>
									<span class="truncate">{linkText(link)}</span>
									<span class="sr-only">(opens in a new tab)</span>
								</a>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if stepPhotos.length > 0}
				<section class="mt-6" aria-labelledby="dish-photos-heading">
					<h3
						id="dish-photos-heading"
						class="mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase"
					>
						Step photos
					</h3>
					{#if viewing}
						<figure class="grid gap-3">
							<img
								src={viewing.url}
								alt={`Step photo ${stepPhotos.indexOf(viewing) + 1} of ${dish.name}`}
								class="max-h-[60dvh] w-full rounded-card bg-bg object-contain"
							/>
							<figcaption class="flex flex-wrap justify-end gap-2">
								{#if dish.coverPhotoId !== viewing.id}
									<button
										type="button"
										disabled={busy}
										onclick={() => viewing && makeCover(viewing)}
										class="inline-flex min-h-touch items-center rounded-full border border-line px-4 text-sm font-medium text-ink hover:border-muted disabled:opacity-60"
									>
										Use as cover
									</button>
								{:else}
									<span class="inline-flex min-h-touch items-center px-2 text-sm text-muted">
										This is the cover
									</span>
								{/if}
								<button
									type="button"
									onclick={() => (viewing = null)}
									class="inline-flex min-h-touch items-center rounded-full px-4 text-sm font-medium text-muted hover:text-ink"
								>
									Back to photos
								</button>
							</figcaption>
						</figure>
					{:else}
						<ul class="grid grid-cols-3 gap-2">
							{#each stepPhotos as photo, i (photo.id)}
								<li>
									<button
										type="button"
										onclick={() => (viewing = photo)}
										class="block aspect-square w-full overflow-hidden rounded-xl bg-bg"
										aria-label={`View step photo ${i + 1}`}
									>
										<img src={photo.url} alt="" loading="lazy" class="size-full object-cover" />
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			{:else if !loaded && dish.stepPhotoCount > 0}
				<p class="mt-6 text-sm text-muted">Loading step photos…</p>
			{/if}

			<div class="mt-8 grid gap-3">
				<FormAlert message={error} />
				{#if confirming}
					<div
						class="grid gap-3 rounded-xl border border-dashed border-accent p-4"
						role="group"
						aria-label="Confirm delete"
					>
						<p class="text-sm leading-relaxed text-ink">
							Take <span class="font-semibold">{dish.name}</span> off the menu? Its photos go too. Meals
							already logged stay in the diary.
						</p>
						<div class="flex flex-wrap justify-end gap-2">
							<button
								type="button"
								onclick={() => (confirming = false)}
								class="inline-flex min-h-touch items-center rounded-full px-4 text-sm font-medium text-muted hover:text-ink"
							>
								Keep it
							</button>
							<button
								type="button"
								onclick={remove}
								disabled={busy}
								class="inline-flex min-h-touch items-center rounded-full border-2 border-accent px-5 text-sm font-semibold text-ink disabled:cursor-progress disabled:opacity-60"
							>
								{busy ? 'Deleting…' : 'Delete dish'}
							</button>
						</div>
					</div>
				{:else}
					<div class="flex items-center justify-between gap-3">
						<button
							type="button"
							onclick={() => (confirming = true)}
							class="inline-flex min-h-touch items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
						>
							Delete
						</button>
						<div class="flex items-center gap-2">
							<button
								type="button"
								onclick={() => (sharing = true)}
								class="inline-flex min-h-touch items-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold text-ink transition-colors duration-150 hover:border-muted"
							>
								<svg
									viewBox="0 0 24 24"
									class="size-4"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
								</svg>
								Share
							</button>
							{#if onedit}
								<button
									type="button"
									onclick={onedit}
									disabled={!loaded}
									class="inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
								>
									Edit dish
								</button>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		</article>
	{/if}
</Sheet>

<ShareCardSheet
	open={open && sharing && dish !== null}
	card={dish ? { kind: 'dish', dish } : null}
	onclose={() => (sharing = false)}
/>
