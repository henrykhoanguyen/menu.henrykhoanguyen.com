<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import AuthShell from '$lib/components/AuthShell.svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import TextField from '$lib/components/TextField.svelte';

	let { data, form } = $props();

	let householdName = $state('');
	let name = $state('');
	// Seeded once from a no-JS failed post; the field owns it after that.
	// svelte-ignore state_referenced_locally
	let email = $state(form?.email ?? '');
	let password = $state('');
	let busy = $state(false);
	// A 500, a dropped connection or a response that isn't an action result.
	let unexpected = $state<string | null>(null);

	type Payload = Record<string, unknown> | undefined;

	// Posts to the page's form action; before hydration the browser does the same.
	const submitting: SubmitFunction<Payload, Payload> = () => {
		busy = true;
		unexpected = null;
		return async ({ result, update }) => {
			if (result.type === 'redirect') {
				// A full load rather than a client-side hop: a tab opened before a
				// deploy may hold stale chunks or router state. Stay busy until it lands.
				window.location.assign(result.location);
				return;
			}
			if (result.type !== 'error') {
				try {
					// Keep what was typed when the server sends the form back.
					await update({ reset: false });
					busy = false;
					return;
				} catch {
					// Fall through to the alert.
				}
			}
			unexpected = setup
				? "Couldn't set up the household right now. Try again."
				: "Couldn't sign in right now. Try again.";
			busy = false;
		};
	};

	const setup = $derived(data.needsSetup);
	const error = $derived(busy ? null : (unexpected ?? form?.error ?? null));
</script>

<AuthShell
	title={setup ? 'Set the table' : 'Welcome back'}
	lede={setup
		? 'Name your household and make the first account. Everyone else joins with an invite link.'
		: "Sign in to see what's on your household's menu."}
>
	{#if !data.available}
		<FormAlert message="Menu can't reach its database right now. Try again soon." />
	{:else}
		<form
			method="POST"
			class="grid gap-4"
			aria-busy={busy}
			{@attach fromAction(enhance, () => submitting)}
		>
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
				label="Email or username"
				name="email"
				type="text"
				bind:value={email}
				autocomplete="username"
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
