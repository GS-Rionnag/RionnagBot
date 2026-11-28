<script lang="ts">
	/**
	 * Weekly free times. Each square is one hour and is a real checkbox, so tapping and the
	 * keyboard work on their own; a mouse can also drag across squares, and the quick form adds
	 * the same hours to several days at once.
	 */
	import { onMount, untrack } from 'svelte';
	import {
		DAY_NAMES,
		DAY_START_HOUR,
		describeWeek,
		hourLabel,
		SLOT_COUNT,
		slotsToBlocks
	} from '#lib/availability.ts';

	/** `chosen` reports the current squares, so the page can tell when they change. */
	let { slots, chosen = $bindable('') }: { slots: number[]; chosen?: string } = $props();

	const selected = $state(
		untrack(() => {
			const saved = new Set(slots);
			return Array.from({ length: SLOT_COUNT }, (_, slot) => saved.has(slot));
		})
	);
	const picked = $derived(selected.flatMap((on, slot) => (on ? [slot] : [])));
	const summary = $derived(describeWeek(slotsToBlocks(picked)));
	$effect(() => {
		chosen = picked.join();
	});

	const hours = Array.from({ length: 24 }, (_, row) => row + DAY_START_HOUR);
	const short = (day: string) => day.slice(0, 3);
	/** For the time menus: hours after midnight get their own heading. */
	const menu = (choices: number[]) =>
		[
			{ label: 'Daytime and evening', hours: choices.filter((hour) => hour < 24) },
			{ label: 'After midnight', hours: choices.filter((hour) => hour >= 24) }
		].filter((group) => group.hours.length);

	// The quick form.
	let ready = $state(false);
	let days = $state<boolean[]>(DAY_NAMES.map(() => false));
	let from = $state(19);
	let to = $state(23);
	let message = $state('');

	onMount(() => (ready = true));

	function pickDays(columns: number[]) {
		days = DAY_NAMES.map((_, day) => columns.includes(day));
		message = '';
	}

	function setFrom(hour: number) {
		from = hour;
		if (to <= from) to = Math.min(from + 3, 30);
	}

	function apply(on: boolean) {
		const columns = days.flatMap((chosen, day) => (chosen ? [day] : []));
		if (!columns.length) {
			message = 'Pick at least one day first.';
			return;
		}
		for (const column of columns) {
			for (let hour = from; hour < to; hour++) {
				selected[column * 24 + hour - DAY_START_HOUR] = on;
			}
		}
		const names = columns.map((column) => DAY_NAMES[column]).join(', ');
		message = `${on ? 'Added' : 'Removed'} ${hourLabel(from)} – ${hourLabel(to)} ${
			on ? 'to' : 'from'
		} ${names}.`;
	}

	// Dragging with a mouse or pen paints squares. Touch is left alone so the page can scroll.
	let painting: boolean | null = null;
	let pointer = '';

	function press(event: PointerEvent, slot: number) {
		pointer = event.pointerType;
		if (pointer === 'touch' || event.button !== 0) return;
		event.preventDefault();
		painting = !selected[slot];
		selected[slot] = painting;
	}

	function enter(slot: number) {
		if (painting !== null) selected[slot] = painting;
	}

	function click(event: MouseEvent) {
		// A mouse press has already toggled the square; keyboard clicks have no detail.
		if (event.detail > 0 && pointer !== 'touch') event.preventDefault();
	}

	const stop = () => (painting = null);
</script>

<svelte:window onpointerup={stop} onpointercancel={stop} onblur={stop} />

{#if ready}
	<div class="quick">
		<h3>Add the same hours to several days</h3>
		<div class="days" role="group" aria-label="Days">
			{#each DAY_NAMES as day, column (day)}
				<label class:selected={days[column]}>
					<input type="checkbox" class="visually-hidden" bind:checked={days[column]} />
					<span aria-hidden="true">{short(day)}</span>
					<span class="visually-hidden">{day}</span>
				</label>
			{/each}
		</div>
		<div class="shortcuts">
			<button type="button" onclick={() => pickDays([0, 1, 2, 3, 4])}>Weekdays</button>
			<button type="button" onclick={() => pickDays([5, 6])}>Weekend</button>
			<button type="button" onclick={() => pickDays([0, 1, 2, 3, 4, 5, 6])}>Every day</button>
		</div>
		<div class="range">
			<label>
				From
				<select value={from} onchange={(event) => setFrom(Number(event.currentTarget.value))}>
					{#each menu(hours) as group (group.label)}
						<optgroup label={group.label}>
							{#each group.hours as hour (hour)}
								<option value={hour}>{hourLabel(hour)}</option>
							{/each}
						</optgroup>
					{/each}
				</select>
			</label>
			<label>
				Until
				<select value={to} onchange={(event) => (to = Number(event.currentTarget.value))}>
					{#each menu(hours.map((hour) => hour + 1).filter((hour) => hour > from)) as group (group.label)}
						<optgroup label={group.label}>
							{#each group.hours as hour (hour)}
								<option value={hour}>{hourLabel(hour)}</option>
							{/each}
						</optgroup>
					{/each}
				</select>
			</label>
		</div>
		<div class="actions">
			<button type="button" class="button small" onclick={() => apply(true)}>Add hours</button>
			<button type="button" class="button secondary small" onclick={() => apply(false)}>
				Remove hours
			</button>
		</div>
		<p class="message" aria-live="polite">{message}</p>
	</div>
{/if}

<h3 id="grid-title">Or tap each hour you can play</h3>
<p class="hint">
	Coloured squares mean “I'm free”. With a mouse you can drag across several. Late nights count
	for the evening they start: Friday 10 PM – 2 AM is all in Friday's column.
</p>

<div class="grid" role="group" aria-labelledby="grid-title">
	<div class="head" aria-hidden="true">
		<span></span>
		{#each DAY_NAMES as day (day)}
			<span>{short(day)}</span>
		{/each}
	</div>
	{#each hours as hour, row (hour)}
		{#if hour === 24}
			<div class="divider" aria-hidden="true">After midnight</div>
		{/if}
		<div class="row">
			<span class="time" aria-hidden="true">{hourLabel(hour)}</span>
			{#each DAY_NAMES as day, column (day)}
				{@const slot = column * 24 + row}
				<!-- The checkbox inside carries the keyboard behaviour. -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<label
					class="cell"
					class:on={selected[slot]}
					onpointerdown={(event) => press(event, slot)}
					onpointerenter={() => enter(slot)}
					onclick={click}
				>
					<input
						type="checkbox"
						class="visually-hidden"
						name="slot"
						value={slot}
						checked={selected[slot]}
						onchange={(event) => (selected[slot] = event.currentTarget.checked)}
						aria-label="{day} {hourLabel(hour)} to {hourLabel(hour + 1)}{hour >= 24
							? ', after midnight'
							: ''}"
					/>
					<span aria-hidden="true">{selected[slot] ? '✓' : ''}</span>
				</label>
			{/each}
		</div>
	{/each}
</div>

<div class="summary" aria-live="polite">
	<div class="summary-title">
		<h3>Your times</h3>
		{#if summary.length}
			<button type="button" class="button secondary small" onclick={() => selected.fill(false)}>
				Clear all
			</button>
		{/if}
	</div>
	{#if summary.length}
		<ul>
			{#each summary as entry (entry.day)}
				<li><strong>{DAY_NAMES[entry.day]}:</strong> {entry.ranges.join(', ')}</li>
			{/each}
		</ul>
	{:else}
		<p class="hint">Nothing picked yet.</p>
	{/if}
</div>

<style>
	h3 {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}
	.quick {
		margin-bottom: 1.25rem;
		padding: 0.9rem;
		border-radius: 0.6rem;
		background: var(--sunken);
	}
	.days {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 0.3rem;
	}
	.days label {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 2.75rem;
		border: 2px solid var(--border);
		border-radius: 0.5rem;
		font-size: 0.9rem;
		font-weight: 600;
		background: var(--surface);
		cursor: pointer;
		user-select: none;
	}
	.days label.selected {
		border-color: var(--brand);
		color: var(--on-brand);
		background: var(--brand);
	}
	.days label:focus-within {
		outline: 3px solid var(--brand);
		outline-offset: 2px;
	}
	.shortcuts {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		margin: 0.25rem 0 0.5rem;
	}
	.shortcuts button {
		min-height: 2.25rem;
		padding: 0;
		border: 0;
		font: inherit;
		font-size: 0.95rem;
		text-decoration: underline;
		color: var(--brand);
		background: none;
		cursor: pointer;
	}
	.range {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}
	.range label {
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.message {
		margin: 0.5rem 0 0;
		font-weight: 600;
	}
	.message:empty {
		display: none;
	}
	.grid {
		margin: 0 -0.5rem 1.25rem;
		user-select: none;
	}
	.head,
	.row {
		display: grid;
		grid-template-columns: 3.25rem repeat(7, minmax(0, 1fr));
		gap: 3px;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 0.35rem 0;
		font-size: 0.85rem;
		font-weight: 700;
		text-align: center;
		background: var(--surface);
	}
	.row {
		margin-bottom: 3px;
	}
	.time {
		align-self: center;
		padding-right: 0.25rem;
		font-size: 0.75rem;
		text-align: right;
		white-space: nowrap;
		color: var(--muted);
	}
	.cell {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 2.25rem;
		border: 1px solid var(--border);
		border-radius: 0.3rem;
		font-weight: 700;
		background: var(--sunken);
		cursor: pointer;
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
	}
	.cell.on {
		border-color: var(--brand);
		color: var(--on-brand);
		background: var(--brand);
	}
	.cell:has(input:focus-visible) {
		outline: 3px solid var(--text);
		outline-offset: 1px;
	}
	.divider {
		margin: 0.4rem 0 0.4rem 3.25rem;
		border-top: 2px solid var(--border);
		font-size: 0.8rem;
		text-align: center;
		color: var(--muted);
	}
	.summary-title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 2.5rem;
	}
	.summary-title h3 {
		margin: 0;
	}
	ul {
		margin: 0.5rem 0 0;
		padding-left: 1.25rem;
	}
</style>
