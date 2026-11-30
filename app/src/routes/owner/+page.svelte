<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Teams · RIONNAG eSports</title></svelte:head>

<h1>Platform teams</h1>
<p class="hint">
	A blocked team is taken off the scrim advert and no opponents are asked for it until you unblock
	it.
</p>
{#if form?.message}<p class="notice bad" role="alert">{form.message}</p>{/if}
{#if !data.teams.length}
	<p class="hint">No server has set up a team yet.</p>
{/if}
{#each data.teams as team (team.guildId)}
	<section class="card" aria-labelledby="team-{team.guildId}">
		<h2 id="team-{team.guildId}">{team.name}</h2>
		<p>
			{team.rankMin} to {team.rankMax} · {team.members}
			{team.members === 1 ? 'member' : 'members'} · {team.listed} on the advert
		</p>
		<p class="hint">Server {team.guildId} · {team.present ? 'Bot connected' : 'Bot absent'}</p>
		{#if !team.present}<p class="notice">The bot is no longer in this server.</p>{/if}
		{#if team.blocked}<p class="notice bad">Blocked</p>{/if}
		<form method="POST" action={team.blocked ? '?/unblock' : '?/block'} use:enhance>
			<input type="hidden" name="guild" value={team.guildId} />
			<button class="button small" class:secondary={!team.blocked}>
				{team.blocked ? 'Unblock' : 'Block'} {team.name}
			</button>
		</form>
	</section>
{/each}
