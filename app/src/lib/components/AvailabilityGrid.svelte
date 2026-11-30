<script lang="ts">
	import { DAY_NAMES, DAY_START_HOUR, hourLabel } from '#lib/availability.ts';

	let { slots, onselect }: { slots: number[]; onselect: (slots: number[]) => void } = $props();
	const selected = $derived(new Set(slots));
	const hours = Array.from({ length: 24 }, (_, row) => row + DAY_START_HOUR);
	const short = (day: string) => day.slice(0, 3);

	function set(slot: number, on: boolean) {
		if (selected.has(slot) === on) return;
		onselect(on ? [...slots, slot] : slots.filter((value) => value !== slot));
	}

	// Dragging with a mouse or pen paints squares. Touch is left alone so the page can scroll.
	let painting: boolean | null = null;
	let pointer = '';

	function press(event: PointerEvent, slot: number) {
		pointer = event.pointerType;
		if (pointer === 'touch' || event.button !== 0) return;
		event.preventDefault();
		painting = !selected.has(slot);
		set(slot, painting);
	}

	function enter(slot: number) {
		if (painting !== null) set(slot, painting);
	}

	function click(event: MouseEvent) {
		// A mouse press has already toggled the square; keyboard clicks have no detail.
		if (event.detail > 0 && pointer !== 'touch') event.preventDefault();
	}

	const stop = () => (painting = null);
</script>

<svelte:window onpointerup={stop} onpointercancel={stop} onblur={stop} />

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
<a href="#after-precision">Skip individual hours</a>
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
					class:on={selected.has(slot)}
					onpointerdown={(event) => press(event, slot)}
					onpointerenter={() => enter(slot)}
					onclick={click}
				>
					<input
						type="checkbox"
						class="visually-hidden"
						value={slot}
						checked={selected.has(slot)}
						onchange={(event) => set(slot, event.currentTarget.checked)}
						aria-label="{day} {hourLabel(hour)} to {hourLabel(hour + 1)}{hour >= 24
							? ', after midnight'
							: ''}"
					/>
					<span aria-hidden="true">{selected.has(slot) ? '✓' : ''}</span>
				</label>
			{/each}
		</div>
	{/each}
</div>

<button type="button" class="text-button" onclick={() => onselect([])}>Clear all hours</button>
<div id="after-precision" tabindex="-1"></div>

<style>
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
		background: var(--selection);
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
</style>
