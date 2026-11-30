<script lang="ts">
	import { enhance } from '$app/forms';
	import { browser } from '$app/env';
	import { beforeNavigate, pushState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick, untrack } from 'svelte';
	import AccountPicker from '#lib/components/AccountPicker.svelte';
	import RoleCards from '#lib/components/RoleCards.svelte';
	import TimeZonePicker from '#lib/components/TimeZonePicker.svelte';
	import WeeklyHours from '#lib/components/WeeklyHours.svelte';
	import WeeklyPreview from '#lib/components/WeeklyPreview.svelte';
	import { SLOT_COUNT } from '#lib/availability.ts';
	import { isTimeZone, zoneLabel } from '#lib/time.ts';
	import { rangeSlots, weeklyRanges } from '#lib/weekly-ranges.ts';
	import type { PageProps, SubmitFunction } from './$types';

	let { data, form }: Pick<PageProps, 'data' | 'form'> = $props();
	const game = $derived(data.game);
	const start = untrack(() => data.saved);
	const roleLabel = (key: string) => game.roles.find((role) => role.key === key)?.label ?? '';
	const hasDetails = $derived(game.questions.some((question) => question.required));
	const stages = $derived(hasDetails ? ['account', 'role', 'hours', 'details'] : ['account', 'role', 'hours']);
	const labels: Record<string, string> = { account: 'Game account', role: 'Play role', hours: 'Weekly hours', details: 'Game details' };

	let account = $state(start?.account ? 'keep' : '');
	let accountName = $state(start?.account?.name ?? '');
	let bestRole = $state(start?.bestRole ?? '');
	let secondRole = $state(start?.secondRole ?? '');
	let timeZone = $state(start?.timeZone ?? '');
	let ranges = $state(weeklyRanges(start?.slots ?? []));
	let precision = $state<number[] | null>(null);
	let PrecisionGrid = $state<typeof import('#lib/components/AvailabilityGrid.svelte').default>();
	let loadingGrid = $state(false);
	const slots = $derived(precision ?? rangeSlots(ranges));
	const hasLongRange = $derived(slots.some((slot) => slots.includes((slot + 1) % SLOT_COUNT)));
	const answers = $state<Record<string, string>>(
		untrack(() => Object.fromEntries(data.game.questions.map(({ key }) => [key, start?.answers[key] ?? ''])))
	);
	let saving = $state(false);
	let problem = $state('');
	let roleNotice = $state('');
	let heading = $state<HTMLElement>();
	let alert = $state<HTMLElement>();
	let retry = $state(0);
	let sent = $state<Record<string, string>>({});
	let dismissed = $state(false);
	const current = $derived<Record<string, string>>({
		account, best_role: bestRole, second_role: secondRole, time_zone: timeZone, availability: slots.join(),
		...Object.fromEntries(Object.entries(answers).map(([key, answer]) => [`q_${key}`, answer]))
	});
	const errors = $derived(Object.entries(form?.errors ?? {}).filter(([key]) => current[key] === sent[key]));
	const firstMissing = $derived(!account ? 'account' : !roleLabel(bestRole) ? 'role' : !isTimeZone(timeZone) || !slots.length ? 'hours' : hasDetails ? 'details' : 'hours');
	const history = $derived(browser ? page.state : {});
	const initial = $derived(data.edit ?? (start ? 'overview' : 'account'));
	const requested = $derived(history.profileStep ?? initial);
	const step = $derived(start || stages.indexOf(requested) <= stages.indexOf(firstMissing) ? requested : firstMissing);
	const oneSection = $derived(!!start && step !== 'overview' && !history.profileFull);
	const last = $derived(step === stages.at(-1) || (oneSection && step !== 'overview'));
	const home = $derived(data.returnTeam
		? resolve('/team/[guild]/scrims', { guild: data.returnTeam.guildId })
		: resolve('/dashboard'));

	const dirty = $derived(!dismissed && (
		account !== (start?.account ? 'keep' : '') || bestRole !== (start?.bestRole ?? '') ||
		secondRole !== (start?.secondRole ?? '') || (start && timeZone !== start.timeZone) ||
		[...slots].sort((a, b) => a - b).join() !== (start?.slots ?? []).join() ||
		Object.entries(answers).some(([key, value]) => value !== (start?.answers[key] ?? ''))
	));

	beforeNavigate(({ cancel, willUnload }) => {
		if (!dirty || saving) return;
		if (willUnload || !window.confirm('Discard your changes? Choose Cancel to keep editing.')) cancel();
	});

	async function show(next: string, full = history.profileFull) {
		problem = '';
		const state = { ...page.state, profileStep: next, profileFull: full };
		pushState('', state);
		await tick();
		heading?.focus();
	}

	async function warn(message: string) {
		problem = message;
		await tick();
		alert?.focus();
	}

	function validate(selected: string) {
		if (selected === 'account' && !account) return 'Choose your game account.';
		if (selected === 'role' && !roleLabel(bestRole)) return 'Choose your main role.';
		if (selected === 'hours' && !isTimeZone(timeZone)) return 'Choose your time zone.';
		if (selected === 'hours' && !slots.length) return 'Choose at least one hour.';
		if (selected === 'details') {
			const missing = game.questions.find(({ required, key }) => required && !answers[key]?.trim());
			if (missing) return `Complete “${missing.label}”.`;
		}
		return '';
	}

	function forward() {
		const message = validate(step);
		if (message) return void warn(message);
		void show(stages[stages.indexOf(step) + 1]);
	}

	async function togglePrecision() {
		if (precision) {
			ranges = weeklyRanges(precision);
			precision = null;
			return;
		}
		if (loadingGrid) return;
		loadingGrid = true;
		try {
			PrecisionGrid ??= (await import('#lib/components/AvailabilityGrid.svelte')).default;
			precision = slots;
		} catch {
			await warn('Could not load individual hours. Try again, or continue with time ranges.');
		} finally {
			loadingGrid = false;
		}
	}

	const submit: SubmitFunction = ({ cancel }) => {
		if (!last || saving) {
			cancel();
			return;
		}
		for (const stage of stages) {
			const message = validate(stage);
			if (message) {
				cancel();
				void show(stage).then(() => warn(message));
				return;
			}
		}
		sent = { ...current };
		saving = true;
		problem = '';
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					await warn('Could not save. Your changes are still here. Try again.');
					return;
				}
				if (result.type === 'redirect') dismissed = true;
				await update({ reset: false });
				if (result.type === 'failure') {
					await tick();
					alert?.focus();
				}
			} finally {
				saving = false;
			}
		};
	};

	async function fixField(field: string) {
		const target = field === 'account' ? 'account' : field.endsWith('_role') ? 'role' : field.startsWith('q_') ? (hasDetails ? 'details' : 'hours') : 'hours';
		if (field === 'account') retry++;
		await show(target);
		const input = field === 'account' ? document.getElementById('account-name')
			: field === 'availability' ? document.querySelector('#weekly-hours input[type=checkbox]')
			: document.getElementById(field) ?? document.querySelector(`[name="${CSS.escape(field)}"]`);
		if (input instanceof HTMLElement) {
			const disclosure = input.closest('details');
			if (disclosure) disclosure.open = true;
			input.focus();
		}
	}

	function edit(next: string) {
		void show(next, false);
	}

	function cancelEdit() {
		if (dirty && !window.confirm('Discard your changes? Choose Cancel to keep editing.')) return;
		dismissed = true;
		location.assign(resolve('/profile/[game]', { game: game.key }));
	}
</script>

<noscript><p class="notice warn">Turn on JavaScript to search for your game account and edit your weekly hours.</p></noscript>

<div class="match-sheet">
	<div class="task">
		{#if step === 'overview'}
			<h1 tabindex="-1" bind:this={heading}>Your {game.name} profile</h1>
			<p>One profile for all your {game.name} teams.</p>
			{#if data.missing.length}
				<p class="notice warn">Update your profile to fill in {data.missing.join(', ')}.</p>
				<button type="button" class="button" onclick={() => show(firstMissing, true)}>Finish setup</button>
			{/if}
			<dl class="overview">
				<div><dt>Game account</dt><dd>{accountName || 'Choose an account'}</dd><button class="text-button" type="button" onclick={() => edit('account')}>Edit account</button></div>
				<div><dt>Play roles</dt><dd>{[roleLabel(bestRole), roleLabel(secondRole)].filter(Boolean).join(' · ') || 'Choose your role'}</dd><button class="text-button" type="button" onclick={() => edit('role')}>Edit roles</button></div>
				<div><dt>Weekly hours</dt><dd>{timeZone ? zoneLabel(timeZone) : 'Choose a time zone'}</dd><button class="text-button" type="button" onclick={() => edit('hours')}>Edit weekly hours</button></div>
				{#if game.questions.length}
					<div><dt>Game details</dt><dd>{game.questions.filter(({ key }) => answers[key]).length} of {game.questions.length} answered</dd><button class="text-button" type="button" onclick={() => edit('details')}>Edit game details</button></div>
				{/if}
			</dl>
			<button type="button" class="text-button" onclick={() => show('account', true)}>Review full profile</button>
			<p><a href={resolve('/account')}>Manage or delete your site account</a></p>
		{:else}
			<div class="progress">
				{#if oneSection}
					<button type="button" class="text-button" onclick={cancelEdit}>← Profile</button>
				{:else if stages.indexOf(step) > 0}
					<button type="button" class="text-button" onclick={() => show(stages[stages.indexOf(step) - 1])}>← Back</button>
				{:else}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
					<a href={home}>← {data.returnTeam?.name ?? 'Home'}</a>
				{/if}
				<span>{oneSection ? labels[step] : `${stages.indexOf(step) + 1} of ${stages.length} · ${labels[step]}`}</span>
			</div>
			<h1 tabindex="-1" bind:this={heading}>
				{step === 'account' ? `Which ${game.name} account is yours?` : step === 'role' ? 'Which role do you play best?' : step === 'hours' ? 'When can you play?' : 'Game details'}
			</h1>
		{/if}

		<form method="POST" use:enhance={submit} novalidate hidden={step === 'overview'}>
			{#if data.returnTeam}<input type="hidden" name="return_team" value={data.returnTeam.guildId} />{/if}
			{#each slots as slot (slot)}<input type="hidden" name="slot" value={slot} />{/each}

			<section hidden={step !== 'account'}>
				{#if data.returnTeam}<p class="team-name">Playing with {data.returnTeam.name}</p>{/if}
				<p>One profile for all your {game.name} teams.</p>
				<AccountPicker saved={start?.account ?? null} bind:value={account} bind:name={accountName} {retry} onpick={() => { if (!start && !oneSection) forward(); }} />
			</section>

			<section hidden={step !== 'role'}>
				<p class="hint">{accountName} · <button class="text-button" type="button" onclick={() => show('account')}>Change account</button></p>
				<RoleCards name="best_role" legend="Main role" help="Choose the role you want to play most often." roles={game.roles}
					bind:value={() => bestRole, (value) => {
						bestRole = value;
						roleNotice = '';
						if (secondRole === value) {
							secondRole = '';
							roleNotice = 'Your second role was cleared because it is now your main role.';
						}
					}} />
				<p aria-live="polite" class="hint">{roleNotice}</p>
				<details open={!!start?.secondRole}>
					<summary>I can fill a second role</summary>
					<RoleCards name="second_role" legend="Second role" help="Your team can put you here if your main role is filled." roles={game.roles} noneHint="Main role only" unavailable={bestRole} bind:value={secondRole} />
				</details>
			</section>

			<section id="weekly-hours" hidden={step !== 'hours'}>
				<p>Pick your usual hours. You choose each practice separately.</p>
				<details open={!timeZone}>
					<summary>{timeZone ? zoneLabel(timeZone) : 'Choose a time zone'} · Change</summary>
					<p class="hint" id="zone-help">Changing your time zone keeps the same local clock hours.</p>
					<TimeZonePicker zones={data.timeZones} bind:value={timeZone} describedby="zone-help" />
				</details>
				<p class="hint">Teammates can see when a practice fits your hours.</p>
				{#if precision && PrecisionGrid}
					<PrecisionGrid {slots} onselect={(selection) => (precision = selection)} />
				{:else}
					<WeeklyHours bind:ranges />
				{/if}
				<button class="text-button" type="button" disabled={loadingGrid} onclick={togglePrecision}>{loadingGrid ? 'Loading individual hours…' : precision ? 'Edit time ranges' : 'Edit individual hours'}</button>
				{#if slots.length && !hasLongRange}
					<p class="notice warn">Practices last two hours. Your usual week has no two-hour stretch. You can still save and browse all times.</p>
				{/if}
			</section>

			{#snippet questions()}
				{#each game.questions as question (question.key)}
					{@const name = `q_${question.key}`}
					<label class="question" for={name}>{question.label}{question.required ? '' : ' (optional)'}</label>
					{#if question.help}<p class="hint">{question.help}</p>{/if}
					{#if question.type === 'choice'}
						<select id={name} {name} bind:value={answers[question.key]}>
							<option value="">Choose…</option>
							{#each question.options as option (option)}<option value={option}>{option}</option>{/each}
						</select>
					{:else}
						<input id={name} {name} type="text" maxlength={question.maxLength} bind:value={answers[question.key]} />
					{/if}
				{/each}
			{/snippet}

			{#if game.questions.length}
				{#if hasDetails || step === 'details'}
					<section hidden={step !== 'details'}>{@render questions()}</section>
				{:else}
					<details hidden={step !== 'hours'}><summary>More game details (optional)</summary>{@render questions()}</details>
				{/if}
			{/if}

			{#if step === 'hours' || step === 'details'}
				<div class="mobile-preview"><WeeklyPreview {slots} account={accountName} role={roleLabel(bestRole)} game={game.name} /></div>
			{/if}

			{#if problem || errors.length}
				<div class="notice bad" role="alert" tabindex="-1" bind:this={alert}>
					{#if problem}<p>{problem}</p>{/if}
					{#each errors as [field, message] (field)}
						{#if field === 'form'}<p>{message}</p>
						{:else}<button type="button" class="text-button" onclick={() => fixField(field)}>{message}</button>{/if}
					{/each}
				</div>
			{/if}
			<div class="actions">
				{#if last}
					<button type="submit" class="button" disabled={saving}>{saving ? 'Saving…' : start ? 'Save changes' : 'Save profile'}</button>
				{:else if step !== 'account' || account}
					<button type="button" class="button" onclick={forward}>Continue to {labels[stages[stages.indexOf(step) + 1]]?.toLowerCase()}</button>
				{/if}
			</div>
		</form>
	</div>

	{#if step === 'overview' || step === 'hours' || step === 'details'}
		<aside class:overview-preview={step === 'overview'}><WeeklyPreview {slots} account={accountName} role={roleLabel(bestRole)} game={game.name} /></aside>
	{:else}
		<aside class="guide" aria-label="Profile setup steps">
			<h2>Your match sheet</h2>
			<ol>
				{#each stages as stage (stage)}
					<li aria-current={step === stage ? 'step' : undefined}>{labels[stage]}</li>
				{/each}
			</ol>
		</aside>
	{/if}
</div>

<style>
	.match-sheet { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 2rem; align-items: start; }
	.task { min-width: 0; }
	aside { min-width: 0; border-left: 1px solid var(--rule); padding-left: 2rem; }
	.guide { border-top: 4px solid var(--selection); padding-top: 1rem; }
	.guide ol { padding-inline-start: 1.375rem; }
	.guide li { padding: .5rem 0; border-bottom: 1px solid var(--rule); }
	.guide [aria-current] { color: var(--brand); font-weight: 700; }
	.progress { display: flex; justify-content: space-between; align-items: center; gap: 1rem; min-height: 44px; border-bottom: 1px solid var(--border); padding-bottom: .375rem; margin-bottom: 1.5rem; font-weight: 700; }
	.team-name { color: var(--brand); font-weight: 700; }
	details { margin-block: .75rem; }
	summary { min-height: 44px; line-height: 44px; font-weight: 700; }
	.question { display: block; font-weight: 700; margin-top: .875rem; }
	.actions { margin-top: 1.25rem; }
	.actions .button { min-width: min(16rem, 100%); }
	.notice .text-button { color: inherit; text-align: left; }
	.overview { border-top: 1px solid var(--border); margin: 1.25rem 0; }
	.overview div { display: grid; grid-template-columns: 1fr auto; gap: 0 1rem; border-bottom: 1px solid var(--rule); padding: .5rem 0; }
	.overview dt { font-weight: 700; }
	.overview dd { margin: 0; overflow-wrap: anywhere; }
	.overview button { grid-column: 2; grid-row: 1 / 3; }
	.mobile-preview { display: none; }
	@media (max-width: 959px) {
		.match-sheet { display: block; max-width: 42.5rem; margin: auto; }
		aside { display: none; }
		.overview-preview { display: block; margin-top: 1.5rem; border: 0; padding: 0; }
		.mobile-preview { display: block; margin-block: 1.25rem; }
	}
	@media (max-width: 480px) { .actions .button { width: 100%; } }
</style>
