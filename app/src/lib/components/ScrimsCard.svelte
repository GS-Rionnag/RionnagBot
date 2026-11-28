<script lang="ts">
	/** Where the Scrims page will show up (G4). */
	let { accepted }: { accepted: boolean } = $props();
</script>

<section class="card" aria-labelledby="scrims-title">
	<h2 id="scrims-title">Scrims</h2>
	<p class="empty">
		{#if accepted}
			Scrim times you can join will appear here soon.
		{:else}
			Once you're accepted, scrim times you can join will appear here.
		{/if}
	</p>
</section>

<style>
	.empty {
		padding: 1rem;
		border: 1px dashed var(--border);
		border-radius: 0.6rem;
		text-align: center;
		color: var(--muted);
	}
</style>
