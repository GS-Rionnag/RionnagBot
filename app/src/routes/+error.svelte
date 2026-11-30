<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<svelte:head><title>Something went wrong · RIONNAG eSports</title></svelte:head>

<section class="card error-sheet">
	<h1>{page.status === 404 ? 'Page not found' : page.status === 403 ? 'You don’t have access' : 'Something went wrong'}</h1>
	<p>{page.status === 404 ? 'Check the link or open your team’s website invite again.' : page.error?.message}</p>
	<p><a class="button" href={resolve('/')} data-sveltekit-reload>Back to Home</a></p>
</section>

<style>
	.error-sheet { max-width: 40rem; border-top: 4px solid var(--selection); }
</style>
