<script lang="ts">
	import { DAY_NAMES, hourLabel } from '#lib/availability.ts';
	import { wallWeek } from '#lib/weekly-ranges.ts';

	let { slots, account = '', role = '', game }: {
		slots: number[]; account?: string; role?: string; game: string;
	} = $props();
	const week = $derived(wallWeek(slots));
</script>

{#snippet rows(full: boolean)}
	<dl>
		{#each DAY_NAMES as day, index (day)}
			{@const ranges = week[index]}
			{#if full || ranges.length}
				<div class="day">
					<dt><span class="full-day">{day}</span><span class="short-day" aria-hidden="true">{day.slice(0, 3)}</span></dt>
					<dd>
						{ranges.map(({ start, end }) => start === 0 && end === 24 ? 'All day'
							: `${hourLabel(start)}–${hourLabel(end)}${end === 24 ? ' (midnight)' : ''}`).join(', ') || '—'}
						<div class="track" aria-hidden="true">
							{#each ranges as { start, end } (start)}
								<span style:left={`${start / 24 * 100}%`} style:width={`${(end - start) / 24 * 100}%`}></span>
							{/each}
						</div>
					</dd>
				</div>
			{/if}
		{/each}
	</dl>
{/snippet}

<section class="sheet" aria-label="Weekly schedule preview">
	<h2>Your week</h2>
	{#if account || role}<p class="identity">{[account, role].filter(Boolean).join(' · ')}</p>{/if}
	<div class="full">{@render rows(true)}</div>
	<div class="compact">
		{#if slots.length}{@render rows(false)}{:else}<p class="hint">Choose days to see your weekly hours.</p>{/if}
		<details><summary>View full week</summary>{@render rows(true)}</details>
	</div>
	<p class="hint">Applies to all your {game} teams.</p>
</section>

<style>
	.sheet { border-top: 4px solid var(--selection); padding-top: .75rem; min-width: 0; }
	h2 { margin: 0; font-size: clamp(2rem, 4vw, 3.25rem); line-height: 1; }
	.identity { margin-top: .375rem; font-weight: 700; overflow-wrap: anywhere; }
	dl { margin: 1rem 0; border-block: 1px solid var(--border); }
	.day { display: grid; grid-template-columns: 6.5rem 1fr; gap: .5rem; align-items: center; padding-block: .5rem; }
	.day + .day { border-top: 1px solid var(--rule); }
	dt { font: 700 1.375rem/1 var(--display); }
	dd { margin: 0; min-width: 0; font-weight: 600; }
	.track { position: relative; height: .44rem; margin-top: .25rem; background: var(--sunken); }
	.track span { position: absolute; height: 100%; background: var(--selection); animation: mark-in 140ms ease-out; }
	@keyframes mark-in { from { opacity: .45; } }
	@media (prefers-reduced-motion: reduce) { .track span { animation: none; } }
	.compact, .short-day { display: none; }
	@media (max-width: 959px) {
		.full { display: none; }
		.compact { display: block; }
		summary { padding-block: .625rem; color: var(--brand); }
	}
	@media (max-width: 360px) { .day { grid-template-columns: 5rem 1fr; } }
</style>
