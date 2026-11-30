<script lang="ts">
	import { resolve } from '$app/paths';
	import { afterNavigate } from '$app/navigation';
	import { onMount } from 'svelte';
	import '../app.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	const choices = ['system', 'light', 'dark'] as const;
	let appearance = $state<(typeof choices)[number]>('system');
	let account = $state<HTMLDetailsElement>();
	let teams = $state<HTMLDetailsElement>();

	onMount(() => {
		const mode = document.documentElement.dataset.appearance;
		if (mode === 'light' || mode === 'dark') appearance = mode;
	});
	afterNavigate(() => {
		if (account) account.open = false;
		if (teams) teams.open = false;
	});

	function setAppearance(mode: typeof appearance) {
		appearance = mode;
		const root = document.documentElement;
		if (mode === 'system') delete root.dataset.appearance;
		else root.dataset.appearance = mode;
		try { localStorage.setItem('rionnag-appearance', mode); } catch { /* In-memory choice still applies. */ }
	}

	function closeMenu(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		for (const menu of [account, teams]) {
			if (!menu?.open) continue;
			menu.open = false;
			if (menu.contains(document.activeElement)) menu.querySelector('summary')?.focus();
		}
	}
</script>

<svelte:window onkeydown={closeMenu} />
<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
<a class="skip-link" href="#main">Skip to content</a>
<header>
	<nav aria-label="Main">
		<a href={data.user ? resolve('/dashboard') : resolve('/')} class="brand">
			<span aria-hidden="true">✦</span> RIONNAG
		</a>
		{#if data.user}
			<div class="navigation">
				<a href={resolve('/dashboard')}>Home</a>
				<a href={data.profileGame ? resolve('/profile/[game]', { game: data.profileGame }) : resolve('/dashboard')}>Profile</a>
				{#if data.teams.length}
					<details class="team" bind:this={teams}>
						<summary>{data.currentTeam?.name ?? 'My teams'}</summary>
						<ul class="menu">
							{#each data.teams as team (team.guildId)}
								<li><a href={resolve('/team/[guild]/scrims', { guild: team.guildId })} aria-current={team.guildId === data.currentTeam?.guildId ? 'true' : undefined}>{team.name}</a></li>
							{/each}
						</ul>
					</details>
				{/if}
			</div>
		{/if}
		<details class="account" bind:this={account}>
			<summary>{data.user ? 'Account' : 'Appearance'}</summary>
			<div class="menu">
				{#if data.user}
					<p class="hint">{data.user.displayName}</p>
					<a href={resolve('/account')}>Manage account</a>
					{#if data.owner}<a href={resolve('/owner')}>Manage platform teams</a>{/if}
				{/if}
				<fieldset>
					<legend>Appearance</legend>
					{#each choices as mode (mode)}
						<label><input type="radio" name="appearance" checked={mode === appearance} onchange={() => setAppearance(mode)} /> {mode}</label>
					{/each}
				</fieldset>
				{#if data.user}
					<form method="POST" action={resolve('/auth/logout')}>
						<button class="text-button" type="submit">Sign out</button>
					</form>
				{/if}
			</div>
		</details>
	</nav>
</header>

<main id="main" tabindex="-1">
	{@render children()}
</main>

<style>
	header { border-bottom: 2px solid var(--selection); }
	nav, main { max-width: 72rem; margin-inline: auto; padding-inline: 1rem; }
	nav { min-height: 64px; display: flex; align-items: center; gap: 1.5rem; }
	.brand { font: 700 2rem/1 var(--display); letter-spacing: .035em; white-space: nowrap; margin-right: auto; }
	.brand span { color: var(--brand); }
	nav a { color: var(--text); text-decoration: none; }
	nav a:hover { text-decoration: underline; }
	.navigation { display: flex; align-items: center; gap: clamp(.75rem, 2vw, 1.5rem); min-width: 0; }
	.navigation > a, summary { min-height: 44px; line-height: 44px; font-weight: 700; }
	details { position: relative; min-width: 0; }
	summary { max-width: 14rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.menu { position: absolute; z-index: 10; right: 0; width: max-content; max-width: min(17rem, 90vw); min-width: 12rem; margin: 0; padding: .75rem; border: 1px solid var(--border); background: var(--surface); list-style: none; overflow-wrap: anywhere; }
	.menu a, label { display: flex; align-items: center; gap: .5rem; min-height: 44px; }
	.menu a[aria-current] { color: var(--brand); font-weight: 700; }
	fieldset { margin: .5rem 0 0; padding: 0 .5rem; border: 1px solid var(--rule); }
	label { text-transform: capitalize; }
	main { padding-block: clamp(1.25rem, 4vw, 3rem) 3rem; }
	@media (max-width: 640px) {
		nav { display: grid; grid-template-columns: 1fr auto; gap: 0 .75rem; padding-block: .375rem; }
		.navigation { grid-row: 2; grid-column: 1 / -1; }
		.navigation summary { max-width: min(46vw, 14rem); }
		.team .menu { right: auto; left: 0; max-width: min(17rem, 54vw); min-width: min(12rem, 54vw); }
		.brand { font-size: 1.75rem; }
	}
</style>
