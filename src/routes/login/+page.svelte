<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api } from '$lib/api';
	import AuthShell from '$lib/components/AuthShell.svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import TextField from '$lib/components/TextField.svelte';

	let { data } = $props();

	let householdName = $state('');
	let name = $state('');
	let email = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	const setup = $derived(data.needsSetup);

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		error = null;
		const result = setup
			? await api('/api/auth/setup', {
					method: 'POST',
					body: { householdName, name, email, password }
				})
			: await api('/api/auth/login', { method: 'POST', body: { email, password } });
		if (result.ok) {
			await goto(resolve('/'), { invalidateAll: true });
			return;
		}
		busy = false;
		error = result.error;
	}
</script>

<AuthShell
	title={setup ? 'Set the table' : 'Welcome back'}
	lede={setup
		? 'Name your household and make the first account. Everyone else joins with an invite link.'
		: "Sign in to see what's on your household's menu."}
>
	{#if !data.available}
		<FormAlert message="Mynu can't reach its database right now. Try again soon." />
	{:else}
		<form class="grid gap-4" onsubmit={submit} aria-busy={busy}>
			{#if setup}
				<TextField
					label="Household name"
					name="householdName"
					bind:value={householdName}
					autocomplete="organization"
					placeholder="The Nguyen kitchen"
					maxlength={80}
					required
				/>
				<TextField
					label="Your name"
					name="name"
					bind:value={name}
					autocomplete="name"
					maxlength={80}
					required
				/>
			{/if}
			<TextField
				label="Email"
				name="email"
				type="email"
				bind:value={email}
				autocomplete="email"
				inputmode="email"
				autocapitalize="off"
				spellcheck={false}
				required
			/>
			<TextField
				label="Password"
				name="password"
				type="password"
				bind:value={password}
				autocomplete={setup ? 'new-password' : 'current-password'}
				minlength={setup ? 8 : undefined}
				hint={setup ? 'At least 8 characters.' : undefined}
				required
			/>

			<FormAlert message={error} />

			<button
				type="submit"
				disabled={busy}
				class="mt-1 inline-flex min-h-touch w-full items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
			>
				{#if setup}
					{busy ? 'Setting the table…' : 'Create household'}
				{:else}
					{busy ? 'Signing in…' : 'Sign in'}
				{/if}
			</button>
		</form>
	{/if}
</AuthShell>

{#if !setup}
	<p class="-mt-4 pb-6 text-center text-sm leading-relaxed text-muted">
		New here? Ask someone in your household for an invite link.
	</p>
{/if}
