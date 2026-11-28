<script lang="ts">
	import { resolve } from '$app/paths';
	import { SCRIM_GAME } from '#lib/scrims.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Scrims · {data.team.name} · RIONNAG eSports</title></svelte:head>

<h1>{data.team.name} scrims</h1>
<section class="card">
	<p>Scrim times are coming soon.</p>
	<p>
		Meanwhile,
		<a href={resolve('/profile/[game]', { game: SCRIM_GAME })}>fill in your profile</a>
		so your team knows when you can play.
	</p>
</section>
