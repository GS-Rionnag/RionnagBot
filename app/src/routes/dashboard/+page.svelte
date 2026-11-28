<script lang="ts">
	import { resolve } from '$app/paths';
	import { DAY_NAMES } from '#lib/availability.ts';
	import MyScrims from '#lib/components/MyScrims.svelte';
	import { SCRIM_GAME } from '#lib/scrims.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const STATUS = {
		none: {
			badge: 'Not signed up',
			text: 'Sign up to join the team. It takes a few minutes, all on one page.',
			action: 'Sign up'
		},
		pending: {
			badge: 'Waiting for review',
			text: 'Your application was sent. A manager will review it in Discord. You can still change it.',
			action: 'Edit my application'
		},
		accepted: {
			badge: 'Accepted',
			text: "You're on the team! Keep your free times up to date.",
			action: 'Edit my profile'
		},
		rejected: {
			badge: 'Not accepted',
			text: "Your application wasn't accepted this time. You can update it and apply again.",
			action: 'Update and apply again'
		}
	};
</script>

<svelte:head><title>My dashboard · RIONNAG eSports</title></svelte:head>

<h1>Hi, {data.name}</h1>
{#if data.notice}
	<p class="notice ok" role="status">{data.notice}</p>
{/if}

{#each data.games as game (game.key)}
	{@const status = STATUS[game.status]}
	<section class="card" aria-labelledby="status-{game.key}">
		<div class="title">
			<h2 id="status-{game.key}">{game.name}</h2>
			<span class="badge {game.status}">{status.badge}</span>
		</div>
		<p>{status.text}</p>
		{#if game.missing.length}
			<p class="notice warn">Please update your profile. Missing: {game.missing.join(', ')}.</p>
		{/if}
		<a
			class="button"
			class:secondary={game.status === 'accepted' || game.status === 'pending'}
			href={resolve('/profile/[game]', { game: game.key })}
		>
			{status.action}
		</a>
	</section>
{/each}

<MyScrims bookings={data.bookings} timeZone={data.games.find((game) => game.key === SCRIM_GAME)?.profile?.timeZone ?? 'UTC'} />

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
	.title {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 0.5rem;
	}
	.title h2 {
		margin: 0;
	}
	.badge {
		padding: 0.2rem 0.75rem;
		border-radius: 999px;
		font-size: 0.9rem;
		font-weight: 650;
		background: var(--sunken);
	}
	.badge.pending {
		color: var(--warn);
		background: var(--warn-soft);
	}
	.badge.accepted {
		color: var(--ok);
		background: var(--ok-soft);
	}
	.badge.rejected {
		color: var(--bad);
		background: var(--bad-soft);
	}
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
	li.free {
		color: var(--text);
		font-weight: 600;
	}
	.day {
		font-weight: 400;
	}
</style>
