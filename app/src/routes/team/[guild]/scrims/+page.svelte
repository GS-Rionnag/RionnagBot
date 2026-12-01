<script lang="ts">
	import { enhance } from '$app/forms';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import MyScrims from '#lib/components/MyScrims.svelte';
	import TeamSessions from '#lib/components/TeamSessions.svelte';
	import { EMPTY_FILTERS, hasFilters, LINEUP_STATES, PLAYER_STATES } from '#lib/board-filters.ts';
	import { ROLE_LABELS, SCRIM_ROLES, scrimTime } from '#lib/scrims.ts';
	import { zoneLabel } from '#lib/time.ts';
	import type { PageProps, SubmitFunction } from './$types';

	let { data, form }: PageProps = $props();
	const here = $derived(resolve('/team/[guild]/scrims', { guild: data.team.guildId }));
	const profile = $derived(resolve('/profile/[game]', { game: data.gameKey ?? 'marvel-rivals' }) + `?team=${data.team.guildId}`);
	const board = $derived(form?.board ?? data);
	const filters = $derived(form?.filters ?? EMPTY_FILTERS);
	const filtered = $derived(hasFilters(filters));
	const time = $derived(board.selected ?? board.times[0]);
	const roster = $derived(board.details);
	const dayIndex = $derived(board.days.indexOf(board.selectedDay ?? ''));
	const dayLabel = (day: string) => new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric'
	}).format(new Date(day));
	const clock = (start: number, offset = false) => new Intl.DateTimeFormat('en-US', {
		timeZone: data.timeZone, hour: 'numeric', minute: '2-digit', ...(offset ? { timeZoneName: 'shortOffset' } : {})
	}).format(start * 1000);
	const periodNames = ['Overnight', 'Morning', 'Afternoon', 'Evening'];
	const periodOf = (local: string) => Math.floor(Number(local.slice(0, 2)) / 6);
	const periods = $derived([...new Set(board.times.map((entry) => periodOf(entry.localClock)))].sort());
	let wantedPeriod = $state<number | null>(null);
	let wantedHour = $state<string | null>(null);
	const period = $derived(wantedPeriod !== null && periods.includes(wantedPeriod)
		? wantedPeriod : time ? periodOf(time.localClock) : null);
	const hours = $derived([...new Set(board.times.filter((entry) => periodOf(entry.localClock) === period)
		.map((entry) => entry.localClock.slice(0, 2)))].sort());
	const hour = $derived(wantedHour && hours.includes(wantedHour) ? wantedHour
		: time && hours.includes(time.localClock.slice(0, 2)) ? time.localClock.slice(0, 2) : hours[0]);
	const minutes = $derived(board.times.filter((entry) => entry.localClock.slice(0, 2) === hour));
	const other = $derived(board.times.filter((entry) => entry.start !== time?.start && (entry.filled || entry.confirmed)));
	let otherPage = $state(0);
	const otherIndex = $derived(Math.min(otherPage, Math.max(0, Math.ceil(other.length / 3) - 1)));
	let pending = $state(false);
	let connectionError = $state('');
	let selection = $state<HTMLFormElement>();
	let browseDay = $state('');
	let browseAt = $state<number>();
	let browseAll = $state(false);
	let previewHeading = $state<HTMLElement>();
	let manager = $state<HTMLDetailsElement>();
	let chosenTeammates = $derived([...filters.teammates]);

	const filterSummary = $derived([
		board.teammates.filter(({ value }) => filters.teammates.includes(value)).map(({ label }) => label).join(', '),
		filters.player !== 'any' ? PLAYER_STATES[filters.player] : filters.teammates.length ? 'Available or joined' : '',
		filters.lineup === 'any' ? '' : LINEUP_STATES[filters.lineup]
	].filter(Boolean).join(' · '));

	function href(day?: string, at?: number, all = board.showAll) {
		// This fresh query is used only to build a link.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const query = new URLSearchParams();
		if (all) query.set('view', 'all');
		if (day) query.set('day', day);
		if (at) query.set('at', String(at));
		return `${here}${query.size ? '?' + query : ''}`;
	}

	const submit: SubmitFunction = ({ cancel }) => {
		if (pending) return cancel();
		pending = true;
		connectionError = '';
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					connectionError = 'The board could not update. Try again.';
					return;
				}
				await update({ reset: false });
				if (result.type === 'success') {
					wantedPeriod = null;
					wantedHour = null;
					otherPage = 0;
				}
			} finally {
				pending = false;
			}
		};
	};

	async function browse(day?: string, at?: number, all = board.showAll) {
		if (pending) return;
		const choice = at && board.times.find((entry) => entry.start === at);
		if (choice) {
			wantedPeriod = periodOf(choice.localClock);
			wantedHour = choice.localClock.slice(0, 2);
		}
		if (!filtered) {
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			await goto(href(day, at, all), { reset: false });
			if (at) previewHeading?.focus({ preventScroll: true });
			return;
		}
		browseDay = day ?? '';
		browseAt = at;
		browseAll = all;
		await tick();
		selection?.requestSubmit();
	}

	function selectPeriod(value: number) {
		wantedPeriod = value;
		wantedHour = null;
		const starts = board.times.filter((entry) => periodOf(entry.localClock) === value);
		if (starts.length === 1) void browse(board.selectedDay ?? undefined, starts[0].start);
	}

	function selectHour(value: string) {
		wantedHour = value;
		const starts = board.times.filter((entry) => entry.localClock.startsWith(value));
		if (starts.length === 1) void browse(board.selectedDay ?? undefined, starts[0].start);
	}

	function pickDay(value: string) {
		otherPage = 0;
		wantedPeriod = null;
		wantedHour = null;
		void browse(value);
	}

	const nameList = (people: { name: string; self: boolean }[]) =>
		people.map(({ name, self }) => self ? `${name} (you)` : name).join(' · ');

	afterNavigate(() => {
		wantedPeriod = null;
		wantedHour = null;
		otherPage = 0;
		if (manager && location.hash === '#team-scrims') manager.open = true;
	});
</script>

<svelte:head><title>Scrims · {data.team.name} · RIONNAG eSports</title></svelte:head>

{#snippet filterFields()}
	<input type="hidden" name="player" value={filters.player} />
	{#each filters.teammates as teammate (teammate)}
		<input type="hidden" name="teammate" value={teammate} />
	{/each}
	<input type="hidden" name="lineup_state" value={filters.lineup} />
{/snippet}

<h1>{data.canJoin ? `${data.team.name} scrims` : `Play with ${data.team.name}`}</h1>
<p class="hint">Practice times in {zoneLabel(data.timeZone)}.</p>

{#if data.profileSaved}
	<p class="notice ok" role="status">Profile saved. {time && !board.showAll ? 'These practice times fit your hours.' : 'Your weekly hours are ready to use.'}</p>
{/if}
{#if form?.message && form.start !== time?.start}
	<p class="notice bad" role="alert">{form.message}</p>
{/if}
{#if connectionError}<p class="notice bad" role="alert">{connectionError}</p>{/if}
{#if form?.receipt}<p class="notice ok" role="status">{form.receipt}</p>{/if}
{#if data.bookings.length}
	<MyScrims bookings={data.bookings} timeZone={data.timeZone} />
{/if}
{#if data.sessions && data.ready}
	<details id="team-scrims" class="manager" bind:this={manager} open={form?.start === null && !!form.message}>
		<summary>Manage scrims · {data.ready.length} ready · {data.sessions.length} confirmed</summary>
		<TeamSessions ready={data.ready} sessions={data.sessions} timeZone={data.timeZone} />
	</details>
{/if}
{#if !data.canJoin}
	<section class="setup">
		<p>Choose your game account, main role and usual hours to join a practice.</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a class="button" href={profile}>Set up my profile</a>
		<a href={href(undefined, undefined, true)}>Browse all times</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</section>
{/if}

<div class="board" aria-busy={pending}>
	<nav class="scopes" aria-label="Practice time scope">
		{#each [false, true] as all (all)}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a href={href(board.selectedDay ?? undefined, undefined, all)} aria-current={all === board.showAll ? 'page' : undefined}
				onclick={(event) => {
					if (!filtered || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
					event.preventDefault();
					void browse(board.selectedDay ?? undefined, undefined, all);
				}}>{all ? 'All times' : 'My hours'}</a>
		{/each}
	</nav>
	<p class="hint match-rule">Every match needs two Vanguard, two Duelist, and two Strategist mains free for the full two hours.</p>

	<form hidden method="POST" bind:this={selection} use:enhance={submit}>
		<input type="hidden" name="intent" value="browse" />
		<input type="hidden" name="view" value={browseAll ? 'all' : ''} />
		<input type="hidden" name="day" value={browseDay} />
		<input type="hidden" name="at" value={browseAt ?? ''} />
		{@render filterFields()}
	</form>
	<details class="filters" open={filtered}>
		<summary>Filters{filtered ? ' · applied' : ''}</summary>
		<form method="POST" use:enhance={submit}>
			<input type="hidden" name="view" value={board.showAll ? 'all' : ''} />
			<input type="hidden" name="day" value={board.selectedDay ?? ''} />
			<input type="hidden" name="at" value={time?.start ?? ''} />
			<div class="filter-fields">
				<label>Player status
					<select name="player" value={filters.player}>
						{#each Object.entries(PLAYER_STATES) as [key, label] (key)}<option value={key}>{label}</option>{/each}
					</select>
				</label>
				<label>Lineup
					<select name="lineup_state" value={filters.lineup}>
						{#each Object.entries(LINEUP_STATES) as [key, label] (key)}<option value={key}>{label}</option>{/each}
					</select>
				</label>
			</div>
			{#if board.teammates.length}
				<fieldset class="teammate-picker" aria-describedby="teammate-filter-help">
					<legend>Teammates</legend>
					<p class="hint" id="teammate-filter-help">
						Times must match every teammate you select. Leave all unchecked to include any teammate.
					</p>
					<div class="teammate-options">
						{#each board.teammates as member (member.value)}
							<label><input type="checkbox" name="teammate" value={member.value} bind:group={chosenTeammates} /> {member.label}</label>
						{/each}
					</div>
					{#if chosenTeammates.length}
						<button type="button" class="text-button" onclick={() => (chosenTeammates = [])}>Clear teammate selection</button>
					{/if}
				</fieldset>
			{/if}
			<button class="button small" name="intent" value="browse" disabled={pending}>Apply filters</button>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			{#if filtered}<a class="button secondary small" href={href(board.selectedDay ?? undefined, time?.start)}>Clear filters</a>{/if}
		</form>
	</details>

	{#if board.outsideHours}<p class="notice warn">This time is outside your weekly hours. Showing all times.</p>{/if}
	{#if board.invalidStart}<p class="notice warn">That practice time is no longer upcoming.</p>{/if}
	{#if filtered}<p class="hint" role="status">{filterSummary} · {board.matchCount} matching times</p>{/if}
	{#if board.days.length}
		<div class="day-rail" aria-label="Practice dates">
			{#each board.days.slice(Math.max(0, dayIndex - 3), Math.max(7, dayIndex + 4)) as day (day)}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a href={href(day)} aria-current={board.selectedDay === day ? 'date' : undefined}
					onclick={(event) => {
						if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
						event.preventDefault();
						pickDay(day);
					}}>{dayLabel(day)}</a>
			{/each}
		</div>
		<form method="GET" action={here} class="date">
			{#if board.showAll}<input type="hidden" name="view" value="all" />{/if}
			<button class="button secondary small arrow" type="button" aria-label="Previous practice date" disabled={dayIndex <= 0 || pending} onclick={() => pickDay(board.days[dayIndex - 1])}>←</button>
			<label>Practice date
				<select name="day" value={board.selectedDay} onchange={(event) => pickDay(event.currentTarget.value)}>
					{#each board.days as day (day)}<option value={day}>{dayLabel(day)}</option>{/each}
				</select>
			</label>
			<button class="button secondary small arrow" type="button" aria-label="Next practice date" disabled={dayIndex >= board.days.length - 1 || pending} onclick={() => pickDay(board.days[dayIndex + 1])}>→</button>
			<noscript><button class="button secondary small">Show date</button></noscript>
		</form>
	{/if}

	{#if time}
		<details class="start-picker">
			<summary>Choose another start</summary>
			<noscript>
				<ul>
					{#each board.times as entry (entry.start)}
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<li><a href={href(board.selectedDay ?? undefined, entry.start)}>{clock(entry.start, true)}</a></li>
					{/each}
				</ul>
			</noscript>
			<div class="filter-fields">
				<label>Part of day
					<select aria-label="Part of day" value={period} onchange={(event) => selectPeriod(Number(event.currentTarget.value))}>
						{#each periods as item (item)}<option value={item}>{periodNames[item]}</option>{/each}
					</select>
				</label>
				<label>Hour
					<select aria-label="Hour" value={hour} onchange={(event) => selectHour(event.currentTarget.value)}>
						{#each hours as item (item)}<option value={item}>{Number(item) % 12 || 12} {Number(item) < 12 ? 'AM' : 'PM'}</option>{/each}
					</select>
				</label>
				<div>
					<span class="label">Start time</span>
					<div class="minutes">
						{#each minutes as entry (entry.start)}
							<!-- eslint-disable svelte/no-navigation-without-resolve -->
							<a class="button secondary small" aria-current={entry.start === time.start ? 'time' : undefined}
								href={href(board.selectedDay ?? undefined, entry.start)} onclick={(event) => {
									if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
									event.preventDefault();
									void browse(board.selectedDay ?? undefined, entry.start);
								}}>{clock(entry.start, minutes.some((other) => other.start !== entry.start && other.localClock === entry.localClock))}</a>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
						{/each}
					</div>
				</div>
			</div>
		</details>
		{#key time.start}
			<section class="selected" id="slot-{time.start}" aria-labelledby="practice-heading">
				<p class="status">{time.confirmed ? 'Confirmed' : time.ready ? 'Full team' : time.filled ? 'Lineup forming' : 'Open practice time'}</p>
				<h2 id="practice-heading" tabindex="-1" bind:this={previewHeading}>{clock(time.start, board.times.some((choice) => choice.start !== time.start && choice.localClock === time.localClock))}</h2>
				<p class="hint">{scrimTime(time.start, data.timeZone)}</p>
				<p class="hint">Main roles available · {SCRIM_ROLES.map((role) => `${time.mainRoles[role]} ${ROLE_LABELS[role]}`).join(' · ')}</p>
				<p class="count"><strong>{time.filled} of 6 lineup spots filled</strong>{#if !time.confirmed && time.filled === 5} · Needs a {ROLE_LABELS[SCRIM_ROLES.find((role) => time.counts[role] < 2) ?? 'strategist']}{/if}</p>
				{#if roster?.seated.length}<p>{nameList(roster.seated)}</p>{/if}
				{#if form?.message && form.start === time.start}<p class="notice bad" role="alert">{form.message}</p>{/if}
				{#if !time.confirmed && (data.canJoin || time.joined)}
					<form method="POST" use:enhance={submit} class="join">
						<input type="hidden" name="start" value={time.start} />
						<input type="hidden" name="view" value={board.showAll ? 'all' : ''} />
						<input type="hidden" name="day" value={board.selectedDay ?? ''} />
						{@render filterFields()}
						{#if time.joined}
							<strong role="status">{time.myRole ? `You're in as ${ROLE_LABELS[time.myRole]}` : 'You’re waiting for a role'}</strong>
							<button class="button secondary small" name="intent" value="leave" disabled={pending}>Leave time</button>
						{:else}
							<button class="button" name="intent" value="join" disabled={pending}>Join {dayLabel(board.selectedDay ?? '')} at {clock(time.start)}</button>
						{/if}
					</form>
				{/if}
				<div class="roster">
					<details>
						<summary>View lineup</summary>
						<dl>
							{#each SCRIM_ROLES as role (role)}
								{@const players = roster?.seated.filter((person) => person.role === role) ?? []}
								<div><dt>{ROLE_LABELS[role]}</dt><dd>{[nameList(players), ...Array.from({ length: Math.max(0, 2 - players.length) }, () => 'Open seat')].filter(Boolean).join(' · ')}</dd></div>
							{/each}
						</dl>
						<p><strong>Waiting for a role</strong> · {roster?.waiting.length ? nameList(roster.waiting) : 'No one waiting'}</p>
					</details>
					{#if !time.confirmed}
						<details>
							<summary>Available, hasn’t joined ({roster?.available.length ?? 0})</summary>
							<p class="hint">Their saved hours cover the full practice.</p>
							<p>{roster?.available.length ? nameList(roster.available) : 'No other teammates are available.'}</p>
						</details>
					{/if}
					<details>
						<summary>Opponent adverts ({time.opponents.length})</summary>
						{#if time.opponents.length}
							<ul>
								{#each time.opponents as advert (advert.messageId)}
									<li><a href={advert.url} target="_blank" rel="external noreferrer">{advert.rankMinimum === advert.rankMaximum ? advert.rankMinimum : `${advert.rankMinimum} – ${advert.rankMaximum}`}</a></li>
								{/each}
							</ul>
						{:else}<p class="hint">No opponent adverts for this time.</p>{/if}
					</details>
				</div>
			</section>
		{/key}
		{#if other.length}
			<details class="other">
				<summary>Other times with players ({other.length})</summary>
				<ul>
					{#each other.slice(otherIndex * 3, otherIndex * 3 + 3) as entry (entry.start)}
						<li>
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
							<a href={href(board.selectedDay ?? undefined, entry.start)} onclick={(event) => {
								if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
								event.preventDefault();
								void browse(board.selectedDay ?? undefined, entry.start);
							}}>{clock(entry.start)} · {entry.filled}/6 · {entry.confirmed ? 'Confirmed' : entry.ready ? 'Full team' : 'Forming'}</a>
						</li>
					{/each}
				</ul>
				{#if other.length > 3}
					<button class="button secondary small" type="button" disabled={otherIndex === 0} onclick={() => (otherPage = otherIndex - 1)}>Previous times</button>
					<button class="button secondary small" type="button" disabled={(otherIndex + 1) * 3 >= other.length} onclick={() => (otherPage = otherIndex + 1)}>More times</button>
				{/if}
			</details>
		{/if}
	{:else}
		<section class="empty">
			<h2>{filtered ? 'No times match these filters' : board.showAll ? 'No full-team times in the next 14 days' : data.hasSchedule ? 'No full-team times fit your hours' : 'Choose your usual hours to find a practice'}</h2>
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			{#if filtered}<a href={href(board.selectedDay ?? undefined)}>Clear filters</a>
			{:else}
				{#if !board.showAll}<a href={href(undefined, undefined, true)}>Browse all times</a>{/if}
				{#if data.canJoin}<a href={profile + '&edit=hours'}>Edit weekly hours</a>{/if}
			{/if}
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</section>
	{/if}
</div>

<style>
	.setup, .empty { padding: 1.25rem 0; border-block: 1px solid var(--rule); }
	.setup a + a, .empty a + a { margin-left: 1rem; }
	.board { max-width: 64rem; margin-top: 1.5rem; }
	.scopes, .day-rail, .date, .minutes, .join { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
	.scopes a, .day-rail a { display: grid; place-items: center; min-height: 44px; border: 1px solid var(--border); padding-inline: .875rem; color: var(--text); text-decoration: none; border-radius: var(--radius); font-weight: 700; }
	.match-rule { margin-block: .75rem; }
	a[aria-current] { background: var(--selection); color: white; }
	.filters, .start-picker, .other, .manager { border-top: 1px solid var(--rule); margin-top: .75rem; }
	summary { min-height: 44px; padding-block: .55rem; font-weight: 700; }
	.filter-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .75rem 1rem; margin-bottom: 1rem; }
	.teammate-picker { min-inline-size: 0; border: 0; padding: 0; margin: 0 0 1rem; }
	.teammate-picker legend { font-weight: 700; padding: 0; }
	.teammate-options {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 9rem), 1fr));
		gap: .375rem;
		max-height: 14rem;
		overflow: auto;
		padding: .25rem;
	}
	.teammate-options label {
		display: flex;
		align-items: center;
		gap: .5rem;
		min-height: 44px;
		padding: .375rem .5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.teammate-options label:has(:checked) { border-color: var(--brand); background: var(--brand-soft); }
	.teammate-options input { flex: 0 0 auto; margin: 0; accent-color: var(--selection); }
	label, .label { font-weight: 700; display: block; }
	.date { display: grid; grid-template-columns: 44px minmax(0, 14rem) 44px; align-items: end; gap: .5rem; margin-block: .75rem; }
	.date .arrow { min-height: 3rem; min-width: 44px; }
	.date label { min-width: 0; }
	.day-rail { margin-top: 1rem; }
	.selected { border-top: 4px solid var(--selection); border-bottom: 1px solid var(--border); padding: 1.125rem 0; margin-top: 1rem; scroll-margin-top: 1rem; }
	.status { color: var(--brand); margin-bottom: .25rem; font-weight: 700; }
	.selected h2 { font-size: clamp(3rem, 8vw, 5rem); line-height: 1; margin: 0 0 .375rem; }
	.count { font-size: 1.25rem; margin-top: 1rem; }
	.join { margin-block: 1rem; }
	.roster { border-top: 1px solid var(--rule); margin-top: 1rem; }
	.roster details + details { border-top: 1px solid var(--rule); }
	dl { margin: .5rem 0 1rem; }
	dl > div { display: grid; grid-template-columns: 6rem 1fr; gap: 1rem; border-bottom: 1px solid var(--rule); padding: .45rem 0; }
	dt { font-weight: 700; }
	dd { margin: 0; overflow-wrap: anywhere; }
	.other ul { padding-left: 1.25rem; }
	.other li a { display: inline-flex; align-items: center; min-height: 44px; }
	@media (max-width: 640px) {
		.day-rail { display: none; }
		.date { grid-template-columns: 44px minmax(0, 1fr) 44px; }
	}
	@media (max-width: 420px) { .join .button { width: 100%; } }
</style>
