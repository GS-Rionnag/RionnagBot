/**
 * Keeps Discord matching the database: owner auto-accept, pending roles, review posts, DMs and
 * deletions. One pass at a time, on a timer and whenever something changes. It runs only while
 * the bot is on.
 */
import type { Config } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import type { RionnagDiscord } from './discord.ts';
import { deliverNotifications, emptyTrash, removeExpiredNotifications } from './notify/deliver.ts';
import { planNotifications } from './notify/plan.ts';
import type { GuildOwner } from './owner.ts';
import { acceptOwnerApplications } from './review/store.ts';
import { syncReviews } from './review/sync.ts';
import { grantPendingRoles } from './roles.ts';
import { createWarnOnce } from './warn.ts';

const AUDIT_SECONDS = 300;

export interface RuntimeDeps {
	db: Db;
	discord: RionnagDiscord;
	config: Pick<Config, 'publicOrigin' | 'reviewChannels' | 'dmRecipients'>;
	guildOwner: GuildOwner;
	log: Logger;
	now?: () => number;
}

export interface Runtime {
	/** Something changed: run a pass now, or straight after the current one. */
	poke(): void;
	/** Waits for the current pass. No further pass runs. */
	stop(): Promise<void>;
}

export function startRionnagRuntime(deps: RuntimeDeps, everyMs = 15_000): Runtime {
	const { db, discord, config, guildOwner, log } = deps;
	const { publicOrigin, reviewChannels: channels, dmRecipients: recipients } = config;
	const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
	const warn = createWarnOnce(log);
	let stopped = false;
	let again = false;
	let running: Promise<void> | undefined;
	let nextAudit = -Infinity;

	const stage = async (name: string, work: () => unknown) => {
		if (stopped) return;
		try {
			await work();
		} catch (error) {
			warn(`stage:${name}`, `The ${name} step failed; it will be retried`, error);
		}
	};

	/** The owner's ID, asked only when something needs it. */
	const owner = async () => {
		const needed = db
			.prepare(
				`SELECT 1 FROM applications WHERE status = 'pending'
					OR (review_message_id IS NOT NULL AND review_state IS NOT status)
				UNION ALL SELECT 1 FROM scrim_owner_events
				UNION ALL SELECT 1 FROM notifications LIMIT 1`
			)
			.get();
		return needed ? await guildOwner() : null;
	};

	const pass = async () => {
		let ownerId: string | null = null;
		let known = false;
		await stage('owner', async () => {
			ownerId = await owner();
			known = ownerId !== null;
			if (ownerId) acceptOwnerApplications(db, ownerId, now());
		});
		await stage('role', () => grantPendingRoles(db, discord, warn));
		await stage('review', () =>
			syncReviews({ db, discord, channels, publicOrigin, warn, canPublish: known })
		);
		await stage('notification', async () => {
			// Adverts are still tracked while the owner is unknown or has nothing pending.
			planNotifications(db, { now: now(), ownerId });
			const id = ownerId ?? (await owner());
			if (!id) return;
			await deliverNotifications({
				db, discord, recipients, publicOrigin, ownerId: id, now: now(), warn
			});
		});
		await stage('expiry', () => removeExpiredNotifications(db, discord, now(), warn));
		await stage('deletion', () => emptyTrash(db, discord, warn));
		await stage('private channel audit', async () => {
			const current = now();
			if (current < nextAudit) return;
			nextAudit = current + AUDIT_SECONDS;
			for (const { channelId, message } of await discord.auditPrivateChannels()) {
				warn(`privacy:${channelId}:${message}`, message);
			}
		});
	};

	const poke = () => {
		if (stopped) return;
		if (running) {
			again = true;
			return;
		}
		again = false;
		running = pass().finally(() => {
			running = undefined;
			if (again) poke();
		});
	};

	const dms =
		recipients === 'all'
			? 'DMs go to every member'
			: recipients.length
				? `DMs go only to ${recipients.length} listed members`
				: 'DMs are off';
	log.info(`Rionnag runtime started: ${dms} (DM_RECIPIENTS)`);
	const timer = setInterval(poke, everyMs);
	timer.unref();
	poke();
	return {
		poke,
		async stop() {
			stopped = true;
			clearInterval(timer);
			await running;
		}
	};
}
