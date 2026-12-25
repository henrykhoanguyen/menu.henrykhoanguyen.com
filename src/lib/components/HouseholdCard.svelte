<script lang="ts">
	// The household: its name (owners can rename it), when the calendar week
	// starts, who's in it, invites, and signing out.
	import { onMount } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api } from '$lib/api';
	import type { WeekStart } from '$lib/calendar';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import type { HouseholdWithMembers } from '$lib/server/household';

	type Invite = { id: string; status: 'pending' | 'used' | 'expired'; expiresAt: string };
	type CreatedInvite = { id: string; invitePath: string; expiresAt: string };

	let {
		user,
		household
	}: {
		user: { id: string; name: string; email: string; role: 'owner' | 'member' };
		household: HouseholdWithMembers | null;
	} = $props();

	const NAME_MAX = 80;
	const isOwner = $derived(user.role === 'owner');

	// --- Name -------------------------------------------------------------------

	let renaming = $state(false);
	let draftName = $state('');
	let nameBusy = $state(false);
	let nameError = $state<string | null>(null);

	function startRename() {
		draftName = household?.name ?? '';
		nameError = null;
		renaming = true;
	}

	async function saveName(event: SubmitEvent) {
		event.preventDefault();
		const name = draftName.trim().replace(/\s+/g, ' ');
		if (!name) {
			nameError = 'Give the household a name.';
			return;
		}
		nameBusy = true;
		nameError = null;
		const result = await api('/api/household', { method: 'PATCH', body: { name } });
		nameBusy = false;
		if (!result.ok) {
			nameError = result.error;
			return;
		}
		renaming = false;
		await invalidateAll();
	}

	// --- Week start ---------------------------------------------------------------

	let weekOverride = $state<WeekStart | null>(null);
	const weekStart = $derived(weekOverride ?? household?.weekStart ?? 'mon');
	let weekError = $state<string | null>(null);

	async function setWeekStart(next: WeekStart) {
		if (next === weekStart) return;
		weekError = null;
		weekOverride = next;
		const result = await api('/api/household', { method: 'PATCH', body: { weekStart: next } });
		if (!result.ok) weekError = result.error;
		await invalidateAll();
		weekOverride = null;
	}

	const segment = (active: boolean) => [
		'min-h-touch flex-1 rounded-lg px-3 text-sm transition-colors duration-150 ease-settle',
		active
			? 'bg-surface font-semibold text-ink shadow-plate ring-1 ring-accent'
			: 'text-muted hover:text-ink'
	];
	const eyebrow = 'mb-2 text-xs font-medium tracking-[0.14em] text-muted uppercase';

	let invites = $state<Invite[]>([]);
	let link = $state<string | null>(null);
	let copied = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);

	const pending = $derived(invites.filter((invite) => invite.status === 'pending'));
	const day = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

	async function loadInvites() {
		const result = await api<{ invites: Invite[] }>('/api/invites');
		if (result.ok) invites = result.data.invites;
	}

	onMount(loadInvites);

	async function invite() {
		busy = true;
		error = null;
		copied = false;
		const result = await api<CreatedInvite>('/api/invites', { method: 'POST' });
		busy = false;
		if (!result.ok) {
			error = result.error;
			return;
		}
		link = new URL(result.data.invitePath, location.origin).href;
		await loadInvites();
	}

	async function copy() {
		if (!link) return;
		try {
			await navigator.clipboard.writeText(link);
			copied = true;
		} catch {
			error = 'Copy didn’t work here. Press and hold the link to copy it.';
		}
	}

	async function revoke(id: string) {
		error = null;
		const result = await api(`/api/invites/${id}`, { method: 'DELETE' });
		if (!result.ok) error = result.error;
		await loadInvites();
	}

	async function signOut() {
		await api('/api/auth/logout', { method: 'POST' });
		await goto(resolve('/login'), { invalidateAll: true });
	}
</script>

<section class="mt-3 rounded-card bg-surface p-4 shadow-plate" aria-labelledby="household-heading">
	<h2 id="household-heading" class={eyebrow}>Household</h2>

	{#if household}
		{#if renaming}
			<form class="grid gap-2" onsubmit={saveName}>
				<label for="household-name" class="text-sm font-medium text-ink">Household name</label>
				<input
					id="household-name"
					bind:value={draftName}
					maxlength={NAME_MAX}
					autocomplete="off"
					class="min-h-touch w-full rounded-xl border border-line bg-bg px-3.5 font-display text-lg text-ink caret-accent hover:border-muted focus:border-accent focus:outline-none"
				/>
				<FormAlert message={nameError} />
				<div class="flex justify-end gap-2">
					<button
						type="button"
						onclick={() => (renaming = false)}
						class="inline-flex min-h-touch items-center rounded-full px-4 text-sm font-medium text-muted hover:text-ink"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={nameBusy}
						class="inline-flex min-h-touch items-center rounded-full border-2 border-accent px-5 text-sm font-semibold text-ink disabled:cursor-progress disabled:opacity-60"
					>
						{nameBusy ? 'Saving…' : 'Save name'}
					</button>
				</div>
			</form>
		{:else}
			<div class="flex min-h-touch items-center justify-between gap-3">
				<p class="font-display text-2xl leading-tight text-ink" data-testid="household-name">
					{household.name}
				</p>
				{#if isOwner}
					<button
						type="button"
						onclick={startRename}
						class="inline-flex min-h-touch shrink-0 items-center rounded-full border border-line px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted"
					>
						Rename
					</button>
				{/if}
			</div>
		{/if}

		<div class="mt-5 border-t border-line pt-4">
			<p id="week-start-label" class={eyebrow}>Calendar week starts on</p>
			<div
				class="flex gap-1 rounded-xl border border-line bg-bg p-1"
				role="group"
				aria-labelledby="week-start-label"
			>
				<button
					type="button"
					aria-pressed={weekStart === 'mon'}
					onclick={() => setWeekStart('mon')}
					class={segment(weekStart === 'mon')}
				>
					Monday
				</button>
				<button
					type="button"
					aria-pressed={weekStart === 'sun'}
					onclick={() => setWeekStart('sun')}
					class={segment(weekStart === 'sun')}
				>
					Sunday
				</button>
			</div>
			<div class="mt-2"><FormAlert message={weekError} /></div>
		</div>

		<div class="mt-4 border-t border-line pt-4">
			<h3 id="members-heading" class={eyebrow}>Members</h3>
			<ul class="grid gap-1" aria-labelledby="members-heading">
				{#each household.members as member (member.id)}
					<li class="flex min-h-touch items-center justify-between gap-3">
						<span class="flex min-w-0 items-center gap-3">
							<span
								class="grid size-9 shrink-0 place-items-center rounded-full border-2 border-line bg-bg font-display text-base text-ink"
								aria-hidden="true"
							>
								{[...member.name.trim()][0]?.toLocaleUpperCase() ?? ''}
							</span>
							<span class="truncate text-sm text-ink">
								{member.name}
								{#if member.id === user.id}
									<span class="text-muted">(you)</span>
								{/if}
							</span>
						</span>
						<span
							class={[
								'shrink-0 rounded-full border px-2.5 py-0.5 text-xs',
								member.role === 'owner'
									? 'border-accent font-semibold text-ink'
									: 'border-line text-muted'
							]}
						>
							{member.role === 'owner' ? 'Owner' : 'Member'}
						</span>
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	<div class={['text-sm text-ink', household && 'mt-4 border-t border-line pt-4']}>
		Signed in as <span class="font-medium">{user.name}</span>
		<span class="block text-muted">{user.email}</span>
	</div>

	<div class="mt-4 grid gap-3">
		<button
			type="button"
			onclick={invite}
			disabled={busy}
			class="inline-flex min-h-touch items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
		>
			{busy ? 'Making a link…' : 'Invite someone'}
		</button>

		{#if link}
			<div class="grid gap-2 rounded-xl border border-line bg-bg p-3">
				<label for="invite-link" class="text-sm font-medium text-ink">
					Send this link. It works once, for 7 days.
				</label>
				<input
					id="invite-link"
					readonly
					value={link}
					onfocus={(e) => e.currentTarget.select()}
					class="min-h-touch w-full truncate rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
				/>
				<button
					type="button"
					onclick={copy}
					class="inline-flex min-h-touch items-center justify-center rounded-xl border border-line px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-muted"
				>
					{copied ? 'Copied' : 'Copy link'}
				</button>
			</div>
		{/if}

		<FormAlert message={error} />

		{#if pending.length > 0}
			<ul class="grid gap-2" aria-label="Open invites">
				{#each pending as item (item.id)}
					<li
						class="flex min-h-touch items-center justify-between gap-3 rounded-xl border border-line pl-3"
					>
						<span class="text-sm text-muted">Open invite · until {day(item.expiresAt)}</span>
						<button
							type="button"
							onclick={() => revoke(item.id)}
							class="min-h-touch rounded-xl px-3 text-sm font-medium text-ink underline-offset-4 hover:underline"
						>
							Revoke
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		<button
			type="button"
			onclick={signOut}
			class="min-h-touch rounded-xl text-sm font-medium text-muted transition-colors duration-150 hover:text-ink"
		>
			Sign out
		</button>
	</div>
</section>
