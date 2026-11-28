<script lang="ts">
	/** Starts on the device's time zone and shows the clock there so it can be checked. */
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { COMMON_ZONES, isTimeZone, zoneLabel } from '#lib/time.ts';

	let {
		zones,
		value = $bindable(),
		describedby
	}: { zones: string[]; value: string; describedby?: string } = $props();

	let now = $state<Date | null>(null);
	let fromDevice = $state(false);

	const common = new Set(COMMON_ZONES.map(([zone]) => zone));
	const regions = $derived.by(() => {
		const all = [...zones];
		// A device or an old save may use a spelling that is not in the list.
		if (value && !all.includes(value) && !common.has(value)) all.push(value);
		const groups = new SvelteMap<string, { zone: string; label: string }[]>();
		for (const zone of all) {
			if (common.has(zone)) continue;
			const [region, ...rest] = zone.split('/');
			const key = rest.length ? region : 'Other';
			const label = rest.length ? rest.join(' – ').replaceAll('_', ' ') : zone;
			groups.set(key, [...(groups.get(key) ?? []), { zone, label }]);
		}
		return [...groups];
	});

	const clock = $derived(
		now && isTimeZone(value)
			? new Intl.DateTimeFormat('en-US', {
					timeZone: value,
					weekday: 'long',
					hour: 'numeric',
					minute: '2-digit'
				}).format(now)
			: ''
	);

	onMount(() => {
		now = new Date();
		const timer = setInterval(() => (now = new Date()), 20_000);
		const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (!value && device && isTimeZone(device)) {
			value = device;
			fromDevice = true;
		}
		return () => clearInterval(timer);
	});
</script>

<select
	id="time_zone"
	name="time_zone"
	aria-label="Time zone"
	aria-describedby={describedby}
	bind:value
	onchange={() => (fromDevice = false)}
>
	<option value="" disabled>Choose your time zone…</option>
	<optgroup label="Common">
		{#each COMMON_ZONES as [zone, label] (zone)}
			<option value={zone}>{label}</option>
		{/each}
	</optgroup>
	{#each regions as [region, entries] (region)}
		<optgroup label={region}>
			{#each entries as entry (entry.zone)}
				<option value={entry.zone}>{entry.label}</option>
			{/each}
		</optgroup>
	{/each}
</select>

<p class="clock" aria-live="polite">
	{#if clock}
		It is <strong>{clock}</strong> in {zoneLabel(value)}.
		{fromDevice ? 'We picked this from your device.' : ''} If that matches your clock, you're set.
	{/if}
</p>

<style>
	.clock {
		margin: 0.5rem 0 0;
		color: var(--muted);
	}
	.clock:empty {
		display: none;
	}
	.clock strong {
		color: var(--text);
	}
</style>
