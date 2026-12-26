<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { resolve } from '$app/paths';
	import AuthShell from '$lib/components/AuthShell.svelte';
	import FormAlert from '$lib/components/FormAlert.svelte';
	import TextField from '$lib/components/TextField.svelte';

	let { data, form } = $props();

	// Seeded once from a no-JS failed post; the fields own them after that.
	// svelte-ignore state_referenced_locally
	let name = $state(form?.name ?? '');
	// svelte-ignore state_referenced_locally
	let email = $state(form?.email ?? '');
	let password = $state('');
	let busy = $state(false);

	type Payload = Record<string, unknown> | undefined;

	// Posts to the page's form action; before hydration the browser does the same.
	const submitting: SubmitFunction<Payload, Payload> = () => {
		busy = true;
		return async ({ update }) => {
			// Keep what was typed; a redirect navigates away anyway.
			await update({ reset: false });
			busy = false;
		};
	};

	const error = $derived(busy ? null : (form?.error ?? null));

	const expires = $derived(
		data.invite
			? new Date(data.invite.expiresAt).toLocaleDateString(undefined, {
					weekday: 'long',
					month: 'long',
					day: 'numeric'
				})
			: ''
	);
</script>

{#if data.invite}
	<AuthShell
		title="Join {data.invite.householdName}"
		lede="Make your account to share the household menu. This invite works once, until {expires}."
	>
		<form
			method="POST"
			class="grid gap-4"
			aria-busy={busy}
			{@attach fromAction(enhance, () => submitting)}
		>
			<TextField
				label="Your name"
				name="name"
				bind:value={name}
				autocomplete="name"
				maxlength={80}
				required
			/>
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
				autocomplete="new-password"
				minlength={8}
				hint="At least 8 characters."
				required
			/>

			<FormAlert message={error} />

			<button
				type="submit"
				disabled={busy}
				class="mt-1 inline-flex min-h-touch w-full items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform duration-150 ease-settle active:scale-[0.97] disabled:cursor-progress disabled:opacity-70"
			>
				{busy ? 'Joining…' : 'Join household'}
			</button>
		</form>
	</AuthShell>
{:else}
	<AuthShell title="This invite won't open" lede={data.problem ?? undefined}>
		<p class="text-sm leading-relaxed text-muted">
			Ask whoever invited you for a fresh link. Invites work once and last a week.
		</p>
		<a
			href={resolve('/login')}
			class="mt-5 inline-flex min-h-touch w-full items-center justify-center rounded-full border border-line px-6 text-sm font-semibold text-ink transition-[transform,border-color] duration-150 ease-settle hover:border-muted active:scale-[0.97]"
		>
			I already have an account
		</a>
	</AuthShell>
{/if}
