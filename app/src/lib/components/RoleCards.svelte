<script lang="ts">
	/** One role as large tappable cards. `noneHint` adds a "None" card for an optional role. */
	let {
		name,
		legend,
		help,
		roles,
		value = $bindable(),
		noneHint,
		unavailable = '',
		error
	}: {
		name: string;
		legend: string;
		help: string;
		roles: { key: string; label: string; hint: string }[];
		value: string;
		noneHint?: string;
		unavailable?: string;
		error?: string;
	} = $props();

	const options = $derived(
		noneHint ? [{ key: '', label: 'None', hint: noneHint }, ...roles] : roles
	);
</script>

<fieldset id="field-{name}" aria-describedby="help-{name}">
	<legend>{legend}</legend>
	<p class="hint" id="help-{name}">{help}</p>
	<div class="options">
		{#each options as role (role.key)}
			<label class:selected={value === role.key} class:off={!!role.key && role.key === unavailable}>
				<input
					type="radio"
					{name}
					value={role.key}
					checked={value === role.key}
					disabled={!!role.key && role.key === unavailable}
					onchange={() => (value = role.key)}
				/>
				<span>
					<strong>{role.label}</strong>
					<small>{role.key && role.key === unavailable ? 'Your main role' : role.hint}</small>
				</span>
			</label>
		{/each}
	</div>
	{#if error}
		<p class="field-error">{error}</p>
	{/if}
</fieldset>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-weight: 700;
	}
	.hint {
		margin-bottom: 0.5rem;
	}
	.options {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
		gap: 0.5rem;
	}
	label {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		min-height: 3.5rem;
		padding: 0.6rem 0.8rem;
		border: 2px solid var(--border);
		border-radius: 0.6rem;
		cursor: pointer;
	}
	label.selected {
		border-color: var(--brand);
		background: var(--brand-soft);
	}
	label.off {
		opacity: 0.5;
		cursor: default;
	}
	input {
		width: 1.2rem;
		height: 1.2rem;
		margin: 0;
		accent-color: var(--brand);
	}
	span {
		display: flex;
		flex-direction: column;
	}
	small {
		color: var(--muted);
	}
</style>
