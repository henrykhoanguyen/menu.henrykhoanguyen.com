<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api } from '$lib/api';
	import FormAlert from '$lib/components/FormAlert.svelte';

	type Invite = { id: string; status: 'pending' | 'used' | 'expired'; expiresAt: string };
	type CreatedInvite = { id: string; invitePath: string; expiresAt: string };

	let { user }: { user: { name: string; email: string } } = $props();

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
	<h2
		id="household-heading"
		class="mb-3 text-xs font-medium tracking-[0.14em] text-muted uppercase"
	>
		Household
	</h2>

	<p class="text-sm text-ink">
		Signed in as <span class="font-medium">{user.name}</span>
		<span class="block text-muted">{user.email}</span>
	</p>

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
