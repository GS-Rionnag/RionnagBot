<script lang="ts">
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Filled in once from what is saved; after that the Manager's choice wins.
	let minimum = $state(untrack(() => data.range.min));
	let maximum = $state(untrack(() => data.range.max));
</script>

<svelte:head><title>Settings · {data.team.name} · RIONNAG eSports</title></svelte:head>

<h1>{data.team.name} settings</h1>

{#if form?.message}
	<p class="notice bad" role="alert">{form.message}</p>
{:else if data.notice}
	<p class="notice ok" role="status">{data.notice}</p>
{/if}

<section class="card" aria-labelledby="range">
	<h2 id="range">Rank range</h2>
	<p class="hint">The ranks your team looks to scrim against.</p>
	<form method="POST" action="?/range" class="range">
		<label>
			Lowest
			<select name="min" bind:value={minimum}>
				{#each data.ranks as rank (rank)}
					<option value={rank}>{rank}</option>
				{/each}
			</select>
		</label>
		<label>
			Highest
			<select name="max" bind:value={maximum}>
				{#each data.ranks as rank (rank)}
					<option value={rank}>{rank}</option>
				{/each}
			</select>
		</label>
		<button type="submit" class="button">Save range</button>
	</form>
</section>

<section class="card" aria-labelledby="invite">
	<h2 id="invite">Invite link</h2>
	<p class="hint">
		Anyone in your Discord server who opens this link joins the team as a Tryout.
	</p>
	<input type="text" readonly value={data.inviteLink} aria-labelledby="invite" />
	<form method="POST" action="?/invite" class="reset">
		<button type="submit" class="button secondary small">Make a new link</button>
	</form>
</section>

<section class="card" aria-labelledby="roster">
	<h2 id="roster">Roster</h2>
	<ul>
		{#each data.members as member (member.discordId)}
			<li>
				<div class="who">
					{#if member.avatarUrl}
						<img src={member.avatarUrl} alt="" width="32" height="32" />
					{/if}
					<div>
						<strong>{member.name}</strong>{member.discordId === data.me ? ' (you)' : ''}
						<div class="hint">{member.account ?? 'No profile yet'}</div>
					</div>
				</div>
				<form method="POST" action="?/tier" class="tier">
					<input type="hidden" name="member" value={member.discordId} />
					<select name="tier" aria-label="Tier of {member.name}">
						{#each data.tiers as tier (tier.value)}
							<option value={tier.value} selected={tier.value === member.tier}>
								{tier.label}
							</option>
						{/each}
					</select>
					<button type="submit" class="button small">Save</button>
				</form>
				<form method="POST" action="?/remove">
					<input type="hidden" name="member" value={member.discordId} />
					<button type="submit" class="button secondary small">Remove</button>
				</form>
			</li>
		{/each}
	</ul>
</section>

<style>
	.range {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: end;
	}
	.range label {
		flex: 1;
		min-width: 10rem;
		font-weight: 600;
	}
	.reset {
		margin-top: 0.75rem;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: center;
		padding: 0.75rem 0;
		border-top: 1px solid var(--border);
	}
	.who {
		display: flex;
		flex: 1;
		gap: 0.6rem;
		align-items: center;
		min-width: 12rem;
		overflow-wrap: anywhere;
	}
	.tier {
		display: flex;
		gap: 0.5rem;
	}
	.tier select {
		width: auto;
		min-height: 2.5rem;
	}
	img {
		border-radius: 50%;
	}
</style>
