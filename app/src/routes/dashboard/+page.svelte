<script lang="ts">
	import { resolve } from '$app/paths';
	import { DAY_NAMES } from '#lib/availability.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Home · RIONNAG</title></svelte:head>

<h1>Welcome, {data.name}</h1>
{#if data.notice}<p class="notice ok" role="status">{data.notice}</p>{/if}

<div class="home">
	<section aria-labelledby="profiles">
		<h2 id="profiles">Your game profiles</h2>
		{#each data.games as game (game.key)}
			<article>
				<h3>{game.name}</h3>
				{#if game.profile}
					<p><strong>{game.profile.accountName}</strong> · {game.profile.bestRole}{game.profile.secondRole ? ` · ${game.profile.secondRole}` : ''}</p>
					{#if game.week.length}
						<p class="hint">{zoneLabel(game.profile.timeZone)}</p>
						<dl>
							{#each game.week as { day, ranges } (day)}
								<div><dt>{DAY_NAMES[day]}</dt><dd>{ranges.join(', ')}</dd></div>
							{/each}
						</dl>
					{/if}
					{#if game.missing.length}<p class="notice warn">Complete {game.missing.join(', ')} to finish your profile.</p>{/if}
					<a class="button secondary" href={resolve('/profile/[game]', { game: game.key })}>{game.missing.length ? 'Finish setup' : 'View profile'}</a>
				{:else if data.canSearch}
					<p>Choose your account, best role and usual hours. One profile works for all your {game.name} teams.</p>
					<a class="button" href={resolve('/profile/[game]', { game: game.key })}>Set up my profile</a>
				{:else}
					<p>Open your team’s website invite to get started. Your team manager can send you the link.</p>
				{/if}
			</article>
		{/each}
	</section>

	<section class="team-sheet" aria-labelledby="teams">
		<h2 id="teams">Your teams</h2>
		{#if data.teams.length}
			<ul>
				{#each data.teams as team (team.guildId)}
					<li><a href={resolve('/team/[guild]/scrims', { guild: team.guildId })}>{team.name} <span aria-hidden="true">→</span></a></li>
				{/each}
			</ul>
		{:else}
			<p>Your teams appear here after you accept a website invite.</p>
		{/if}
		<a href={resolve('/account')}>Manage account</a>
	</section>
</div>

<style>
	.home { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 2rem; margin-top: 1.5rem; }
	article, .team-sheet { border-top: 4px solid var(--selection); padding-top: 1rem; }
	article + article { margin-top: 1.5rem; }
	h3 { margin: 0 0 .5rem; }
	ul, dl { list-style: none; margin: .75rem 0 1rem; padding: 0; border-top: 1px solid var(--rule); }
	li, dl div { border-bottom: 1px solid var(--rule); }
	li a { display: flex; justify-content: space-between; gap: 1rem; align-items: center; min-height: 44px; font-weight: 700; overflow-wrap: anywhere; }
	dl div { display: grid; grid-template-columns: minmax(6rem, 1fr) 2fr; gap: .5rem; padding-block: .375rem; }
	dd { margin: 0; }
	@media (max-width: 720px) { .home { grid-template-columns: 1fr; } }
</style>
