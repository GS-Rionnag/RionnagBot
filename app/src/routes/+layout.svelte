<script lang="ts">
	import { resolve } from '$app/paths';
	import '../app.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<header>
	<div class="inner">
		<a href={resolve('/')} class="brand">
			<span class="mark" aria-hidden="true">✦</span> RIONNAG eSports
		</a>
		{#if data.user}
			<div class="account">
				{#if data.user.avatarUrl}
					<img src={data.user.avatarUrl} alt="" width="32" height="32" />
				{/if}
				<span class="name">{data.user.displayName}</span>
				<form method="POST" action={resolve('/auth/logout')}>
					<button type="submit">Log out</button>
				</form>
			</div>
		{/if}
	</div>
</header>

<main>
	{@render children()}
</main>

<footer>If you leave the RIONNAG Discord server, your sign-up on this site is deleted.</footer>

<style>
	header {
		color: white;
		background: var(--header);
	}
	.inner {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		justify-content: space-between;
		max-width: 44rem;
		min-height: 3.5rem;
		margin: 0 auto;
		padding: 0.5rem 1rem;
	}
	.brand {
		font-weight: 750;
		white-space: nowrap;
		color: white;
		text-decoration: none;
	}
	.mark {
		color: #c4b5fd;
	}
	.account {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		min-width: 0;
	}
	.name {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	img {
		border-radius: 50%;
	}
	button {
		min-height: 2.25rem;
		padding: 0.25rem 0.75rem;
		border: 1px solid rgb(255 255 255 / 45%);
		border-radius: 0.5rem;
		font: inherit;
		font-size: 0.9rem;
		white-space: nowrap;
		color: white;
		background: transparent;
		cursor: pointer;
	}
	main {
		max-width: 44rem;
		margin: 0 auto;
		padding: 1rem 0.75rem 2rem;
	}
	footer {
		max-width: 44rem;
		margin: 0 auto;
		padding: 0 0.75rem 2rem;
		font-size: 0.85rem;
		text-align: center;
		color: var(--muted);
	}
	/* On narrow phones the picture is enough to show who is logged in. */
	@media (max-width: 28rem) {
		.name {
			display: none;
		}
	}
</style>
