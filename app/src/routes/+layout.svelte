<script lang="ts">
	import { resolve } from '$app/paths';
	import '../app.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<header>
	<div class="inner">
		<a href={resolve('/')} class="brand">
			<span class="mark" aria-hidden="true">✦</span> RIONNAG eSports
		</a>
		{#if data.user}
			{#if data.teams.length}
				<!-- Rebuilt when the team changes, which also closes the list. -->
				{#key data.currentTeam?.guildId}
					<details class="switcher">
						<summary>{data.currentTeam?.name ?? 'My teams'}</summary>
						<ul>
							{#each data.teams as team (team.guildId)}
								<li>
									<a
										href={resolve('/team/[guild]/scrims', { guild: team.guildId })}
										aria-current={team.guildId === data.currentTeam?.guildId ? 'true' : undefined}
									>
										{team.name}
									</a>
								</li>
							{/each}
						</ul>
					</details>
				{/key}
			{/if}
			<div class="account">
				{#if data.owner}<a href={resolve('/owner')} class="owner">Owner</a>{/if}
				<a href={resolve('/dashboard')} class="me" title="My dashboard">
					{#if data.user.avatarUrl}
						<img src={data.user.avatarUrl} alt="" width="32" height="32" />
					{/if}
					<span class="name">{data.user.displayName}</span>
				</a>
				<form method="POST" action={resolve('/auth/logout')}>
					<button type="submit">Log out</button>
				</form>
			</div>
		{/if}
	</div>
</header>

<main>
	{@render children()}
</main>

<style>
	header {
		color: white;
		background: var(--header);
	}
	.inner {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		justify-content: space-between;
		max-width: 44rem;
		min-height: 3.5rem;
		margin: 0 auto;
		padding: 0.5rem 1rem;
	}
	.brand {
		font-weight: 750;
		white-space: nowrap;
		color: white;
		text-decoration: none;
	}
	.mark {
		color: #c4b5fd;
	}
	.switcher {
		position: relative;
		min-width: 0;
		margin-right: auto;
	}
	summary {
		max-width: 14rem;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		cursor: pointer;
	}
	.switcher ul {
		position: absolute;
		z-index: 10;
		min-width: 12rem;
		max-width: 18rem;
		margin: 0.5rem 0 0;
		padding: 0.25rem;
		border: 1px solid var(--border);
		border-radius: 0.5rem;
		list-style: none;
		background: var(--surface);
	}
	.switcher a {
		display: block;
		padding: 0.5rem 0.75rem;
		overflow-wrap: anywhere;
	}
	.switcher a[aria-current] {
		font-weight: 700;
	}
	.account {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		min-width: 0;
	}
	.me {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		min-width: 0;
		color: white;
		text-decoration: none;
	}
	.name {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.owner {
		color: white;
	}
	img {
		border-radius: 50%;
	}
	button {
		min-height: 2.25rem;
		padding: 0.25rem 0.75rem;
		border: 1px solid rgb(255 255 255 / 45%);
		border-radius: 0.5rem;
		font: inherit;
		font-size: 0.9rem;
		white-space: nowrap;
		color: white;
		background: transparent;
		cursor: pointer;
	}
	main {
		max-width: 44rem;
		margin: 0 auto;
		padding: 1rem 0.75rem 2rem;
	}
	/* On narrow phones the picture is enough to show who is logged in. */
	@media (max-width: 28rem) {
		.name {
			display: none;
		}
		summary {
			max-width: 7rem;
		}
	}
</style>
