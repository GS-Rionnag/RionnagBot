/**
 * The rebuild tool's commands. The CLI in tools/rebuild.ts only builds the dependencies.
 * Every command reads the live server first; changing commands need the hash of a reviewed plan,
 * and recompute the plan so that what runs is exactly what was reviewed.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acquireLock, botLockName, siteLockName } from '../../../instance.ts';
import type { Logger } from '../../../log.ts';
import { applyChanges } from './apply.ts';
import { buildInventory, fetchActivity, formatInventory } from './inventory.ts';
import { loadLayout, proposeLayout, type LayoutSpec, type Target } from './layout.ts';
import { describeChange, formatTarget, planChanges, planHash, type Change } from './plan.ts';
import { applyRoleReset, formatRoleReset, planRoleReset, type MemberReset } from './reset.ts';
import { applySiteReset, planSiteReset, type SiteReset } from './site-reset.ts';
import { fetchSnapshot, type Rest, type Snapshot } from './snapshot.ts';

export interface RebuildDeps {
	rest: Rest;
	guildId: string;
	/** Private output folder, data/servers/rionnag/rebuild. */
	outDir: string;
	layoutPath: string;
	databasePath: string;
	log: Logger;
	/** Printed to the console: the owner reads this. */
	print(text: string): void;
	now?: () => Date;
}

/** Exit codes: 0 done, 1 refused or failed. */
export type Outcome = 0 | 1;

export function writePrivate(outDir: string, name: string, content: string): string {
	mkdirSync(outDir, { recursive: true });
	const path = join(outDir, name);
	writeFileSync(path, content, 'utf8');
	return path;
}

const stamp = (deps: RebuildDeps) => (deps.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');

export async function inventoryCommand(deps: RebuildDeps, options: { cap: number }): Promise<Outcome> {
	const { rest, guildId, outDir, log, print } = deps;
	log.info('Reading roles, channels and members');
	const snapshot = await fetchSnapshot(rest, guildId, { members: true });
	let done = 0;
	const total = snapshot.channels.length;
	const activity = await fetchActivity(rest, snapshot, {
		cap: options.cap,
		progress: () => {
			done += 1;
			if (done % 10 === 0) log.info(`Counted ${done} of about ${total} channels`);
		}
	});
	const inventory = buildInventory(snapshot, activity, deps.now?.());
	const text = formatInventory(inventory);
	writePrivate(outDir, 'inventory.json', JSON.stringify(inventory, null, '\t'));
	const path = writePrivate(outDir, 'inventory.txt', text);
	print(text);
	print(`Saved to ${path} (and inventory.json). Nothing on the server was changed.`);
	return 0;
}

/** IDs created by earlier runs, by ref (`new:<kind>:<key>`). */
function readCreated(outDir: string): Map<string, string> {
	const path = join(outDir, 'created.json');
	if (!existsSync(path)) return new Map();
	return new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>));
}

interface Planned {
	spec: LayoutSpec;
	snapshot: Snapshot;
	target: Target;
	changes: Change[];
	errors: string[];
	hash: string;
	created: Map<string, string>;
}

async function computePlan(deps: RebuildDeps, members: boolean): Promise<Planned> {
	const spec = loadLayout(deps.layoutPath);
	const created = readCreated(deps.outDir);
	const snapshot = await fetchSnapshot(deps.rest, deps.guildId, { members });
	const keys = Object.fromEntries([...created].map(([ref, id]) => [ref.replace(/^new:/, ''), id]));
	const target = proposeLayout(spec, snapshot, keys);
	const { changes, errors } = planChanges(target, snapshot);
	return { spec, snapshot, target, changes, errors, hash: planHash({ guild: snapshot.guild.id, changes }), created };
}

const numbered = (lines: string[]) => lines.map((line, i) => `  ${String(i + 1).padStart(3)}. ${line}`);

export async function planCommand(deps: RebuildDeps): Promise<Outcome> {
	const { print } = deps;
	const plan = await computePlan(deps, false);
	const lines = [
		'NEW LAYOUT',
		formatTarget(plan.target, plan.snapshot),
		`CHANGES (${plan.changes.length})`,
		...numbered(plan.changes.map((c) => describeChange(c, plan.snapshot, plan.target)))
	];
	if (plan.errors.length) {
		lines.push('', 'CANNOT RUN until these are fixed:', ...plan.errors.map((e) => `  - ${e}`));
	} else if (plan.changes.length) {
		lines.push(
			'',
			`Plan hash: ${plan.hash}`,
			'Nothing has been changed. After the owner approves this exact list, run:',
			`  npm run rebuild -- apply --confirm ${plan.hash}`
		);
	} else lines.push('', 'The server already matches the layout. Nothing to change.');
	const text = `${lines.join('\n')}\n`;
	const path = writePrivate(deps.outDir, 'plan.txt', text);
	print(text);
	print(`Saved to ${path}.`);
	return plan.errors.length ? 1 : 0;
}

export async function applyCommand(deps: RebuildDeps, confirm: string | undefined): Promise<Outcome> {
	const { print, log, outDir } = deps;
	const plan = await computePlan(deps, false);
	if (plan.errors.length) {
		print(`Refused: the plan has problems. Run plan to see them.\n${plan.errors.join('\n')}`);
		return 1;
	}
	if (!plan.changes.length) {
		print('The server already matches the layout. Nothing to change.');
		return 0;
	}
	if (confirm !== plan.hash) {
		print(
			confirm
				? `Refused: the plan is now ${plan.hash}, not ${confirm}. The server or the layout changed ` +
						'since it was reviewed. Run plan again and review the new list.'
				: 'Refused: --confirm <hash> is required. Run plan, review the list, then confirm its hash.'
		);
		return 1;
	}
	const when = stamp(deps);
	writePrivate(outDir, `before-${when}.json`, JSON.stringify(plan.snapshot, null, '\t'));
	const save = () =>
		writePrivate(outDir, 'created.json', JSON.stringify(Object.fromEntries(plan.created), null, '\t'));
	let failure: unknown;
	try {
		await applyChanges(deps.rest, deps.guildId, plan.changes, {
			log,
			created: plan.created,
			record: save,
			describe: (change) => describeChange(change, plan.snapshot, plan.target)
		});
	} catch (error) {
		failure = error;
	}
	const after = await fetchSnapshot(deps.rest, deps.guildId, { members: false });
	const parentOf = (snapshot: Snapshot) => new Map(snapshot.channels.map((c) => [c.id, c.parentId]));
	const before = parentOf(plan.snapshot);
	const now = parentOf(after);
	writePrivate(
		outDir,
		`mapping-${when}.json`,
		JSON.stringify(
			{
				hash: plan.hash,
				complete: !failure,
				created: Object.fromEntries(plan.created),
				channels: [...now].map(([id, parent]) => ({ id, parentBefore: before.get(id) ?? null, parentAfter: parent })),
				deletedCategories: [...before.keys()].filter((id) => !now.has(id))
			},
			null,
			'\t'
		)
	);
	if (failure) {
		log.error('The run stopped at the change above; nothing after it was sent', failure);
		print('Stopped part-way. Run plan again: it lists only what is left, and nothing is created twice.');
		return 1;
	}
	print(`Done: ${plan.changes.length} changes. The old layout is saved in before-${when}.json.`);
	return 0;
}

export async function resetRolesCommand(
	deps: RebuildDeps,
	options: { confirm?: string }
): Promise<Outcome> {
	if (!options.confirm) return runRoleReset(deps);
	const lease = await acquireLock(siteLockName(deps.databasePath));
	if (!lease) {
		deps.print('Refused: stop the app before confirming the role and website reset.');
		return 1;
	}
	try {
		const botLease = await acquireLock(botLockName(deps.databasePath));
		if (!botLease) {
			deps.print('Refused: stop the bot before confirming the role and website reset.');
			return 1;
		}
		try {
			return await runRoleReset(deps, options.confirm);
		} finally {
			await botLease.release();
		}
	} finally {
		await lease.release();
	}
}

async function runRoleReset(deps: RebuildDeps, approval?: string): Promise<Outcome> {
	const { print, log, outDir } = deps;
	const plan = await computePlan(deps, true);
	const pending = plan.errors.length > 0 || plan.changes.length > 0;
	const roles = planRoleReset(plan.snapshot, plan.spec.finalDeleteRoles);
	if (pending) {
		// Until the layout is applied, old channel permissions still use the roles it deletes.
		roles.errors = roles.errors.filter((error) => !error.includes('still used by the permissions'));
		roles.deleteRoles = plan.spec.finalDeleteRoles.filter((id) =>
			plan.snapshot.roles.some((role) => role.id === id)
		);
	}
	const site = readSite(deps);
	const reviewed = { guild: plan.snapshot.guild.id, owner: plan.snapshot.guild.ownerId, roles, site };
	const hash = planHash(reviewed);
	const details = writePrivate(outDir, 'role-reset-details.json', JSON.stringify({ hash, ...reviewed }, null, '\t'));
	const lines = [
		pending
			? 'ROLE RESET PREVIEW (cannot run yet: it is the very last step)'
			: 'ROLE RESET (the final pass)',
		formatRoleReset(roles, plan.snapshot),
		`Review the member and role IDs and the website reset manifest in ${details}.`,
		site
			? 'Website: wipe all logins, profiles, availability, applications, votes, bookings and notifications ' +
				`for everyone, including the owner. ${site.counts.members} members, ${site.counts.applications} applications, ` +
				`${site.counts.host_votes} votes and ${site.counts.scrim_sessions} bookings.`
			: 'Website: no site database exists.'
	];
	if (roles.errors.length) {
		lines.push('', 'CANNOT RUN until these are fixed:', ...roles.errors.map((e) => `  - ${e}`));
	}
	if (pending) {
		lines.push(
			'',
			`Refused: the layout still has ${plan.changes.length} changes` +
				`${plan.errors.length ? ' and problems' : ''}. Apply the layout first; this preview cannot be confirmed.`
		);
	}
	const text = `${lines.join('\n')}\n`;
	writePrivate(outDir, 'role-reset-plan.txt', text);
	print(text);
	if (pending || roles.errors.length) return 1;
	if (confirm(approval, hash, print, 'reset-roles')) {
		if (site) {
			const db = new Database(deps.databasePath, { fileMustExist: true });
			try {
				db.pragma('busy_timeout = 5000');
				db.pragma('foreign_keys = ON');
				if (!applySiteReset(db, site)) {
					print('Refused: the website changed during confirmation. Preview the reset again.');
					return 1;
				}
			} finally {
				db.close();
			}
			print('Website: all member site data was reset.');
		}

		const when = stamp(deps);
		const removed: MemberReset[] = [];
		await applyRoleReset(deps.rest, deps.guildId, roles, {
			log,
			record: (member) => {
				removed.push(member);
				// Kept so the owner can give someone their roles back by hand.
				writePrivate(outDir, `role-reset-${when}.json`, JSON.stringify(removed, null, '\t'));
			}
		});
		print(`Done. Removed roles are listed in role-reset-${when}.json.`);
		return 0;
	}
	return approval ? 1 : 0;
}

/** Reads the site database without creating or upgrading it. */
function readSite(deps: RebuildDeps): SiteReset | null {
	if (!existsSync(deps.databasePath)) return null;
	const db = new Database(deps.databasePath, { readonly: true, fileMustExist: true });
	try {
		db.pragma('busy_timeout = 5000');
		return db.transaction(() => planSiteReset(db))();
	} finally {
		db.close();
	}
}

/** True when the given hash matches; otherwise prints how to confirm and returns false. */
function confirm(given: string | undefined, hash: string, print: (text: string) => void, command: string) {
	if (given === hash) return true;
	print(
		given
			? `Refused: the plan is now ${hash}, not ${given}. Something changed since it was reviewed; review it again.`
			: `Plan hash: ${hash}\nNothing has been changed. After the owner approves, run:\n  npm run rebuild -- ${command} --confirm ${hash}`
	);
	return false;
}
