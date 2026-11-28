<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>RIONNAG eSports</title></svelte:head>

<h1>RIONNAG eSports</h1>
{#if data.problem}
	<p role="alert">{data.problem}</p>
{/if}
<p>Log in with your Discord account to see your dashboard.</p>
<p><a class="button" href={resolve('/auth/login')} data-sveltekit-reload>Log in with Discord</a></p>

<style>
	.button {
		display: inline-block;
		padding: 0.75rem 1.25rem;
		border-radius: 0.5rem;
		color: white;
		background: #5865f2;
		font-weight: 600;
		text-decoration: none;
	}
</style>
