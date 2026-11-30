<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>RIONNAG eSports</title></svelte:head>

{#if data.view === 'about'}
	<div class="landing">
		<section>
			{#if data.problem}<p class="notice bad" role="alert">{data.problem}</p>{/if}
			<h1>Practice matches for Marvel Rivals teams</h1>
			<p class="intro">Share your usual hours, find a lineup and join a practice match (scrim) with your Discord team.</p>
			{#if data.returning}
				<a class="button" href={resolve('/auth/login')} data-sveltekit-reload>Sign in with Discord</a>
			{:else}
				<p><strong>Ask your team manager for the website invite link.</strong></p>
			{/if}
		</section>
		<section class="example" aria-labelledby="example-heading">
			<p class="hint">Example practice time</p>
			<h2 id="example-heading">Sunday · 7–9 PM</h2>
			<dl>
				<div><dt>Vanguard</dt><dd>2 of 2</dd></div>
				<div><dt>Duelist</dt><dd>2 of 2</dd></div>
				<div><dt>Strategist</dt><dd>1 of 2 · Open seat</dd></div>
			</dl>
		</section>
	</div>
	<details class="getting-started">
		<summary>How teams get started</summary>
		<ol>
			<li>Add the bot to your Discord server and run <code>/setup</code>.</li>
			<li>Run <code>/team-invite</code> to get the website link privately, then share it with your players.</li>
			<li>Players add their usual hours and choose a practice to join. A Manager can confirm a full lineup.</li>
		</ol>
	</details>
	<p><a href="https://github.com/GS-Rionnag/RionnagBot" rel="external noreferrer">Source code on GitHub</a></p>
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
							Join {data.server} on Discord
						</a>
					</p>
				{:else}
					<p>Ask your team manager for the Discord server invite.</p>
				{/if}
			{:else}
				<h1>Discord didn't answer</h1>
				<p>Please try again in a minute.</p>
			{/if}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="button secondary" href="{resolve('/')}?invite={data.code}" data-sveltekit-reload>
				{data.view === 'join_server' ? 'Check membership again' : 'Try again'}
			</a>
		{/if}
	</section>
{/if}

<style>
	.landing { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); align-items: start; gap: clamp(1.5rem, 5vw, 4rem); margin: clamp(1rem, 6vw, 4rem) 0 2rem; }
	.landing h1 { font-size: clamp(3rem, 6vw, 5.5rem); margin-top: 0; text-wrap: pretty; }
	.intro { max-width: 37ch; font-size: 1.2em; }
	.example { border-top: 4px solid var(--selection); padding-top: 1rem; }
	.example h2 { font-size: clamp(2.5rem, 5vw, 4rem); line-height: 1; }
	dl { margin: 1rem 0; border-block: 1px solid var(--border); }
	dl div { display: flex; gap: 1rem; justify-content: space-between; padding: .5rem 0; border-bottom: 1px solid var(--rule); }
	dt { font-weight: 700; }
	dd { margin: 0; }
	.getting-started { max-width: 42rem; border-block: 1px solid var(--rule); margin: 1.5rem 0 1rem; }
	summary { min-height: 44px; padding-block: .5rem; font-weight: 700; }
	.hero { max-width: 42rem; }
	.hero .button { margin-bottom: .75rem; }
	@media (max-width: 768px) { .landing { grid-template-columns: 1fr; } }
	ol {
		padding-left: 1.25rem;
	}
	li {
		margin-bottom: 0.5rem;
	}
</style>
