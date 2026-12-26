<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	type Tab = { route: '/' | '/calendar' | '/pick' | '/settings'; label: string; icon: string };

	// 24px stroke icons, drawn to sit alongside the plate mark.
	const tabs: Tab[] = [
		{
			route: '/',
			label: 'Menu',
			icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z'
		},
		{
			route: '/calendar',
			label: 'Calendar',
			icon: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Zm0 3h16M8 3v4m8-4v4'
		},
		{
			route: '/pick',
			label: 'Pick',
			icon: 'M5 5h14v14H5zM9 9h.01M15 15h.01M15 9h.01M9 15h.01M12 12h.01'
		},
		{
			route: '/settings',
			label: 'Settings',
			icon: 'M4 7h10m4 0h2M4 17h4m4 0h8M14 5v4m-4 6v4'
		}
	];

	const isActive = (route: Tab['route']) => {
		const id = page.route.id ?? '';
		return route === '/' ? id === '/' : id.startsWith(route);
	};
</script>

<nav
	aria-label="Primary"
	class="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/95 pb-safe backdrop-blur"
>
	<ul class="mx-auto grid max-w-lg grid-cols-4">
		{#each tabs as tab (tab.route)}
			<li>
				<a
					href={resolve(tab.route)}
					aria-current={isActive(tab.route) ? 'page' : undefined}
					class={[
						'flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors duration-150',
						isActive(tab.route) ? 'text-accent' : 'text-muted hover:text-ink'
					]}
				>
					<svg
						viewBox="0 0 24 24"
						class="size-6"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d={tab.icon} />
					</svg>
					{tab.label}
				</a>
			</li>
		{/each}
	</ul>
</nav>
