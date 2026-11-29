<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import MyScrims from '#lib/components/MyScrims.svelte';
	import TeamSessions from '#lib/components/TeamSessions.svelte';
	import { ROLE_LABELS, SCRIM_GAME, SCRIM_ROLES, scrimTime } from '#lib/scrims.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const here = $derived(resolve('/team/[guild]/scrims', { guild: data.team.guildId }));
	const dayLabel = (day: string) =>
		new Intl.DateTimeFormat('en-US', {
			timeZone: 'UTC',
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		}).format(new Date(day));
</script>

<svelte:head><title>Scrims · {data.team.name} · RIONNAG eSports</title></svelte:head>

<h1>{data.team.name} scrims</h1>
<p class="hint">Times in {zoneLabel(data.timeZone)}.</p>

{#if form?.message && !data.times.some(({ start }) => start === form.start)}
	<p class="notice bad" role="alert">{form.message}</p>
{/if}
{#if data.bookings.length}
	<MyScrims bookings={data.bookings} timeZone={data.timeZone} />
{/if}
{#if data.sessions && data.ready}
	<TeamSessions ready={data.ready} sessions={data.sessions} timeZone={data.timeZone} />
{/if}
{#if !data.canJoin}
	<p class="notice">
		<a href={resolve('/profile/[game]', { game: SCRIM_GAME })}>Add your game account</a>
		to your profile to join a scrim.
	</p>
{/if}

<div class="filters">
	<nav aria-label="Filter scrim times">
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a
			class="button small"
			class:secondary={data.showAll}
			aria-current={!data.showAll ? 'page' : undefined}
			href={here}>Fits me</a
		>
		<a
			class="button small"
			class:secondary={!data.showAll}
			aria-current={data.showAll ? 'page' : undefined}
			href={`${here}?view=all`}>All times</a
		>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</nav>
	{#if data.days.length > 1}
		<form method="GET" action={here} class="day">
			{#if data.showAll}<input type="hidden" name="view" value="all" />{/if}
			<label class="visually-hidden" for="scrim-day">Scrim date</label>
			<select id="scrim-day" name="day" value={data.selectedDay}>
				{#each data.days as day (day)}<option value={day}>{dayLabel(day)}</option>{/each}
			</select>
			<button class="button secondary small">Show date</button>
		</form>
	{/if}
</div>

{#if !data.times.length}
	<section class="card">
		{#if data.hasSchedule}
			<p>No upcoming two-hour times fit your weekly availability.</p>
		{:else}
			<p>
				<a href={resolve('/profile/[game]', { game: SCRIM_GAME })}>Set your weekly availability</a>
				to see times that fit you.
			</p>
		{/if}
	</section>
{/if}

{#each data.times as time (time.start)}
	<section class="card slot" id="slot-{time.start}" aria-labelledby="time-{time.start}">
		<h2 id="time-{time.start}">{scrimTime(time.start, data.timeZone)}</h2>
		<div class="team">
			<strong>Team {time.filled}/6</strong>
			{#if time.confirmed}<span class="state">Confirmed</span>
			{:else if time.ready}<span class="state">Full team</span>{/if}
		</div>
		<ul class="roles" aria-label="Roles filled">
			{#each SCRIM_ROLES as role (role)}
				<li>{ROLE_LABELS[role]} <strong>{time.counts[role]}/2</strong></li>
			{/each}
		</ul>
		{#if time.waiting}
			<p class="hint">
				{time.waiting}
				{time.waiting === 1 ? 'player' : 'players'} waiting for a role.
			</p>
		{/if}
		{#if time.opponents.length}
			<p class="adverts">
				<strong>
					{time.opponents.length} opponent {time.opponents.length === 1 ? 'advert' : 'adverts'}
				</strong>
			</p>
			<ul class="links">
				{#each time.opponents as advert (advert.messageId)}
					<li>
						<a href={advert.url} target="_blank" rel="external noreferrer">
							{advert.rankMinimum === advert.rankMaximum
								? advert.rankMinimum
								: `${advert.rankMinimum} – ${advert.rankMaximum}`}
						</a>
					</li>
				{/each}
			</ul>
		{:else if !time.confirmed}
			<p class="hint">No opponent adverts yet.</p>
		{/if}
		{#if form?.message && form.start === time.start}
			<p class="notice bad" role="alert">{form.message}</p>
		{/if}
		{#if !time.confirmed && (data.canJoin || time.joined)}
			<form method="POST" use:enhance class="join">
				<input type="hidden" name="start" value={time.start} />
				{#if time.joined}
					<strong>
						{time.myRole ? `You're in as ${ROLE_LABELS[time.myRole]}` : 'You’re waiting for a role'}
					</strong>
					<button class="button secondary small" name="intent" value="leave">Leave time</button>
				{:else}
					<button class="button small" name="intent" value="join">I'm in</button>
				{/if}
			</form>
		{/if}
	</section>
{/each}

<style>
	.filters,
	.filters nav,
	.day,
	.team,
	.join {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
	}
	.filters {
		justify-content: space-between;
		margin: 1rem 0;
	}
	.day select {
		width: auto;
		min-height: 2.5rem;
	}
	.slot {
		scroll-margin-top: 0.75rem;
	}
	.team {
		margin: 0.5rem 0;
	}
	.state {
		padding: 0.15rem 0.55rem;
		border-radius: 0.5rem;
		background: var(--ok-soft);
		color: var(--ok);
		font-size: 0.875rem;
	}
	.roles {
		display: flex;
		flex-wrap: wrap;
		list-style: none;
		padding: 0;
		margin: 0 0 0.65rem;
		gap: 0.35rem 0.55rem;
		font-size: 0.9rem;
	}
	.roles li {
		background: var(--sunken);
		padding: 0.15rem 0.55rem;
		border-radius: 0.35rem;
	}
	.adverts {
		margin-bottom: 0.15rem;
	}
	.links {
		margin: 0 0 0.75rem;
		padding-inline-start: 1.25rem;
	}
</style>
