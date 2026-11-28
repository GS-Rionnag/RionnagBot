<script lang="ts">
	import { resolve } from '$app/paths';
	import DeleteAccount from '#lib/components/DeleteAccount.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>My account · RIONNAG eSports</title></svelte:head>

<p><a href={resolve('/dashboard')}>← Back to my dashboard</a></p>
<h1>My account</h1>

{#if form?.message}
	<p class="notice bad" role="alert">{form.message}</p>
{:else if data.left}
	<p class="notice ok" role="status">You left the team. Your profile is still saved.</p>
{/if}

<section class="card" aria-labelledby="teams">
	<h2 id="teams">My teams</h2>
	{#if data.teams.length}
		<ul>
			{#each data.teams as team (team.guildId)}
				<li>
					<div class="team">
						<strong>{team.name}</strong>
						<div class="hint">
							{team.tier}{team.active ? '' : ' · the bot is no longer in this server'}
						</div>
						{#if team.onlyManager && team.active}
							<div class="hint">
								You're the only Manager. Make someone else a Manager before leaving.
							</div>
						{/if}
					</div>
					<form method="POST" action="?/leave">
						<input type="hidden" name="guild" value={team.guildId} />
						<button type="submit" class="button secondary small">Leave team</button>
					</form>
				</li>
			{/each}
		</ul>
		<p class="hint">Leaving keeps your profile. To come back, use the team's invite link.</p>
	{:else}
		<p>You're not on a team.</p>
	{/if}
</section>

<DeleteAccount />

<style>
	ul {
		margin: 0 0 0.75rem;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: center;
		justify-content: space-between;
		padding: 0.75rem 0;
		border-top: 1px solid var(--border);
	}
	.team {
		overflow-wrap: anywhere;
	}
</style>
