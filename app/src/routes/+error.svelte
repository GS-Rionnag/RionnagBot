<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<svelte:head><title>Something went wrong · RIONNAG eSports</title></svelte:head>

<section class="card">
	<h1>{page.status === 404 ? 'Page not found' : 'Something went wrong'}</h1>
	<p>{page.status === 404 ? "That page doesn't exist." : page.error?.message}</p>
	<p><a class="button" href={resolve('/')} data-sveltekit-reload>Back to the start page</a></p>
</section>
