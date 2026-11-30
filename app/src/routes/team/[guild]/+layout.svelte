<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const here = (route: string) => (page.route.id === route ? 'page' : undefined);
</script>

{#if data.tier === 'manager'}
<nav aria-label="Team pages">
	<a
		href={resolve('/team/[guild]/scrims', { guild: data.team.guildId })}
		aria-current={here('/team/[guild]/scrims')}
	>
		Scrims
	</a>
		<a
			href={resolve('/team/[guild]/settings', { guild: data.team.guildId })}
			aria-current={here('/team/[guild]/settings')}
		>
			Team settings
		</a>
</nav>
{/if}

{@render children()}

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		margin-bottom: 0.75rem;
	}
	a[aria-current] {
		font-weight: 700;
		text-decoration: none;
		color: var(--text);
	}
	nav a { display: inline-flex; align-items: center; min-height: 44px; }
</style>
