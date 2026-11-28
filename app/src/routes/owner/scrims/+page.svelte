<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { SCRIM_ROLES, ROLE_LABELS, scrimTime, type Opponent } from '#lib/scrims.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const range = ({ rankMinimum, rankMaximum }: Opponent) =>
		rankMinimum === rankMaximum ? rankMinimum : `${rankMinimum} – ${rankMaximum}`;
	const statusText = {
		queued: 'Advert queued',
		sending: 'Advert claimed for delivery',
		sent: 'Advert sent',
		uncertain: 'Advert delivery unconfirmed',
		failed: 'Advert failed',
		cancelled: 'Advert cancelled before sending',
		delete_pending: 'Advert deletion pending',
		deleted: 'Advert deleted'
	};
</script>

<svelte:head><title>Owner dashboard · RIONNAG eSports</title></svelte:head>

<a href={resolve('/scrims')}>Back to Scrims</a>
<h1>Owner dashboard</h1>
<p class="hint">Times in {zoneLabel(data.timeZone)}.</p>

{#if form?.message && !data.ready.some(({ start }) => start === form.start) &&
	!data.bookings.some(({ id }) => id === form.session)}
	<p class="notice bad" role="alert">{form.message}</p>
{/if}

<h2>Ready to confirm</h2>
{#if !data.ready.length}<p class="hint">No times have a full lineup yet.</p>{/if}
{#each data.ready as time (time.start)}
	<section class="card" aria-labelledby="ready-{time.start}">
		<h3 id="ready-{time.start}">{scrimTime(time.start, data.timeZone)}</h3>
		<dl>
			{#each SCRIM_ROLES as role (role)}
				<dt>{ROLE_LABELS[role]}</dt>
				<dd>{time.players.filter((player) => player.role === role).map(({ displayName }) => displayName).join(', ')}</dd>
			{/each}
		</dl>
		{#if form?.message && form.start === time.start}
			<p class="notice bad" role="alert">{form.message}</p>
		{/if}
		<form method="POST" use:enhance>
			<input type="hidden" name="start" value={time.start} />
			<input type="hidden" name="lineup" value={time.lineupKey} />
			{#if time.opponents.length}
				<fieldset>
					<legend>Confirm after the opponent agrees in Discord</legend>
					{#each time.opponents as advert (advert.messageId)}
						<div class="opponent">
							<label><input required type="radio" name="opponent" value={advert.messageId}
								checked={time.opponents.length === 1} /> {range(advert)}</label>
							<a href={advert.url} target="_blank" rel="external noreferrer">Open advert</a>
						</div>
					{/each}
				</fieldset>
				<button class="button" name="intent" value="confirm">Confirm scrim</button>
			{:else}
				<p>No opponent adverts yet. Confirm the team and queue an anonymous advert.</p>
				<div class="ranks">
					<label>Minimum rank
						<select name="minimum">
							<option value="">No rank</option>
							{#each data.ranks as rank (rank)}<option value={rank}>{rank}</option>{/each}
						</select>
					</label>
					<label>Maximum rank
						<select name="maximum">
							<option value="">No rank</option>
							{#each data.ranks as rank (rank)}<option value={rank}>{rank}</option>{/each}
						</select>
					</label>
				</div>
				<button class="button" name="intent" value="advert">Confirm and queue advert</button>
			{/if}
		</form>
	</section>
{/each}

<h2 id="bookings">Bookings</h2>
{#if !data.bookings.length}<p class="hint">No upcoming bookings.</p>{/if}
{#each data.bookings as booking (booking.id)}
	{@const playing = booking.players.filter(({ status }) => status === 'playing')}
	{@const advertClaimed = booking.advertMayBePosted || (form?.session === booking.id && form.advertClaimed)}
	<section class="card" aria-labelledby="booking-{booking.id}">
		<h3 id="booking-{booking.id}">{scrimTime(booking.startsAt, data.timeZone, booking.endsAt)}</h3>
		<p>
			<strong>{booking.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}</strong>
			{#if booking.advertStatus} · {statusText[booking.advertStatus]}{/if}
			{#if booking.opponentUrl} · <a href={booking.opponentUrl} target="_blank" rel="external noreferrer">Opponent advert</a>{/if}
		</p>
		{#if booking.status === 'confirmed' && playing.length < 6}
			<p class="notice warn" role="status">The lineup is short. {playing.length}/6 players remain.</p>
		{/if}
		{#if booking.status === 'cancelled' && booking.advertMayBePosted}
			<p class="notice warn">
				{#if booking.advertUrl}
					<a href={booking.advertUrl} target="_blank" rel="external noreferrer">Open the posted advert</a>
					and delete it in Discord if it is still up.
				{:else if booking.advertMessageId}
					Delete message {booking.advertMessageId} in Discord channel {booking.advertChannelId} if it is still up.
				{:else if booking.advertDestination}
					<a href={booking.advertDestination} target="_blank" rel="external noreferrer">Check the advert channel</a>
					and delete the advert if it appears.
				{:else}
					Check the advert destination in Discord and delete the advert if it appears.
				{/if}
			</p>
		{/if}
		<dl>
			{#each SCRIM_ROLES as role (role)}
				<dt>{ROLE_LABELS[role]}</dt>
				<dd>{playing.filter((player) => player.role === role).map(({ displayName }) => displayName).join(', ') || 'Open'}</dd>
			{/each}
			{#if playing.length < booking.players.length}
				<dt>Withdrew</dt>
				<dd>{booking.players.filter(({ status }) => status === 'withdrawn').map(({ displayName }) => displayName).join(', ')}</dd>
			{/if}
		</dl>
		{#if form?.message && form.session === booking.id}<p class="notice bad" role="alert">{form.message}</p>{/if}
		{#if booking.status === 'confirmed'}
			<details open={form?.session === booking.id}>
				<summary>Cancel scrim</summary>
				<form method="POST" use:enhance class="cancel">
					<input type="hidden" name="session" value={booking.id} />
					<label><input type="checkbox" name="confirm" value="cancel" required /> Cancel this booking</label>
					{#if advertClaimed}
						<label>
							<input type="checkbox" name="advert" value="acknowledged" required />
							Delivery has been claimed. I’ll check Discord and delete the advert if it posts.
						</label>
					{/if}
					<button class="button secondary small" name="intent" value="cancel">Confirm cancellation</button>
				</form>
			</details>
		{/if}
	</section>
{/each}

<style>
	h3 { font-size: 1.08rem; margin: 0 0 0.65rem; }
	dl {
		display: grid;
		grid-template-columns: minmax(6.25rem, auto) 1fr;
		gap: 0.4rem 0.75rem;
		margin: 0 0 1rem;
	}
	dt { color: var(--muted); }
	dd { margin: 0; overflow-wrap: anywhere; }
	fieldset {
		margin: 0 0 0.85rem;
		padding: 0.35rem 0.75rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
	}
	legend { font-weight: 650; }
	.opponent, .cancel {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.85rem;
		align-items: center;
		padding-block: 0.25rem;
	}
	.ranks {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
		gap: 0.5rem 0.75rem;
		margin: 0 0 0.75rem;
	}
	.ranks select { display: block; margin-top: 0.2rem; }
	summary { cursor: pointer; color: var(--brand); }
	.cancel { padding-top: 0.75rem; }
</style>
