<script lang="ts">
	/** Type an in-game name, search, and pick your own account from the results. */
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';

	interface Result {
		uid: string;
		name: string;
		token: string;
	}

	let {
		saved,
		value = $bindable(''),
		name = $bindable(''),
		onpick,
		retry = 0
	}: { saved: { uid: string; name: string } | null; value?: string; name?: string; onpick?: () => void; retry?: number } = $props();

	let picked = $state<Result | null>(null);
	let changing = $state(untrack(() => !saved));
	let query = $state(untrack(() => saved?.name ?? ''));
	let results = $state<Result[] | null>(null);
	let searched = $state('');
	let problem = $state('');
	let searching = $state(false);
	let handledRetry = $state(0);

	const needsNewPick = $derived(retry !== handledRetry);
	const chosen = $derived(changing || needsNewPick ? null : (picked ?? saved));
	// "keep" tells the server to leave the saved account as it is.
	const field = $derived(picked ? picked.token : saved ? 'keep' : '');

	async function search() {
		const username = query.trim();
		problem = username ? '' : 'Type your in-game name first.';
		if (!username || searching) return;
		searching = true;
		results = null;
		try {
			const response = await fetch(resolve('/api/rivals-search'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ username })
			});
			const body = await response.json();
			if (response.ok) {
				results = body.players;
				searched = username;
			} else {
				problem = body.message ?? 'The search failed. Please try again.';
			}
		} catch {
			problem = 'Could not reach the website. Check your connection and try again.';
		} finally {
			searching = false;
		}
	}

	function pick(result: Result) {
		picked = result;
		handledRetry = retry;
		changing = false;
		results = null;
		value = result.token;
		name = result.name;
		onpick?.();
	}

	function change() {
		changing = true;
	}

	function keepSaved() {
		if (!saved) return;
		picked = null;
		value = 'keep';
		name = saved.name;
		handledRetry = retry;
		changing = false;
	}
</script>

<input type="hidden" name="account" value={field} />

{#if chosen}
	<div class="chosen">
		<span class="tick" aria-hidden="true">✓</span>
		<span class="who">
			<strong>{chosen.name}</strong>
			<small>ID {chosen.uid}</small>
		</span>
		<button type="button" class="button secondary small" onclick={change}>Change</button>
	</div>
{:else}
	<label for="account-name">In-game name</label>
	<div class="search">
		<input
			id="account-name"
			type="search"
			maxlength="64"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			enterkeyhint="search"
			bind:value={query}
			onkeydown={(event) => {
				// Enter searches; it must not send the whole form.
				if (event.key !== 'Enter') return;
				event.preventDefault();
				void search();
			}}
		/>
		<button type="button" class="button" onclick={search} disabled={searching}>
			{searching ? 'Searching…' : 'Search'}
		</button>
	</div>
	{#if picked && !needsNewPick}
		<button type="button" class="link" onclick={() => (changing = false)}>
			Keep this selection ({picked.name})
		</button>
	{/if}
	{#if saved}
		<button type="button" class="link" onclick={keepSaved}>Keep saved account ({saved.name})</button>
	{/if}
{/if}

<div class="outcome" aria-live="polite">
	{#if searching}
		<p class="hint">Searching for {query.trim()}…</p>
	{/if}
	{#if problem && !chosen}
		<p class="field-error">{problem}</p>
	{/if}
	{#if results && !chosen}
		{#if results.length}
			<p class="hint">Pick your account:</p>
			<ul>
				{#each results as result (result.uid)}
					<li>
						<button type="button" aria-label="Use {result.name}, ID {result.uid}" onclick={() => pick(result)}>
							<span class="who">
								<strong>{result.name}</strong>
								<small>ID {result.uid}</small>
							</span>
							<span class="use" aria-hidden="true">This is me</span>
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="notice warn">
				No accounts found for “{searched}”. Check the spelling, or try part of your name.
			</p>
		{/if}
	{/if}
</div>

<style>
	.outcome > * {
		margin-top: 0.75rem;
		margin-bottom: 0;
	}
	.outcome ul {
		margin-top: 0.5rem;
	}
	label {
		display: block;
		margin-bottom: 0.25rem;
		font-weight: 600;
	}
	.search {
		display: flex;
		gap: 0.5rem;
	}
	.search input {
		flex: 1;
		min-width: 0;
	}
	.chosen,
	li button {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		width: 100%;
		min-height: 3.5rem;
		padding: 0.6rem 0.9rem;
		border: 2px solid var(--border);
		border-radius: 0.6rem;
	}
	.chosen {
		border-color: var(--brand);
		background: var(--brand-soft);
	}
	.tick {
		font-size: 1.4rem;
		font-weight: 700;
		color: var(--brand);
	}
	.who {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		text-align: left;
		overflow-wrap: anywhere;
	}
	small {
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li button {
		font: inherit;
		color: var(--text);
		background: var(--surface);
		cursor: pointer;
	}
	li button:hover {
		border-color: var(--brand);
		background: var(--brand-soft);
	}
	.use {
		font-weight: 650;
		white-space: nowrap;
		color: var(--brand);
	}
	.link {
		margin-top: 0.5rem;
		padding: 0.25rem 0;
		border: 0;
		font: inherit;
		text-decoration: underline;
		color: var(--brand);
		background: none;
		cursor: pointer;
	}
</style>
