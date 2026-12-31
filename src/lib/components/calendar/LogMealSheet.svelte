<script lang="ts">
	// Log or edit a meal: a bottom sheet on phones, a centred dialog on wider
	// screens. Photos are compressed on the device as they are picked and
	// uploaded after the meal is saved (a photo needs the meal's id).
	import { onDestroy, onMount, untrack } from 'svelte';
	import { api } from '$lib/api';
	import {
		MAX_MEAL_PHOTOS,
		MEAL_SLOTS,
		SLOT_LABELS,
		formatShortDate,
		isValidMealDate,
		type MealSlot
	} from '$lib/calendar';
	import { compressImage } from '$lib/client/image';
	import CeramicPlate from '$lib/components/CeramicPlate.svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import { cookStamp } from '$lib/menu';
	import type { Photo } from '$lib/server/dishes';
	import type { DishOption, MealLog } from '$lib/server/meals';

	let {
		meal = null,
		initialDate,
		initialSlot,
		initialDishId = null,
		dishes,
		today,
		maxDate,
		onclose,
		onsaved
	}: {
		/** The meal being edited; null to log a new one. */
		meal?: MealLog | null;
		initialDate: string;
		initialSlot: MealSlot;
		/** The dish a new meal starts with. */
		initialDishId?: string | null;
		dishes: DishOption[];
		today: string;
		maxDate: string;
		onclose: (changed: boolean) => void;
		onsaved: () => void | Promise<void>;
	} = $props();

	type Pending = { key: string; blob: Blob; url: string; width: number; height: number };

	const uid = $props.id();
	let dialog: HTMLDialogElement;
	let fileInput: HTMLInputElement;

	// The sheet is mounted fresh for each meal, so it seeds its fields once.
	const seed = untrack(() => ({
		meal,
		date: meal?.mealDate ?? initialDate,
		slot: meal?.slot ?? initialSlot,
		dishId: meal ? (meal.dish?.id ?? null) : initialDishId
	}));
	let savedMeal = $state<MealLog | null>(seed.meal);
	let date = $state(seed.date);
	let slot = $state<MealSlot>(seed.slot);
	let dishId = $state<string | null>(seed.dishId);
	let note = $state(seed.meal?.note ?? '');
	let photos = $state<Photo[]>(seed.meal?.photos ?? []);
	let pending = $state<Pending[]>([]);
	let query = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);
	let preparing = $state(0);
	let confirmingDelete = $state(false);
	let changed = false;

	const editing = $derived(savedMeal !== null);
	const photoCount = $derived(photos.length + pending.length);
	const remaining = $derived(MAX_MEAL_PHOTOS - photoCount);
	const selectedDish = $derived(dishes.find((d) => d.id === dishId) ?? null);
	const filtered = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const list = q
			? dishes.filter(
					(d) => d.name.toLowerCase().includes(q) || (d.label ?? '').toLowerCase().includes(q)
				)
			: dishes;
		// Keep the chosen dish visible even when the search hides it.
		return selectedDish && !list.includes(selectedDish) ? [selectedDish, ...list] : list;
	});

	onMount(() => {
		dialog.showModal();
	});

	onDestroy(() => {
		for (const item of pending) URL.revokeObjectURL(item.url);
	});

	function close() {
		dialog.close();
	}

	async function pickPhotos(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = '';
		error = null;
		if (files.length > remaining) {
			error = `A meal can have up to ${MAX_MEAL_PHOTOS} photos. Added the first ${Math.max(remaining, 0)}.`;
		}
		for (const file of files.slice(0, Math.max(remaining, 0))) {
			preparing++;
			try {
				const image = await compressImage(file);
				pending.push({
					key: crypto.randomUUID(),
					blob: image.blob,
					url: URL.createObjectURL(image.blob),
					width: image.width,
					height: image.height
				});
			} catch (err) {
				error = err instanceof Error ? err.message : 'That photo could not be read.';
			} finally {
				preparing--;
			}
		}
	}

	function dropPending(key: string) {
		const item = pending.find((p) => p.key === key);
		if (item) URL.revokeObjectURL(item.url);
		pending = pending.filter((p) => p.key !== key);
	}

	async function deletePhoto(photo: Photo) {
		error = null;
		const result = await api(`/api/photos/${photo.id}`, { method: 'DELETE' });
		if (!result.ok && result.status !== 404) {
			error = result.error;
			return;
		}
		changed = true;
		photos = photos.filter((p) => p.id !== photo.id);
	}

	async function upload(mealId: string, item: Pending, sortOrder: number): Promise<string | null> {
		const form = new FormData();
		form.set('kind', 'meal');
		form.set('mealLogId', mealId);
		form.set('sortOrder', String(sortOrder));
		form.set('width', String(item.width));
		form.set('height', String(item.height));
		form.set('file', item.blob, item.blob.type === 'image/webp' ? 'meal.webp' : 'meal.jpg');
		try {
			const response = await fetch('/api/photos', {
				method: 'POST',
				body: form,
				credentials: 'same-origin'
			});
			if (response.ok) {
				photos.push((await response.json()) as Photo);
				return null;
			}
			const body = (await response.json().catch(() => null)) as { error?: string } | null;
			return body?.error ?? 'A photo did not upload.';
		} catch {
			return "You're offline, so a photo did not upload.";
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		if (!isValidMealDate(date)) return (error = 'Pick a date for the meal.');
		if (date > maxDate) {
			return (error = `Meals can be planned up to 6 months ahead (${formatShortDate(maxDate, today)}).`);
		}
		if (!dishId && !note.trim()) return (error = 'Pick a dish or write what you ate.');

		busy = true;
		const body = { mealDate: date, slot, dishId, note: note.trim() || null };
		const result = savedMeal
			? await api<MealLog>(`/api/meals/${savedMeal.id}`, { method: 'PATCH', body })
			: await api<MealLog>('/api/meals', { method: 'POST', body });
		if (!result.ok) {
			busy = false;
			error = result.error;
			return;
		}
		savedMeal = result.data;
		changed = true;

		// Upload one at a time so a slow connection doesn't stall them all.
		while (pending.length) {
			const item = pending[0];
			const failure = await upload(result.data.id, item, photos.length);
			if (failure) {
				busy = false;
				error = `The meal is saved, but: ${failure} Try saving again.`;
				return;
			}
			dropPending(item.key);
		}
		await onsaved();
		changed = false;
		busy = false;
		close();
	}

	async function deleteMeal() {
		if (!savedMeal) return;
		busy = true;
		const result = await api(`/api/meals/${savedMeal.id}`, { method: 'DELETE' });
		if (!result.ok) {
			busy = false;
			error = result.error;
			confirmingDelete = false;
			return;
		}
		await onsaved();
		changed = false;
		busy = false;
		close();
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="{uid}-title"
	onclose={() => onclose(changed)}
	onclick={(e) => {
		if (e.target === dialog && !busy) close();
	}}
	class="m-0 mt-auto flex max-h-[92dvh] w-full max-w-none flex-col overflow-hidden rounded-t-card bg-surface text-ink shadow-plate backdrop:bg-ink/40 sm:m-auto sm:max-h-[88dvh] sm:max-w-lg sm:rounded-card"
>
	<form onsubmit={save} class="flex min-h-0 flex-1 flex-col">
		<span class="mx-auto mt-2 block h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden="true"
		></span>
		<div
			class="flex items-center justify-between gap-2 border-b border-line px-4 pt-2 pb-2 sm:pt-4"
		>
			<h2 id="{uid}-title" class="font-display text-2xl text-ink">
				{editing ? 'Edit meal' : 'Log a meal'}
			</h2>
			<button
				type="button"
				onclick={close}
				aria-label="Close"
				class="-mr-2 grid size-touch place-items-center rounded-xl text-muted hover:text-ink"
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

		<div class="grid min-h-0 flex-1 gap-5 overflow-y-auto px-4 pt-3 pb-4">
			<div class="grid gap-1.5">
				<label for="{uid}-date" class="text-sm font-medium text-ink">Date</label>
				<input
					id="{uid}-date"
					type="date"
					bind:value={date}
					max={maxDate}
					required
					aria-describedby="{uid}-date-hint"
					class="min-h-touch w-full rounded-xl border border-line bg-bg px-3.5 text-base text-ink focus:border-accent"
				/>
				<p id="{uid}-date-hint" class="text-xs text-muted">
					Plan up to {formatShortDate(maxDate, today)}, or log any day before.
				</p>
			</div>

			<fieldset class="grid gap-1.5">
				<legend class="mb-1.5 text-sm font-medium text-ink">Meal</legend>
				<div class="grid grid-cols-4 gap-1 rounded-xl border border-line bg-bg p-1">
					{#each MEAL_SLOTS as option (option)}
						<label
							class={[
								'flex min-h-touch cursor-pointer items-center justify-center rounded-lg text-sm transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
								slot === option
									? 'bg-surface font-semibold text-ink shadow-plate ring-1 ring-accent'
									: 'text-muted hover:text-ink'
							]}
						>
							<input type="radio" name="slot" value={option} bind:group={slot} class="sr-only" />
							{SLOT_LABELS[option]}
						</label>
					{/each}
				</div>
			</fieldset>

			<fieldset class="grid gap-2">
				<legend class="mb-1.5 text-sm font-medium text-ink">Dish</legend>
				{#if dishes.length}
					<input
						type="search"
						bind:value={query}
						placeholder="Search your menu"
						aria-label="Search dishes"
						class="min-h-touch w-full rounded-xl border border-line bg-bg px-3.5 text-base text-ink placeholder:text-muted focus:border-accent"
					/>
				{/if}
				<div
					class="grid max-h-60 gap-1 overflow-y-auto rounded-xl"
					role="radiogroup"
					aria-label="Dish"
				>
					<label
						class={[
							'flex min-h-touch cursor-pointer items-center gap-3 rounded-xl border px-3 py-1.5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
							dishId === null ? 'border-accent' : 'border-transparent hover:border-line'
						]}
					>
						<input type="radio" name="dish" value={null} bind:group={dishId} class="sr-only" />
						<span
							class="grid size-9 place-items-center rounded-full border border-dashed border-line text-muted"
							aria-hidden="true"
						>
							<svg
								viewBox="0 0 24 24"
								class="size-4"
								fill="none"
								stroke="currentColor"
								stroke-width="1.8"
								stroke-linecap="round"
							>
								<path d="M5 19h14M7 15l9-9 2 2-9 9H7v-2Z" />
							</svg>
						</span>
						<span class="text-sm text-ink">No dish, just a note</span>
					</label>
					{#each filtered as dish (dish.id)}
						<label
							class={[
								'flex min-h-touch cursor-pointer items-center gap-3 rounded-xl border px-3 py-1.5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
								dishId === dish.id ? 'border-accent' : 'border-transparent hover:border-line'
							]}
						>
							<input type="radio" name="dish" value={dish.id} bind:group={dishId} class="sr-only" />
							<CeramicPlate
								plateStyle={dish.plateStyle}
								plateShape={dish.plateShape}
								photoUrl={dish.coverUrl}
								isCutout={dish.coverIsCutout}
								size="2.25rem"
								class="shrink-0"
							/>
							<span class="min-w-0 flex-1">
								<span class="block truncate font-display text-base text-ink">{dish.name}</span>
								<span class="block text-xs text-muted">
									{dish.label ? `${dish.label} · ` : ''}{cookStamp(dish.cookCount, null)}
								</span>
							</span>
						</label>
					{:else}
						{#if dishes.length}
							<p class="px-3 py-2 text-sm text-muted">No dish matches “{query}”.</p>
						{/if}
					{/each}
				</div>
				{#if !dishes.length}
					<p class="text-xs text-muted">Add dishes on the Menu tab to pick them here.</p>
				{/if}
			</fieldset>

			<div class="grid gap-1.5">
				<label for="{uid}-note" class="text-sm font-medium text-ink">
					Note <span class="font-normal text-muted">{dishId ? '(optional)' : ''}</span>
				</label>
				<textarea
					id="{uid}-note"
					bind:value={note}
					maxlength={1000}
					rows="2"
					placeholder={dishId ? 'Extra chilli, made by Sam…' : 'What did you eat?'}
					class="min-h-touch w-full resize-y rounded-xl border border-line bg-bg px-3.5 py-2.5 text-base leading-relaxed text-ink placeholder:text-muted focus:border-accent"
				></textarea>
			</div>

			<div class="grid gap-2">
				<div class="flex items-baseline justify-between">
					<p class="text-sm font-medium text-ink" id="{uid}-photos">Photos</p>
					<p class="text-xs text-muted tabular-nums" aria-live="polite">
						{photoCount} / {MAX_MEAL_PHOTOS} photos
					</p>
				</div>
				<ul class="flex flex-wrap gap-2" aria-labelledby="{uid}-photos">
					{#each photos as photo, i (photo.id)}
						<li class="relative">
							<img
								src={photo.url}
								alt="Meal photo {i + 1}"
								class="size-18 rounded-xl border border-line object-cover"
							/>
							<button
								type="button"
								onclick={() => deletePhoto(photo)}
								aria-label="Delete photo {i + 1}"
								class="absolute -top-2 -right-2 grid size-touch place-items-center"
							>
								<span
									class="grid size-6 place-items-center rounded-full border border-line bg-surface text-ink shadow-plate"
								>
									<svg
										viewBox="0 0 24 24"
										class="size-3.5"
										fill="none"
										stroke="currentColor"
										stroke-width="2.2"
										stroke-linecap="round"
										aria-hidden="true"
									>
										<path d="M7 7l10 10M17 7 7 17" />
									</svg>
								</span>
							</button>
						</li>
					{/each}
					{#each pending as item, i (item.key)}
						<li class="relative">
							<img
								src={item.url}
								alt="New photo {i + 1}, uploads when you save"
								class="size-18 rounded-xl border border-dashed border-accent object-cover"
							/>
							<button
								type="button"
								onclick={() => dropPending(item.key)}
								aria-label="Remove new photo {i + 1}"
								class="absolute -top-2 -right-2 grid size-touch place-items-center"
							>
								<span
									class="grid size-6 place-items-center rounded-full border border-line bg-surface text-ink shadow-plate"
								>
									<svg
										viewBox="0 0 24 24"
										class="size-3.5"
										fill="none"
										stroke="currentColor"
										stroke-width="2.2"
										stroke-linecap="round"
										aria-hidden="true"
									>
										<path d="M7 7l10 10M17 7 7 17" />
									</svg>
								</span>
							</button>
						</li>
					{/each}
					{#if remaining > 0}
						<li>
							<button
								type="button"
								onclick={() => fileInput.click()}
								disabled={preparing > 0}
								class="grid size-18 place-items-center rounded-xl border border-dashed border-line text-muted transition-colors duration-150 hover:border-muted hover:text-ink disabled:cursor-progress"
							>
								<span class="grid justify-items-center gap-0.5 text-xs">
									<svg
										viewBox="0 0 24 24"
										class="size-5"
										fill="none"
										stroke="currentColor"
										stroke-width="1.6"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" /><circle cx="12" cy="13" r="3.5" />
									</svg>
									{preparing > 0 ? 'Shrinking…' : 'Add'}
								</span>
							</button>
						</li>
					{/if}
				</ul>
				<input
					bind:this={fileInput}
					type="file"
					accept="image/*"
					multiple
					onchange={pickPhotos}
					class="sr-only"
					tabindex="-1"
					aria-hidden="true"
				/>
			</div>

			<FormAlert message={error} />

			{#if editing}
				<div class="border-t border-line pt-3">
					{#if confirmingDelete}
						<div class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm delete">
							<p class="flex-1 text-sm text-ink">
								Remove this meal{photos.length ? ' and its photos' : ''}?
							</p>
							<button
								type="button"
								onclick={() => (confirmingDelete = false)}
								class="min-h-touch rounded-xl px-3 text-sm font-medium text-muted hover:text-ink"
							>
								Keep
							</button>
							<button
								type="button"
								onclick={deleteMeal}
								disabled={busy}
								class="min-h-touch rounded-xl px-3 text-sm font-semibold text-accent underline-offset-4 hover:underline"
							>
								Remove meal
							</button>
						</div>
					{:else}
						<button
							type="button"
							onclick={() => (confirmingDelete = true)}
							class="min-h-touch rounded-xl text-sm font-medium text-muted hover:text-ink"
						>
							Delete this meal
						</button>
					{/if}
				</div>
			{/if}
		</div>

		<footer
			class="border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
		>
			<button
				type="submit"
				disabled={busy || preparing > 0}
				class="inline-flex min-h-touch w-full items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
			>
				{#if busy}
					Saving…
				{:else if editing}
					Save changes
				{:else}
					Log {SLOT_LABELS[slot].toLowerCase()}
				{/if}
			</button>
		</footer>
	</form>
</dialog>
