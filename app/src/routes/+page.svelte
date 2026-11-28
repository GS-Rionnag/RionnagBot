<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>RIONNAG eSports</title></svelte:head>

{#if data.view === 'about'}
	<section class="card hero">
		<h1>Scrims for Discord esports teams</h1>
		{#if data.problem}
			<p class="notice bad" role="alert">{data.problem}</p>
		{/if}
		<p>
			A free scrim platform for Marvel Rivals teams. Any Discord server can add the bot and
			become a team.
		</p>
		{#if data.returning}
			<a class="button login" href={resolve('/auth/login')} data-sveltekit-reload>
				Sign in with Discord
			</a>
		{/if}
	</section>

	<section class="card">
		<h2>How it works</h2>
		<ol>
			<li>A team adds the bot to its Discord server and runs <code>/setup</code>.</li>
			<li>Players join with their team's invite link and say when they can play.</li>
			<li>When six players fill a time, the team looks for another team to scrim.</li>
		</ol>
		<p>
			<a href="https://github.com/GS-Rionnag/RionnagBot" rel="external noreferrer">
				Source code on GitHub
			</a>
		</p>
	</section>
{:else}
	<section class="card hero">
		{#if data.view === 'bad_invite'}
			<h1>This invite link isn't valid.</h1>
			<p>Ask a team Manager for a new link.</p>
		{:else if data.view === 'sign_in'}
			<h1>Join your team</h1>
			<p class="notice bad" role="alert">{data.problem}</p>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="button login" href="{resolve('/auth/login')}?invite={data.code}" data-sveltekit-reload>
				Sign in with Discord
			</a>
		{:else}
			{#if data.view === 'join_server'}
				<h1>Join {data.server} on Discord first</h1>
				<p>Then come back here and try again.</p>
				{#if data.discordInvite}
					<p>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<a class="button login" href={data.discordInvite} rel="external noreferrer">
							Open the Discord invite
						</a>
					</p>
				{/if}
			{:else}
				<h1>Discord didn't answer</h1>
				<p>Please try again in a minute.</p>
			{/if}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="button secondary" href="{resolve('/')}?invite={data.code}" data-sveltekit-reload>
				Try again
			</a>
		{/if}
	</section>
{/if}

<style>
	.hero {
		text-align: center;
	}
	.login {
		width: 100%;
		max-width: 20rem;
		margin: 0.5rem 0 1rem;
		border-color: #5865f2;
		color: white;
		background: #5865f2;
	}
	.login:hover {
		border-color: #4752c4;
		background: #4752c4;
	}
	ol {
		padding-left: 1.25rem;
	}
	li {
		margin-bottom: 0.5rem;
	}
</style>
