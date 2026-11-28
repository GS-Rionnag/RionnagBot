<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>RIONNAG eSports</title></svelte:head>

<section class="card hero">
	<h1>Play with RIONNAG eSports</h1>
	<p>Sign up for the team, say when you can play, and check your status any time.</p>
	{#if data.problem}
		<p class="notice bad" role="alert">{data.problem}</p>
	{/if}
	<a class="button login" href={resolve('/auth/login')} data-sveltekit-reload>
		Log in with Discord
	</a>
	<p class="hint">
		You need to be in the RIONNAG eSports Discord server. We only see your Discord name and
		picture. Signing up is optional: you can chat in Discord without it.
	</p>
</section>

<section class="card">
	<h2>How signing up works</h2>
	<ol>
		<li><strong>Log in</strong> with your Discord account.</li>
		<li><strong>Fill in one page:</strong> your game account, your role and your free times.</li>
		<li><strong>A manager reviews it.</strong> The result shows on this site.</li>
	</ol>
</section>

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
		margin: 0;
		padding-left: 1.25rem;
	}
	li {
		margin-bottom: 0.5rem;
	}
</style>
