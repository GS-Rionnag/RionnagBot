<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import AccountPicker from '#lib/components/AccountPicker.svelte';
	import AvailabilityGrid from '#lib/components/AvailabilityGrid.svelte';
	import RoleCards from '#lib/components/RoleCards.svelte';
	import TimeZonePicker from '#lib/components/TimeZonePicker.svelte';
	import type { PageProps, SubmitFunction } from './$types';

	let { data, form }: PageProps = $props();

	const HEADINGS = {
		none: { title: (game: string) => `Sign up for ${game}`, button: 'Send application' },
		pending: { title: () => 'Edit your application', button: 'Save changes' },
		accepted: { title: () => 'Edit your profile', button: 'Save changes' },
		rejected: { title: (game: string) => `Apply again for ${game}`, button: 'Send application' }
	};

	const game = $derived(data.game);
	const heading = $derived(HEADINGS[data.status]);

	// Filled in once from the saved answers; after that the member's typing wins.
	const start = untrack(() => data.saved);
	let timeZone = $state(start?.timeZone ?? '');
	let bestRole = $state(start?.bestRole ?? '');
	let secondRole = $state(start?.secondRole ?? '');
	let account = $state('');
	let times = $state('');
	const answers = $state<Record<string, string>>(
		untrack(() =>
			Object.fromEntries(
				data.game.questions.map(({ key }) => [key, start?.answers[key] ?? ''])
			)
		)
	);

	$effect(() => {
		if (secondRole && secondRole === bestRole) secondRole = '';
	});

	let saving = $state(false);
	let offline = $state(false);
	let summary = $state<HTMLElement>();

	/** Every answer as it stands now, by the name errors are reported under. */
	const current = $derived<Record<string, string>>({
		account,
		time_zone: timeZone,
		best_role: bestRole,
		second_role: secondRole,
		availability: times,
		...Object.fromEntries(Object.entries(answers).map(([key, value]) => [`q_${key}`, value]))
	});
	let sent = $state<Record<string, string>>({});
	// A message goes away as soon as the answer it is about changes.
	const errors = $derived<Record<string, string>>(
		Object.fromEntries(
			Object.entries<string>(form?.errors ?? {}).filter(
				([field]) => current[field] === sent[field]
			)
		)
	);
	const problems = $derived(Object.entries(errors));

	const submit: SubmitFunction = () => {
		sent = { ...current };
		saving = true;
		offline = false;
		return async ({ result, update }) => {
			if (result.type === 'error') {
				// Stay on the page: replacing it would throw away what was filled in.
				offline = true;
			} else {
				await update({ reset: false });
				// Fetch the new status, keeping everything typed.
				if (result.type === 'failure' && result.data?.stale) await invalidateAll();
			}
			saving = false;
			await tick();
			if (result.type === 'failure' || result.type === 'error') {
				summary?.focus();
				summary?.scrollIntoView({ block: 'center' });
			}
		};
	};
</script>

<svelte:head><title>{heading.title(game.name)} · RIONNAG eSports</title></svelte:head>

<p><a href={resolve('/dashboard')}>← Back to my dashboard</a></p>
<h1>{heading.title(game.name)}</h1>
<p class="hint">Fill in each step below, then press “{heading.button}” at the bottom.</p>

<noscript><p class="notice bad">This page needs JavaScript turned on.</p></noscript>

<form method="POST" use:enhance={submit} novalidate>
	<input type="hidden" name="expected_status" value={data.status} />

	<section class="card" id="field-account" aria-labelledby="step-account">
		<h2 id="step-account"><span class="step">1</span> {game.account.label}</h2>
		<p class="hint">{game.account.help}</p>
		<AccountPicker saved={start?.account ?? null} bind:value={account} />
		{#if errors.account}<p class="field-error">{errors.account}</p>{/if}
	</section>

	<section class="card" id="field-time_zone" aria-labelledby="step-zone">
		<h2 id="step-zone"><span class="step">2</span> {game.fields.time_zone.label}</h2>
		<p class="hint" id="help-zone">{game.fields.time_zone.help}</p>
		<TimeZonePicker zones={data.timeZones} bind:value={timeZone} describedby="help-zone" />
		{#if errors.time_zone}<p class="field-error">{errors.time_zone}</p>{/if}
	</section>

	<section class="card" aria-labelledby="step-roles">
		<h2 id="step-roles"><span class="step">3</span> Your role</h2>
		<RoleCards
			name="best_role"
			legend={game.fields.best_role.label}
			help={game.fields.best_role.help}
			roles={game.roles}
			bind:value={bestRole}
			error={errors.best_role}
		/>
		<div class="gap"></div>
		<RoleCards
			name="second_role"
			legend={game.fields.second_role.label}
			help={game.fields.second_role.help}
			roles={game.roles}
			noneHint="Main role only"
			unavailable={bestRole}
			bind:value={secondRole}
			error={errors.second_role}
		/>
	</section>

	<section class="card" id="field-availability" aria-labelledby="step-times">
		<h2 id="step-times"><span class="step">4</span> {game.fields.availability.label}</h2>
		<p class="hint">{game.fields.availability.help}</p>
		<AvailabilityGrid slots={start?.slots ?? []} bind:chosen={times} />
		{#if errors.availability}<p class="field-error">{errors.availability}</p>{/if}
	</section>

	{#if game.questions.length}
		<section class="card" aria-labelledby="step-more">
			<h2 id="step-more"><span class="step">5</span> A few more questions</h2>
			{#each game.questions as question (question.key)}
				{@const name = `q_${question.key}`}
				<div class="question" id="field-{name}">
					<label for={name}>{question.label}{question.required ? '' : ' (optional)'}</label>
					{#if question.help}<p class="hint">{question.help}</p>{/if}
					{#if question.type === 'choice'}
						<select id={name} {name} bind:value={answers[question.key]}>
							<option value="">Choose…</option>
							{#each question.options as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					{:else}
						<input
							id={name}
							{name}
							type="text"
							maxlength={question.maxLength}
							bind:value={answers[question.key]}
						/>
					{/if}
					{#if errors[name]}<p class="field-error">{errors[name]}</p>{/if}
				</div>
			{/each}
		</section>
	{/if}

	<div class="finish">
		{#if offline}
			<div class="notice bad" role="alert" tabindex="-1" bind:this={summary}>
				Could not save. Check your connection and press the button again.
			</div>
		{:else if problems.length}
			<div class="notice bad" role="alert" tabindex="-1" bind:this={summary}>
				<strong>Not saved yet. Please fix this:</strong>
				<ul>
					{#each problems as [field, text] (field)}
						<li>
							{#if field === 'form'}
								{text}
							{:else}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a href="#field-{field}">{text}</a>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
		<div class="buttons">
			<button type="submit" class="button" disabled={saving}>
				{saving ? 'Saving…' : heading.button}
			</button>
			<a class="button secondary" href={resolve('/dashboard')}>Cancel</a>
		</div>
	</div>
</form>

<style>
	.step {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		margin-right: 0.35rem;
		border-radius: 50%;
		font-size: 0.95rem;
		color: var(--on-brand);
		background: var(--brand);
	}
	section {
		scroll-margin-top: 0.75rem;
	}
	.gap {
		height: 1.25rem;
	}
	.question + .question {
		margin-top: 1rem;
	}
	.question label {
		display: block;
		margin-bottom: 0.25rem;
		font-weight: 700;
	}
	.finish ul {
		margin: 0.5rem 0 0;
		padding-left: 1.25rem;
	}
	.finish a:not(.button) {
		color: inherit;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.buttons button {
		flex: 1;
		min-width: 12rem;
	}
</style>
