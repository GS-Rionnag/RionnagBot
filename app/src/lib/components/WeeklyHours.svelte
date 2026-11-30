<script lang="ts">
	import { tick } from 'svelte';
	import { DAY_NAMES, hourLabel } from '#lib/availability.ts';
	import { suggestedRange, type WeeklyRange } from '#lib/weekly-ranges.ts';

	let { ranges = $bindable() }: { ranges: WeeklyRange[] } = $props();
	const clock = Array.from({ length: 24 }, (_, hour) => hour);
	let removed = $state<{ range: WeeklyRange; index: number }>();
	let editor = $state<HTMLElement>();

	async function add() {
		ranges.push(suggestedRange());
		await tick();
		editor?.querySelectorAll('fieldset')[ranges.length - 1]?.querySelector('input')?.focus();
	}

	function changeStart(range: WeeklyRange, start: number) {
		const end = range.end % 24 || 24;
		const fullDay = range.end - range.start === 24;
		range.start = start;
		if (fullDay) range.end = start + 24;
		else if (end === start) range.end = start + 1;
		else range.end = end > start ? end : end + 24;
	}

	function remove(index: number) {
		removed = { range: ranges[index], index };
		ranges.splice(index, 1);
	}

	function undo() {
		if (!removed) return;
		ranges.splice(removed.index, 0, removed.range);
		removed = undefined;
	}
</script>

<div bind:this={editor}>
	<!-- Each range is its own editable object so removal preserves the other inputs. -->
	{#each ranges as range, index (range)}
		<fieldset>
			<legend>{ranges.length > 1 ? `Days for range ${index + 1}` : 'Days'}</legend>
			<div class="days">
				{#each DAY_NAMES as day, number (day)}
					<label>
						<input type="checkbox" value={number} bind:group={range.days} />
						<abbr title={day} aria-hidden="true">{day.slice(0, 3)}</abbr>
						<span class="visually-hidden">{day}</span>
					</label>
				{/each}
			</div>
			<div class="shortcuts">
				<button type="button" class="text-button" onclick={() => (range.days = [0, 1, 2, 3, 4])}>Weekdays</button>
				<button type="button" class="text-button" onclick={() => (range.days = [5, 6])}>Weekend</button>
				<button type="button" class="text-button" onclick={() => (range.days = [0, 1, 2, 3, 4, 5, 6])}>Every day</button>
			</div>
			<div class="times">
				<label>From
					<select aria-label="From" value={range.start} onchange={(event) => changeStart(range, Number(event.currentTarget.value))}>
						{#each clock as hour (hour)}<option value={hour}>{hourLabel(hour)}</option>{/each}
					</select>
				</label>
				<label>Until
					<select aria-label="Until" bind:value={range.end}>
						{#each clock as offset (offset)}
							{@const hour = range.start + offset + 1}
							<option value={hour}>{offset === 23 ? '24 hours' : `${hourLabel(hour)}${hour >= 24 ? ' next day' : ''}`}</option>
						{/each}
					</select>
				</label>
			</div>
			{#if ranges.length > 1}
				<button type="button" class="text-button" onclick={() => remove(index)}>Remove range {index + 1}</button>
			{/if}
		</fieldset>
	{/each}
	{#if removed}<button type="button" class="text-button" onclick={undo}>Undo remove</button>{/if}
	<button type="button" class="text-button" onclick={add}>Add another time range</button>
</div>

<style>
	fieldset { border: 0; padding: 0; margin: 0 0 .75rem; }
	fieldset + fieldset { border-top: 1px solid var(--rule); padding-top: .75rem; }
	legend, .times label { font-weight: 700; }
	.days { display: flex; flex-wrap: wrap; gap: 4px; margin-block: .375rem; }
	.days label { display: flex; align-items: center; flex: 1 0 62px; gap: .25rem; justify-content: center; min-height: 44px; border: 1px solid var(--border); border-radius: var(--radius); font-weight: 600; cursor: pointer; }
	.days label:has(:checked) { background: var(--selection); color: white; }
	.days label:focus-within { outline: 3px solid var(--brand); outline-offset: 2px; }
	.days input { accent-color: var(--selection); margin: 0; }
	abbr { text-decoration: none; }
	.shortcuts { display: flex; gap: 1rem; flex-wrap: wrap; }
	.times { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
	@media (max-width: 370px) { .times { grid-template-columns: 1fr; gap: .5rem; } }
</style>
