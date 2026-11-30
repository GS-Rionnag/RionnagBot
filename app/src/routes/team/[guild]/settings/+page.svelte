<script lang="ts">
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Filled in once from what is saved; after that the Manager's choice wins.
	let minimum = $state(untrack(() => data.range.min));
	let maximum = $state(untrack(() => data.range.max));
	let inviteField = $state<HTMLInputElement>();
	let copyNote = $state('');

	async function copyInvite() {
		try {
			await navigator.clipboard.writeText(data.inviteLink);
			copyNote = 'Invite copied.';
		} catch {
			inviteField?.focus();
			inviteField?.select();
			copyNote = 'Copy the selected invite link.';
		}
	}
</script>

<svelte:head><title>Settings · {data.team.name} · RIONNAG eSports</title></svelte:head>

<h1>{data.team.name} settings</h1>

{#if form?.message}
	<p class="notice bad" role="alert">{form.message}</p>
{:else if data.notice}
	<p class="notice ok" role="status">{data.notice}</p>
{/if}

<div class="settings">
<div class="team-controls">
<section class="card" aria-labelledby="invite">
	<h2 id="invite">Invite link</h2>
	<p class="hint">
		Anyone in your Discord server who opens this link joins the team as a Tryout.
	</p>
	<div class="invite-field">
		<input type="text" readonly value={data.inviteLink} aria-labelledby="invite" bind:this={inviteField} onfocus={(event) => event.currentTarget.select()} />
		<button type="button" class="button secondary small" onclick={copyInvite}>Copy</button>
	</div>
	<p class="hint" role="status">{copyNote}</p>
	<details>
		<summary>Replace invite</summary>
		<p class="hint">The current link will stop working. Share the replacement with anyone who still needs to join.</p>
		<form method="POST" action="?/invite" class="reset">
			<label><input type="checkbox" required /> Replace the invite for {data.team.name}</label>
			<button type="submit" class="button secondary small">Replace invite</button>
		</form>
	</details>
</section>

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

</div>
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
				<details class="remove">
					<summary>Remove <span class="visually-hidden">{member.name}</span></summary>
					<p class="hint">Remove {member.name} from {data.team.name}. Their profile stays saved.</p>
					<form method="POST" action="?/remove">
						<input type="hidden" name="member" value={member.discordId} />
						<button type="submit" class="button secondary small">Remove {member.name}</button>
					</form>
				</details>
			</li>
		{/each}
	</ul>
</section>
</div>

<style>
	.settings { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 2rem; }
	.invite-field { display: flex; gap: .5rem; }
	.invite-field input { min-width: 0; }
	summary { min-height: 44px; padding-block: .6rem; color: var(--brand); font-weight: 600; }
	.reset button { display: block; margin-top: .5rem; }
	.remove { flex-basis: 100%; }
	@media (max-width: 800px) { .settings { display: block; } }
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
