<script lang="ts">
	import { ROLE_LABELS, scrimTime, type ScrimRole } from '#lib/scrims.ts';

	type Session = {
		id: number;
		startsAt: number;
		endsAt: number;
		/** Fewer than six players are still in. */
		short: boolean;
		players: { displayName: string; role: ScrimRole; status: 'playing' | 'withdrawn' }[];
	};

	let { sessions, timeZone }: { sessions: Session[]; timeZone: string } = $props();
</script>

<section class="card" aria-labelledby="team-scrims">
	<h2 id="team-scrims">Confirmed scrims</h2>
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
		</article>
	{/each}
</section>

<style>
	article {
		padding: 0.65rem 0;
		border-top: 1px solid var(--border);
	}
	ul {
		margin: 0.35rem 0 0;
		padding-inline-start: 1.25rem;
	}
	.out {
		color: var(--muted);
	}
</style>
