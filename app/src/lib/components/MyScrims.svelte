<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { ROLE_LABELS, scrimTime, type ScrimRole } from '#lib/scrims.ts';

	type Booking = {
		id: number;
		startsAt: number;
		endsAt: number;
		status: 'confirmed' | 'cancelled';
		playerStatus: 'playing' | 'withdrawn';
		role: ScrimRole;
	};

	let { bookings, timeZone, onScrims = false }: {
		bookings: Booking[];
		timeZone: string;
		onScrims?: boolean;
	} = $props();
</script>

<section class="card" aria-labelledby="my-scrims">
	<h2 id="my-scrims">Your scrims</h2>
	{#if bookings.length}
		<ul>
			{#each bookings as booking (booking.id)}
				<li>
					<div>
						<strong>{scrimTime(booking.startsAt, timeZone, booking.endsAt)}</strong>
						<span>
							{#if booking.status === 'cancelled'}Cancelled
							{:else if booking.playerStatus === 'withdrawn'}You withdrew
							{:else}Confirmed · {ROLE_LABELS[booking.role]}{/if}
						</span>
					</div>
					{#if onScrims && booking.status === 'confirmed' && booking.playerStatus === 'playing'}
						<form method="POST" use:enhance>
							<input type="hidden" name="session" value={booking.id} />
							<button class="button secondary small" name="intent" value="withdraw">Can't make it</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	{:else if onScrims}
		<p class="hint">You have no confirmed scrims.</p>
	{/if}
	{#if !onScrims}
		<a class="button secondary" href={resolve('/scrims')}>Open Scrims</a>
	{/if}
</section>

<style>
	ul { margin: 0 0 0.75rem; padding: 0; list-style: none; }
	li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		align-items: center;
		padding: 0.65rem 0;
		border-top: 1px solid var(--border);
	}
	span { display: block; color: var(--muted); }
</style>
