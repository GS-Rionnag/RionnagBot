<script lang="ts">
	import { resolve } from '$app/paths';
	import ProfileEditor from './ProfileEditor.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Your {data.game.name} profile · RIONNAG</title></svelte:head>

{#if data.canSearch || data.saved}
	{#key data.editorKey}
		<ProfileEditor {data} {form} />
	{/key}
{:else}
	<div class="reading">
		<h1>Open your team's website invite</h1>
		<p>Ask your team manager for the link. After joining, you can set up your {data.game.name} profile.</p>
		<a href={resolve('/dashboard')}>Back to Home</a>
	</div>
{/if}
