<script lang="ts">
	import { resolve } from '$app/paths';
	import type { LayoutProps } from './$types';

	// Placeholder styling. The real site design is G3.
	let { data, children }: LayoutProps = $props();
</script>

<header>
	<a href={resolve('/')} class="brand">RIONNAG eSports</a>
	{#if data.user}
		<div class="account">
			{#if data.user.avatarUrl}
				<img src={data.user.avatarUrl} alt="" width="32" height="32" />
			{/if}
			<span>{data.user.displayName}</span>
			<form method="POST" action={resolve('/auth/logout')}>
				<button type="submit">Log out</button>
			</form>
		</div>
	{/if}
</header>

<main>
	{@render children()}
</main>

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, sans-serif;
		line-height: 1.5;
		color: #1c1a22;
		background: #f7f6fa;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		align-items: center;
		justify-content: space-between;
		padding: 0.75rem 1rem;
		color: white;
		background: #4b0082;
	}
	.brand {
		color: white;
		font-weight: 700;
		text-decoration: none;
	}
	.account {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	img {
		border-radius: 50%;
	}
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1rem;
	}
</style>
