<script lang="ts">
	// Add a dish or edit one. Photos are compressed as soon as they're picked
	// (so the plate previews them), then uploaded after the dish itself saves.
	// A cover photo is framed on its plate first; the original file is kept so
	// re-framing always crops from the full photo, never from an earlier crop.
	// A food cutout made while framing is kept too, and uploads with its alpha.
	// A recipe lookup or import, or an opt-in read of the photos, can fill the fields in;
	// the values they replace are kept so one tap undoes it.
	// Mount it fresh for each use: the form reads `dish` once.
	import { onDestroy, untrack } from 'svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import TextField from '$lib/components/TextField.svelte';
	import {
		importToDraft,
		importedPhoto,
		inferDishFromPhotos,
		mergeDraftIntoForm,
		photoSetFingerprint,
		preparePhotoForInfer,
		type AssistDraft,
		type FormFields,
		type ImportedRecipe,
		type RecipeDetail
	} from '$lib/client/assist';
	import {
		createDish,
		deletePhoto,
		fetchPhoto,
		getDish,
		prepareCroppedPhoto,
		preparePhoto,
		updateDish,
		uploadPhoto,
		type DishDetail,
		type DishInput,
		type DishLink,
		type LabelCount,
		type Photo,
		type PreparedPhoto
	} from '$lib/client/dishes';
	import type { PhotoCrop } from '$lib/client/image';
	import { MENU_LIMITS, addTags, checkLinkUrl, moveItem } from '$lib/menu';
	import { DEFAULT_PLATE_ID, getPlate } from '$lib/plates';
	import DishPlate from './DishPlate.svelte';
	import DishSearchBox from './DishSearchBox.svelte';
	import PhotoCropSheet from './PhotoCropSheet.svelte';
	import PlatePicker from './PlatePicker.svelte';
	import RecipeImportBox from './RecipeImportBox.svelte';
	import Sheet from './Sheet.svelte';

	let {
		dish = null,
		labels = [],
		onclose,
		onsaved
	}: {
		dish?: DishDetail | null;
		labels?: LabelCount[];
		onclose: () => void;
		onsaved: (dish: DishDetail) => void;
	} = $props();

	type StepItem = { id: number; text: string };
	type LinkItem = { id: number; label: string; url: string; error: string | null };
	type Pending = { id: number; photo: PreparedPhoto; previewUrl: string };
	// isCutout: the cover is transparent food, served on top of the plate.
	type Cover =
		| { kind: 'saved'; id: string; url: string; isCutout: boolean }
		| { kind: 'pending'; item: Pending; isCutout: boolean };

	const initial = untrack(() => dish);
	let nextId = 0;
	const uid = () => ++nextId;

	// After the first successful save this holds the dish id, so a retry after a
	// failed photo upload edits that dish instead of adding a second one.
	let dishId = $state<string | null>(initial?.id ?? null);
	let name = $state(initial?.name ?? '');
	let label = $state(initial?.label ?? '');
	let plateStyle = $state(initial?.plateStyle ?? DEFAULT_PLATE_ID);
	let plateShape = $state(initial?.plateShape ?? getPlate(DEFAULT_PLATE_ID).shape);
	let notes = $state(initial?.notes ?? '');
	let tags = $state<string[]>([...(initial?.tags ?? [])]);
	let tagDraft = $state('');
	let tagError = $state<string | null>(null);
	let steps = $state<StepItem[]>(
		initial?.steps.length
			? initial.steps.map((text) => ({ id: uid(), text }))
			: [{ id: uid(), text: '' }]
	);
	let links = $state<LinkItem[]>(
		(initial?.links ?? []).map((link) => ({
			id: uid(),
			label: link.label ?? '',
			url: link.url,
			error: null
		}))
	);

	let savedCoverId = $state<string | null>(initial?.coverPhotoId ?? null);
	let cover = $state<Cover | null>(
		initial?.coverPhotoId && initial.coverUrl
			? {
					kind: 'saved',
					id: initial.coverPhotoId,
					url: initial.coverUrl,
					isCutout: initial.coverIsCutout ?? false
				}
			: null
	);
	let savedSteps = $state<Photo[]>(initial?.photos.filter((p) => p.kind === 'dish_step') ?? []);
	let removedIds = $state<string[]>([]);
	let pendingSteps = $state<Pending[]>([]);
	type CoverSource = { file: Blob; crop?: PhotoCrop; cutout?: Blob | null };
	// The full photo behind the cover, its food cutout if one was used, and how
	// it was last framed.
	let coverSource = $state<CoverSource | null>(null);
	// The photo being framed right now; `cover` changes only when it's applied.
	let cropping = $state<CoverSource | null>(null);
	let fetchingCover = $state(false);

	let preparing = $state(0);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let nameError = $state<string | null>(null);
	let photoError = $state<string | null>(null);

	// The recipe lookup is up front for a new dish and one tap away when editing.
	let lookingUp = $state(initial === null);
	// The last fill, with the form as it was before it, for Undo.
	type Snapshot = { fields: FormFields; cover: Cover | null; coverSource: CoverSource | null };
	let filled = $state.raw<{ from: string; before: Snapshot } | null>(null);
	let assistNote = $state<string | null>(null);
	let inferring = $state(false);
	let inferError = $state<string | null>(null);
	// The photo set last read, so the same photos are never sent twice.
	let inferredFor = $state<string | null>(null);
	let inferJob: AbortController | null = null;
	onDestroy(() => inferJob?.abort());

	const editing = $derived(dishId !== null);
	const coverUrl = $derived(
		cover?.kind === 'saved' ? cover.url : cover?.kind === 'pending' ? cover.item.previewUrl : null
	);
	const coverIsCutout = $derived(cover?.isCutout ?? false);
	const keptSteps = $derived(savedSteps.filter((p) => !removedIds.includes(p.id)));
	const stepPhotoCount = $derived(keptSteps.length + pendingSteps.length);
	const quickLabels = $derived(labels.slice(0, 8).map((l) => l.label));

	type InferPart = { id: string; size?: number; load: () => Promise<Blob> };
	// The confirmed photos to read: the cover (from its full original) first,
	// then step photos, four at most.
	const inferParts = $derived.by(() => {
		const parts: InferPart[] = [];
		const source = coverSource?.file;
		if (cover?.kind === 'pending') {
			const blob = cover.item.photo.blob;
			parts.push({
				id: `cover-${cover.item.id}`,
				size: blob.size,
				load: async () => source ?? blob
			});
		} else if (cover?.kind === 'saved') {
			const url = cover.url;
			parts.push({ id: cover.id, load: () => fetchPhoto(url) });
		}
		for (const photo of keptSteps) {
			parts.push({ id: photo.id, load: () => fetchPhoto(photo.url) });
		}
		for (const item of pendingSteps) {
			const blob = item.photo.blob;
			parts.push({ id: `step-${item.id}`, size: blob.size, load: async () => blob });
		}
		return parts.slice(0, 4);
	});
	const inferPrint = $derived(photoSetFingerprint(inferParts));
	const inferDone = $derived(inferredFor === inferPrint);
	const canInfer = $derived(
		inferParts.length > 0 && cropping === null && preparing === 0 && !saving && !inferring
	);

	// Object URLs to revoke; bookkeeping only, never rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const previews = new Set<string>();
	function preview(blob: Blob) {
		const url = URL.createObjectURL(blob);
		previews.add(url);
		return url;
	}
	function release(url: string) {
		URL.revokeObjectURL(url);
		previews.delete(url);
	}
	onDestroy(() => previews.forEach((url) => URL.revokeObjectURL(url)));

	// --- Tags -----------------------------------------------------------------

	function commitTags() {
		if (!tagDraft.trim()) return;
		const result = addTags(tags, tagDraft);
		tags = result.tags;
		tagError = result.error;
		tagDraft = '';
	}

	function onTagKey(event: KeyboardEvent) {
		if (event.key === 'Enter' || event.key === ',') {
			event.preventDefault();
			commitTags();
		} else if (event.key === 'Backspace' && !tagDraft && tags.length) {
			tags = tags.slice(0, -1);
		}
	}

	function removeTag(tag: string) {
		tags = tags.filter((t) => t !== tag);
		tagError = null;
	}

	// --- Steps and links --------------------------------------------------------

	function addStep() {
		if (steps.length >= MENU_LIMITS.steps) return;
		steps = [...steps, { id: uid(), text: '' }];
	}

	function addLink() {
		if (links.length >= MENU_LIMITS.links) return;
		links = [...links, { id: uid(), label: '', url: '', error: null }];
	}

	function checkLink(item: LinkItem) {
		if (!item.url.trim()) {
			item.error = item.label.trim() ? 'Add the web address for this link.' : null;
			return;
		}
		const result = checkLinkUrl(item.url);
		item.error = result.ok ? null : result.error;
		if (result.ok) item.url = result.url;
	}

	// --- Photos -----------------------------------------------------------------

	async function prepare(file: Blob): Promise<Pending | null> {
		preparing++;
		try {
			const photo = await preparePhoto(file);
			return { id: uid(), photo, previewUrl: preview(photo.blob) };
		} catch (err) {
			photoError = (err as Error).message;
			return null;
		} finally {
			preparing--;
		}
	}

	function pickCover(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		photoError = null;
		cropping = { file };
	}

	/** Re-frames the cover from its full original, fetching a saved one first. */
	async function adjustCover() {
		photoError = null;
		if (coverSource) {
			cropping = { ...coverSource };
			return;
		}
		if (cover?.kind !== 'saved') return;
		fetchingCover = true;
		try {
			// The original behind a saved cutout is gone; reopen on the cutout itself
			// so it stays on top of the plate instead of being clipped to the well.
			const file = await fetchPhoto(cover.url);
			cropping = cover.isCutout ? { file, cutout: file } : { file };
		} catch (err) {
			photoError = (err as Error).message;
		} finally {
			fetchingCover = false;
		}
	}

	async function applyCrop(crop: PhotoCrop, cutout: Blob | null) {
		const file = cropping!.file;
		preparing++;
		try {
			const photo = await prepareCroppedPhoto(cutout ?? file, crop, { preserveAlpha: !!cutout });
			if (cover?.kind === 'pending') release(cover.item.previewUrl);
			cover = {
				kind: 'pending',
				item: { id: uid(), photo, previewUrl: preview(photo.blob) },
				isCutout: !!cutout
			};
			coverSource = { file, crop, cutout };
		} catch (err) {
			photoError = (err as Error).message;
		} finally {
			preparing--;
			cropping = null;
		}
	}

	function removeCover() {
		if (cover?.kind === 'pending') release(cover.item.previewUrl);
		cover = null;
		coverSource = null;
	}

	async function pickSteps(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const files = [...(input.files ?? [])];
		input.value = '';
		photoError = null;
		const room = MENU_LIMITS.stepPhotos - stepPhotoCount;
		if (files.length > room) {
			photoError = `A recipe can have up to ${MENU_LIMITS.stepPhotos} step photos.`;
		}
		for (const file of files.slice(0, Math.max(0, room))) {
			const item = await prepare(file);
			if (item) pendingSteps = [...pendingSteps, item];
		}
	}

	function removePending(item: Pending) {
		release(item.previewUrl);
		pendingSteps = pendingSteps.filter((p) => p.id !== item.id);
	}

	// --- Filling in from a recipe or the photos -----------------------------------

	function readFields(): FormFields {
		return {
			name,
			label,
			tags: [...tags],
			notes,
			steps: steps.map((s) => s.text).filter((text) => text.trim()),
			links: links.map((l) => ({ label: l.label, url: l.url }))
		};
	}

	function writeFields(fields: FormFields) {
		name = fields.name;
		label = fields.label;
		tags = [...fields.tags];
		notes = fields.notes;
		steps = (fields.steps.length ? fields.steps : ['']).map((text) => ({ id: uid(), text }));
		links = fields.links.map((l) => ({ id: uid(), ...l, error: null }));
		nameError = tagError = error = null;
	}

	function fill(draft: AssistDraft, from: string): Snapshot {
		const before = { fields: readFields(), cover, coverSource };
		writeFields(mergeDraftIntoForm(before.fields, draft));
		filled = { from, before };
		return before;
	}

	function undoFill() {
		if (!filled) return;
		const { before } = filled;
		writeFields(before.fields);
		if (cover !== before.cover) {
			if (cover?.kind === 'pending') release(cover.item.previewUrl);
			cover = before.cover;
			coverSource = before.coverSource;
		}
		filled = null;
		inferredFor = null;
		assistNote = null;
	}

	function useRecipe(detail: RecipeDetail, image: Blob | null) {
		const missing = detail.proxyImageUrl
			? 'The recipe’s photo didn’t load. You can add your own.'
			: null;
		return fillWithPhoto(detail, detail.name, image, missing);
	}

	const useImport = (recipe: ImportedRecipe) =>
		fillWithPhoto(importToDraft(recipe), recipe.name, importedPhoto(recipe), null);

	/** Fills the form and makes `image` the cover, or shows `missing` without one. */
	async function fillWithPhoto(
		draft: AssistDraft,
		from: string,
		image: Blob | null,
		missing: string | null
	) {
		assistNote = inferError = photoError = null;
		const before = fill(draft, from);
		if (!image) {
			assistNote = missing;
			return;
		}
		const item = await prepare(image);
		if (!item) return;
		// Undone while the photo was getting ready: leave the cover as it was.
		if (filled?.before !== before) return release(item.previewUrl);
		// The cover it replaces stays in the snapshot for Undo, so keep its preview.
		cover = { kind: 'pending', item, isCutout: false };
		coverSource = { file: image };
	}

	async function fillFromPhotos() {
		if (!canInfer || inferDone) return;
		const parts = inferParts;
		const print = inferPrint;
		const job = new AbortController();
		inferJob = job;
		inferring = true;
		inferError = assistNote = null;
		try {
			const images = await Promise.all(
				parts.map(async (p) => preparePhotoForInfer(await p.load()))
			);
			if (job.signal.aborted) return;
			const result = await inferDishFromPhotos(images, job.signal);
			if (job.signal.aborted) return;
			if (!result.ok) {
				inferError = result.error;
				return;
			}
			fill(result.data, parts.length > 1 ? 'your photos' : 'your photo');
			inferredFor = print;
		} catch (err) {
			if (!job.signal.aborted) inferError = (err as Error).message;
		} finally {
			if (inferJob === job) {
				inferJob = null;
				inferring = false;
			}
		}
	}

	// --- Save -------------------------------------------------------------------

	function collect(): DishInput | null {
		nameError = name.trim() ? null : 'Give the dish a name.';
		commitTags();
		const cleanLinks: DishLink[] = [];
		let linksOk = true;
		for (const item of links) {
			checkLink(item);
			if (item.error) linksOk = false;
			else if (item.url.trim()) {
				const text = item.label.trim();
				cleanLinks.push(text ? { label: text, url: item.url } : { url: item.url });
			}
		}
		if (nameError || !linksOk) {
			error = nameError ?? 'Check the recipe links.';
			return null;
		}
		return {
			name: name.trim(),
			label: label.trim() || null,
			plateStyle,
			plateShape,
			notes: notes.trim() || null,
			steps: steps.map((s) => s.text.trim()).filter(Boolean),
			links: cleanLinks,
			tags
		};
	}

	/** Applies photo changes one by one, keeping whatever didn't go through. */
	async function syncPhotos(id: string): Promise<string | null> {
		let failure: string | null = null;

		for (const photoId of [...removedIds]) {
			const result = await deletePhoto(photoId);
			if (!result.ok && result.status !== 404) {
				failure ??= result.error;
				continue;
			}
			removedIds = removedIds.filter((r) => r !== photoId);
			savedSteps = savedSteps.filter((p) => p.id !== photoId);
			if (savedCoverId === photoId) savedCoverId = null;
		}

		if (cover?.kind === 'pending') {
			const item = cover.item;
			const result = await uploadPhoto(item.photo, {
				kind: 'dish_cover',
				dishId: id,
				isCutout: cover.isCutout
			});
			if (result.ok) {
				release(item.previewUrl);
				cover = {
					kind: 'saved',
					id: result.data.id,
					url: result.data.url,
					isCutout: result.data.isCutout
				};
				savedCoverId = result.data.id;
			} else failure ??= result.error;
		} else if (!cover && savedCoverId) {
			// A step photo used as the cover stays a step photo; a real cover goes.
			const isStep = savedSteps.some((p) => p.id === savedCoverId);
			const result = isStep
				? await updateDish(id, { coverPhotoId: null })
				: await deletePhoto(savedCoverId);
			if (result.ok || result.status === 404) savedCoverId = null;
			else failure ??= result.error;
		}

		for (const item of [...pendingSteps]) {
			const result = await uploadPhoto(item.photo, { kind: 'dish_step', dishId: id });
			if (!result.ok) {
				failure ??= result.error;
				continue;
			}
			release(item.previewUrl);
			pendingSteps = pendingSteps.filter((p) => p.id !== item.id);
			savedSteps = [...savedSteps, result.data];
		}
		return failure;
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (saving || preparing) return;
		error = null;
		const input = collect();
		if (!input) return;

		saving = true;
		const result = dishId ? await updateDish(dishId, input) : await createDish(input);
		if (!result.ok) {
			saving = false;
			error = result.error;
			return;
		}
		const id = result.data.id;
		dishId = id;
		const failure = await syncPhotos(id);
		const fresh = await getDish(id);
		saving = false;
		if (failure) {
			error = `The dish is saved, but a photo didn’t go through: ${failure}`;
			return;
		}
		onsaved(fresh.ok ? fresh.data : result.data);
	}

	const field =
		'w-full rounded-xl border border-line bg-bg px-3.5 text-base text-ink caret-accent transition-colors duration-150 ease-settle placeholder:text-muted hover:border-muted focus:border-accent disabled:opacity-60';
	const iconButton =
		'grid size-11 shrink-0 place-items-center rounded-xl text-muted transition-colors duration-150 hover:bg-bg hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent';
	const quietButton =
		'inline-flex min-h-touch items-center gap-2 rounded-full border border-line px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted disabled:opacity-50';
	const sectionLabel = 'text-xs font-medium tracking-[0.14em] text-muted uppercase';
</script>

{#snippet icon(path: string)}
	<svg
		viewBox="0 0 24 24"
		class="size-5"
		fill="none"
		stroke="currentColor"
		stroke-width="1.8"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d={path} />
	</svg>
{/snippet}

<Sheet open {onclose} labelledby="dish-form-title">
	<form id="dish-form" onsubmit={save} novalidate class="grid gap-7 px-4 pt-2 pb-6 sm:px-6">
		<header class="flex items-start justify-between gap-3">
			<div>
				<p class={sectionLabel}>{editing ? 'Edit dish' : 'New dish'}</p>
				<h2 id="dish-form-title" class="font-display text-2xl leading-tight text-ink">
					{editing ? name.trim() || 'Untitled dish' : 'Add a dish'}
				</h2>
			</div>
			<button
				type="button"
				onclick={onclose}
				class="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
				aria-label="Close"
			>
				{@render icon('M6 6l12 12M18 6 6 18')}
			</button>
		</header>

		{#if lookingUp}
			<DishSearchBox onselect={useRecipe} disabled={saving} />
			<RecipeImportBox onimport={useImport} disabled={saving} />
		{:else}
			<button
				type="button"
				onclick={() => (lookingUp = true)}
				class={[quietButton, 'justify-self-start']}
			>
				{@render icon('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm9 2-4-4')}
				Look up or import a recipe
			</button>
		{/if}

		<div aria-live="polite" class="empty:hidden">
			{#if filled}
				<div
					class="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg py-1.5 pr-1.5 pl-3.5"
				>
					<p class="text-sm text-ink">
						Filled in from <span class="font-medium">{filled.from}</span>. Change anything you like.
					</p>
					<button type="button" onclick={undoFill} class={[quietButton, 'shrink-0']}>Undo</button>
				</div>
			{/if}
			{#if assistNote}
				<p class="mt-2 text-xs text-muted">{assistNote}</p>
			{/if}
		</div>

		<!-- Live plate: the dish as it will appear on the menu. -->
		<div class="flex items-center gap-4">
			<DishPlate
				{name}
				{plateStyle}
				{plateShape}
				photoUrl={coverUrl}
				isCutout={coverIsCutout}
				class="max-w-32 shrink-0"
			/>
			<div class="grid min-w-0 gap-2">
				<p class="text-sm font-medium text-ink">Cover photo</p>
				<div class="flex flex-wrap gap-2">
					<label
						class={[
							quietButton,
							'cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent'
						]}
					>
						{coverUrl ? 'Replace photo' : 'Add photo'}
						<input
							type="file"
							accept="image/*"
							class="sr-only"
							aria-label="Cover photo"
							onchange={pickCover}
							disabled={saving}
						/>
					</label>
					{#if cover}
						<button
							type="button"
							onclick={adjustCover}
							class={quietButton}
							disabled={saving || fetchingCover || preparing > 0}
						>
							{fetchingCover ? 'Opening…' : 'Adjust crop'}
						</button>
						<button type="button" onclick={removeCover} class={quietButton} disabled={saving}>
							Remove
						</button>
					{/if}
				</div>
				{#if cover?.kind === 'pending'}
					<p class="text-xs text-muted">Uploads when you save.</p>
				{/if}
			</div>
		</div>

		{#if inferParts.length > 0 && cropping === null}
			<div class="grid gap-2 rounded-xl border border-dashed border-line p-3">
				<p id="infer-hint" class="text-xs leading-relaxed text-muted">
					{inferParts.length > 1 ? 'Happy with the photos?' : 'Happy with the photo?'} Fill in the dish,
					ingredients and steps from {inferParts.length > 1 ? 'them' : 'it'}.
				</p>
				<button
					type="button"
					onclick={fillFromPhotos}
					disabled={!canInfer || inferDone}
					aria-describedby="infer-hint"
					class={[quietButton, 'justify-self-start']}
				>
					{inferring
						? 'Reading the photos…'
						: inferDone
							? 'Filled from these photos'
							: inferParts.length > 1
								? 'Fill from photos'
								: 'Fill from photo'}
				</button>
				<FormAlert message={inferError} />
			</div>
		{/if}

		<div class="grid gap-4">
			<div class="grid gap-1.5">
				<TextField
					label="Name"
					name="dish-name"
					bind:value={name}
					required
					maxlength={MENU_LIMITS.name}
					autocomplete="off"
					placeholder="Grandma’s pho"
					aria-invalid={nameError ? 'true' : undefined}
					oninput={() => (nameError = null)}
				/>
				{#if nameError}
					<p class="text-sm font-medium text-ink">
						<span class="text-accent" aria-hidden="true">●</span>
						{nameError}
					</p>
				{/if}
			</div>

			<div class="grid gap-2">
				<TextField
					label="Label"
					name="dish-label"
					bind:value={label}
					maxlength={MENU_LIMITS.label}
					list="dish-label-options"
					autocomplete="off"
					placeholder="Dinner, soup, weekend…"
					hint="Groups dishes on the menu. Optional."
				/>
				<datalist id="dish-label-options">
					{#each labels as option (option.label)}
						<option value={option.label}></option>
					{/each}
				</datalist>
				{#if quickLabels.length > 0}
					<div class="flex flex-wrap gap-2" role="group" aria-label="Labels you've used">
						{#each quickLabels as option (option)}
							<button
								type="button"
								aria-pressed={label.trim() === option}
								onclick={() => (label = label.trim() === option ? '' : option)}
								class={[
									'inline-flex min-h-touch items-center rounded-full border px-3.5 text-sm transition-colors duration-150',
									label.trim() === option
										? 'border-accent bg-accent/10 font-semibold text-ink'
										: 'border-line text-ink hover:border-muted'
								]}
							>
								{option}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>

		<PlatePicker bind:plateStyle bind:plateShape photoUrl={coverUrl} isCutout={coverIsCutout} />

		<div class="grid gap-2">
			<div class="flex items-baseline justify-between">
				<label for="tag-input" class="text-sm font-medium text-ink"> Ingredients </label>
				<span class="text-xs text-muted" aria-live="polite">
					{tags.length} / {MENU_LIMITS.tags}
				</span>
			</div>
			{#if tags.length > 0}
				<ul class="flex flex-wrap gap-2" aria-label="Ingredient tags">
					{#each tags as tag (tag)}
						<li
							class="inline-flex min-h-touch items-center gap-1 rounded-full bg-sage/15 pl-3.5 text-sm text-ink"
						>
							{tag}
							<button
								type="button"
								onclick={() => removeTag(tag)}
								aria-label={`Remove ${tag}`}
								class="grid size-11 place-items-center rounded-full text-muted hover:text-ink"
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
									<path d="M6 6l12 12M18 6 6 18" />
								</svg>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="flex gap-2">
				<input
					id="tag-input"
					bind:value={tagDraft}
					onkeydown={onTagKey}
					onblur={commitTags}
					disabled={tags.length >= MENU_LIMITS.tags}
					maxlength={MENU_LIMITS.tag * 3}
					autocomplete="off"
					enterkeyhint="done"
					placeholder={tags.length >= MENU_LIMITS.tags
						? 'That’s the most a dish can hold'
						: 'garlic, rice noodles…'}
					aria-describedby="tag-hint"
					class={[field, 'min-h-touch flex-1']}
				/>
				<button type="button" onclick={commitTags} disabled={!tagDraft.trim()} class={quietButton}>
					Add
				</button>
			</div>
			<p id="tag-hint" class="text-xs text-muted">
				{tagError ?? 'Press Enter or a comma after each one.'}
			</p>
		</div>

		<div class="grid gap-1.5">
			<label for="dish-notes" class="text-sm font-medium text-ink">Notes</label>
			<textarea
				id="dish-notes"
				bind:value={notes}
				rows="3"
				maxlength={MENU_LIMITS.notes}
				placeholder="What makes it yours: swaps, timings, who loves it."
				class={[field, 'min-h-24 py-2.5 leading-relaxed']}></textarea>
		</div>

		<section class="grid gap-3" aria-labelledby="steps-heading">
			<div class="flex items-baseline justify-between">
				<h3 id="steps-heading" class="text-sm font-medium text-ink">Steps</h3>
				<span class="text-xs text-muted">{steps.length} / {MENU_LIMITS.steps}</span>
			</div>
			<ol class="grid gap-3">
				{#each steps as step, i (step.id)}
					<li class="grid gap-1 rounded-xl border border-line p-2">
						<div class="flex gap-2">
							<span
								class="w-6 shrink-0 pt-2.5 text-right font-display text-lg text-muted"
								aria-hidden="true"
							>
								{i + 1}.
							</span>
							<label class="sr-only" for="step-{step.id}">Step {i + 1}</label>
							<textarea
								id="step-{step.id}"
								bind:value={step.text}
								rows="2"
								maxlength={MENU_LIMITS.step}
								placeholder={i === 0 ? 'Soak the noodles in warm water…' : 'Then…'}
								class={[field, 'min-h-touch flex-1 py-2 leading-relaxed']}></textarea>
						</div>
						<div class="flex justify-end">
							<button
								type="button"
								class={iconButton}
								disabled={i === 0}
								onclick={() => (steps = moveItem(steps, i, i - 1))}
								aria-label={`Move step ${i + 1} up`}
							>
								{@render icon('M12 19V5m-6 6 6-6 6 6')}
							</button>
							<button
								type="button"
								class={iconButton}
								disabled={i === steps.length - 1}
								onclick={() => (steps = moveItem(steps, i, i + 1))}
								aria-label={`Move step ${i + 1} down`}
							>
								{@render icon('M12 5v14m6-6-6 6-6-6')}
							</button>
							<button
								type="button"
								class={iconButton}
								onclick={() => (steps = steps.filter((s) => s.id !== step.id))}
								aria-label={`Remove step ${i + 1}`}
							>
								{@render icon('M5 7h14M10 7V5h4v2m-7 0 1 12h8l1-12')}
							</button>
						</div>
					</li>
				{/each}
			</ol>
			<button
				type="button"
				onclick={addStep}
				disabled={steps.length >= MENU_LIMITS.steps}
				class={[quietButton, 'justify-self-start']}
			>
				{@render icon('M12 5v14M5 12h14')}
				Add step
			</button>
		</section>

		<section class="grid gap-3" aria-labelledby="links-heading">
			<div class="flex items-baseline justify-between">
				<h3 id="links-heading" class="text-sm font-medium text-ink">Recipe links</h3>
				<span class="text-xs text-muted">{links.length} / {MENU_LIMITS.links}</span>
			</div>
			{#if links.length > 0}
				<ul class="grid gap-3">
					{#each links as link, i (link.id)}
						<li class="grid gap-2 rounded-xl border border-line p-2">
							<div class="flex gap-2">
								<div class="grid flex-1 gap-2">
									<label class="sr-only" for="link-label-{link.id}">Link {i + 1} label</label>
									<input
										id="link-label-{link.id}"
										bind:value={link.label}
										maxlength={MENU_LIMITS.linkLabel}
										placeholder="Label (optional)"
										autocomplete="off"
										class={[field, 'min-h-touch']}
									/>
									<label class="sr-only" for="link-url-{link.id}">Link {i + 1} address</label>
									<input
										id="link-url-{link.id}"
										bind:value={link.url}
										type="url"
										inputmode="url"
										maxlength={MENU_LIMITS.url}
										placeholder="https://"
										autocomplete="off"
										onblur={() => checkLink(link)}
										oninput={() => (link.error = null)}
										aria-invalid={link.error ? 'true' : undefined}
										aria-describedby={link.error ? `link-error-${link.id}` : undefined}
										class={[field, 'min-h-touch', link.error && 'border-accent']}
									/>
								</div>
								<button
									type="button"
									class={iconButton}
									onclick={() => (links = links.filter((l) => l.id !== link.id))}
									aria-label={`Remove link ${i + 1}`}
								>
									{@render icon('M5 7h14M10 7V5h4v2m-7 0 1 12h8l1-12')}
								</button>
							</div>
							{#if link.error}
								<p id="link-error-{link.id}" class="text-sm font-medium text-ink">
									<span class="text-accent" aria-hidden="true">●</span>
									{link.error}
								</p>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			<button
				type="button"
				onclick={addLink}
				disabled={links.length >= MENU_LIMITS.links}
				class={[quietButton, 'justify-self-start']}
			>
				{@render icon('M12 5v14M5 12h14')}
				Add link
			</button>
		</section>

		<section class="grid gap-3" aria-labelledby="step-photos-heading">
			<div class="flex items-baseline justify-between">
				<h3 id="step-photos-heading" class="text-sm font-medium text-ink">Step photos</h3>
				<span class="text-xs text-muted" aria-live="polite">
					{stepPhotoCount} / {MENU_LIMITS.stepPhotos}
				</span>
			</div>
			{#if stepPhotoCount > 0}
				<ul class="grid grid-cols-3 gap-2 sm:grid-cols-5">
					{#each keptSteps as photo, i (photo.id)}
						<li class="relative">
							<img
								src={photo.url}
								alt={`Step photo ${i + 1}`}
								class="aspect-square w-full rounded-xl bg-bg object-cover"
							/>
							<button
								type="button"
								onclick={() => (removedIds = [...removedIds, photo.id])}
								aria-label={`Remove step photo ${i + 1}`}
								class="absolute top-0 right-0 grid size-11 place-items-center"
							>
								<span
									class="grid size-7 place-items-center rounded-full bg-surface text-ink shadow-plate"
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
										<path d="M6 6l12 12M18 6 6 18" />
									</svg>
								</span>
							</button>
						</li>
					{/each}
					{#each pendingSteps as item, i (item.id)}
						<li class="relative">
							<img
								src={item.previewUrl}
								alt={`New step photo ${i + 1}`}
								class="aspect-square w-full rounded-xl border-2 border-dashed border-line bg-bg object-cover"
							/>
							<button
								type="button"
								onclick={() => removePending(item)}
								aria-label={`Remove new step photo ${i + 1}`}
								class="absolute top-0 right-0 grid size-11 place-items-center"
							>
								<span
									class="grid size-7 place-items-center rounded-full bg-surface text-ink shadow-plate"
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
										<path d="M6 6l12 12M18 6 6 18" />
									</svg>
								</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if stepPhotoCount < MENU_LIMITS.stepPhotos}
				<label
					class={[
						quietButton,
						'cursor-pointer justify-self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent'
					]}
				>
					{@render icon('M12 5v14M5 12h14')}
					Add step photos
					<input
						type="file"
						accept="image/*"
						multiple
						class="sr-only"
						aria-label="Step photos"
						onchange={pickSteps}
						disabled={saving}
					/>
				</label>
			{/if}
			{#if preparing > 0}
				<p class="text-xs text-muted" aria-live="polite">Getting the photo ready…</p>
			{/if}
		</section>

		<FormAlert message={photoError} />
	</form>

	{#snippet footer()}
		<div class="grid gap-3">
			<FormAlert message={error} />
			<div class="flex items-center justify-end gap-2">
				<button
					type="button"
					onclick={onclose}
					class="inline-flex min-h-touch items-center rounded-full px-4 text-sm font-medium text-muted hover:text-ink"
				>
					Cancel
				</button>
				<button
					type="submit"
					form="dish-form"
					disabled={saving || preparing > 0}
					class="inline-flex min-h-touch items-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
				>
					{saving ? 'Saving…' : editing ? 'Save changes' : 'Save dish'}
				</button>
			</div>
		</div>
	{/snippet}
</Sheet>

{#if cropping}
	<PhotoCropSheet
		file={cropping.file}
		crop={cropping.crop}
		cutout={cropping.cutout}
		{plateStyle}
		{plateShape}
		onapply={applyCrop}
		oncancel={() => (cropping = null)}
	/>
{/if}
