<script lang="ts">
	import { enhance } from '$app/forms';
	import { ROLE_LABELS, scrimTime, type ScrimRole } from '#lib/scrims.ts';

	type Seat = { displayName: string; role: ScrimRole };
	type Ready = {
		start: number;
		lineupKey: string;
		players: Seat[];
		/** The site owner has paused this team's advert and outreach. */
		paused: boolean;
		advertNumber: number | null;
		/** An opponent has been asked about this time. */
		asked: boolean;
	};
	type Session = {
		id: number;
		startsAt: number;
		endsAt: number;
		/** Fewer than six players are still in. */
		short: boolean;
		players: (Seat & { status: 'playing' | 'withdrawn' })[];
	};

	let { ready, sessions, timeZone }: { ready: Ready[]; sessions: Session[]; timeZone: string } =
		$props();
</script>

<section class="card" aria-labelledby="team-scrims">
	<h2 id="team-scrims">Manage scrims</h2>

	<h3>Full times</h3>
	{#if !ready.length}
		<p class="hint">No full times are waiting.</p>
	{/if}
	{#each ready as time (time.start)}
		<article>
			<strong>{scrimTime(time.start, timeZone)}</strong>
			<p class="hint">
				{#if time.paused}The advert and outreach are paused for this team.
				{:else if time.asked}We asked an opponent about this time. Watch #scrim-requests.
				{:else if time.advertNumber}On the scrim advert as #{time.advertNumber}.
				{:else}Not on the scrim advert right now.{/if}
			</p>
			<ul>
				{#each time.players as player, index (index)}
					<li>{player.displayName} · {ROLE_LABELS[player.role]}</li>
				{/each}
			</ul>
			<form method="POST" use:enhance>
				<input type="hidden" name="start" value={time.start} />
				<input type="hidden" name="lineup" value={time.lineupKey} />
				<button class="button small" name="intent" value="confirm">Confirm scrim</button>
			</form>
		</article>
	{/each}

	<h3>Confirmed scrims</h3>
	{#if !sessions.length}
		<p class="hint">No confirmed scrims yet.</p>
	{/if}
	{#each sessions as session (session.id)}
		<article>
			<strong>{scrimTime(session.startsAt, timeZone, session.endsAt)}</strong>
			{#if session.short}
				<p class="notice bad" role="status">
					This scrim is short a player. Find a replacement or cancel it.
				</p>
			{/if}
			<ul>
				{#each session.players as player, index (index)}
					<li class:out={player.status === 'withdrawn'}>
						{player.displayName} · {ROLE_LABELS[player.role]}
						{#if player.status === 'withdrawn'}<em>Withdrew</em>{/if}
					</li>
				{/each}
			</ul>
			<form method="POST" use:enhance>
				<input type="hidden" name="start" value={session.startsAt} />
				<label>
					<input type="checkbox" name="confirm" value="yes" /> Yes, cancel this scrim
				</label>
				<button class="button secondary small" name="intent" value="cancel">Cancel scrim</button>
			</form>
		</article>
	{/each}
</section>

<style>
	h3 {
		margin: 0.75rem 0 0.25rem;
		font-size: 1.05rem;
	}
	article {
		padding: 0.65rem 0;
		border-top: 1px solid var(--border);
	}
	ul {
		margin: 0.35rem 0 0.65rem;
		padding-inline-start: 1.25rem;
	}
	form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
	}
	.out {
		color: var(--muted);
	}
</style>
