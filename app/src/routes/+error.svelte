<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<h1>{page.status}</h1>
<p>{page.error?.message}</p>
<p><a href={resolve('/')} data-sveltekit-reload>Back to the start page</a></p>
