<script lang="ts">
	import { resolve } from '$app/paths';
	import { DAY_NAMES } from '#lib/availability.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>My dashboard · RIONNAG eSports</title></svelte:head>

<h1>Hi, {data.name}</h1>
{#if data.notice}
	<p class="notice ok" role="status">{data.notice}</p>
{/if}

<section class="card" aria-labelledby="teams">
	<h2 id="teams">Your teams</h2>
	{#if data.teams.length}
		<ul>
			{#each data.teams as team (team.guildId)}
				<li class="team">
					<a href={resolve('/team/[guild]/scrims', { guild: team.guildId })}>{team.name}</a>
				</li>
			{/each}
		</ul>
	{:else}
		<p>You're not on a team yet. Open your team's invite link to join it.</p>
	{/if}
	<p><a href={resolve('/account')}>Leave a team or delete my account</a></p>
</section>

{#each data.games as game (game.key)}
	<section class="card" aria-labelledby="status-{game.key}">
		<h2 id="status-{game.key}">{game.name}</h2>
		<p>
			{game.profile
				? 'Keep your free times up to date.'
				: 'Set up your profile. It takes a few minutes, all on one page.'}
		</p>
		{#if game.missing.length}
			<p class="notice warn">Please update your profile. Missing: {game.missing.join(', ')}.</p>
		{/if}
		<a
			class="button"
			class:secondary={game.profile}
			href={resolve('/profile/[game]', { game: game.key })}
		>
			{game.profile ? 'Edit my profile' : 'Set up my profile'}
		</a>
	</section>
{/each}

{#each data.games as game (game.key)}
	{#if game.profile}
		{@const profile = game.profile}
		<section class="card" aria-labelledby="profile-{game.key}">
			<h2 id="profile-{game.key}">Your {game.name} profile</h2>
			<dl>
				<dt>Game account</dt>
				<dd>{profile.accountName} <span class="hint">ID {profile.accountUid}</span></dd>
				<dt>Main role</dt>
				<dd>{profile.bestRole}</dd>
				<dt>Second role</dt>
				<dd>{profile.secondRole ?? 'None'}</dd>
				{#each profile.answers as answer (answer.label)}
					<dt>{answer.label}</dt>
					<dd>{answer.value}</dd>
				{/each}
			</dl>
		</section>

		<section class="card" aria-labelledby="times-{game.key}">
			<h2 id="times-{game.key}">When you can play</h2>
			<p class="hint">Times in {zoneLabel(profile.timeZone)}</p>
			<ul>
				{#each DAY_NAMES as name, day (name)}
					{@const times = game.week.find((entry) => entry.day === day)}
					<li class:free={times}>
						<span class="day">{name}</span>
						<span>{times ? times.ranges.join(', ') : '—'}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/each}

<style>
	dl {
		display: grid;
		grid-template-columns: minmax(7rem, auto) 1fr;
		gap: 0.4rem 1rem;
		margin: 0;
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	dd .hint {
		font-weight: 400;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: 7rem 1fr;
		gap: 1rem;
		padding: 0.4rem 0;
		border-top: 1px solid var(--border);
		color: var(--muted);
	}
	li.team {
		display: block;
		font-weight: 600;
		color: var(--text);
	}
	li.free {
		color: var(--text);
		font-weight: 600;
	}
	.day {
		font-weight: 400;
	}
</style>
