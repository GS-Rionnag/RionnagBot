<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Dashboard · RIONNAG eSports</title></svelte:head>

<h1>Welcome, {data.name}</h1>
<p>Your profile and scrims will appear here soon.</p>
