/**
 * What happens when the bot leaves a server. The team is inactive and its open scrims are
 * cancelled; its data is kept for 30 days so that inviting the bot again and running `/setup`
 * brings it back.
 */
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import type { TeamDiscord } from './discord.ts';
import type { TeamHooks } from './hooks.ts';
import type { TeamStore } from './store.ts';
import type { RoleSync } from './sync.ts';

export const PURGE_AFTER_SECONDS = 30 * 86400;

/** Everything a team owns. A blocked team keeps only its own row, so the block stays. */
const TEAM_TABLES = [
	'team_members',
	'team_log',
	'host_votes',
	'scrim_sessions',
	'scrim_advert_seen',
	'scrim_ready_times',
	'advert_items',
	'outreach',
	'conversations'
];

export function createLifecycle(options: {
	db: Db;
	store: TeamStore;
	discord: TeamDiscord;
	sync: RoleSync;
	hooks: TeamHooks;
	log: Logger;
	now: () => number;
}) {
	const { db, store, discord, sync, hooks, log, now } = options;

	async function deactivate(guildId: string): Promise<void> {
		const left = db
			.transaction((): boolean => {
				const at = now();
				const changed = db
					.prepare(
						`UPDATE teams SET inactive_since = ?,
							status = CASE status WHEN 'blocked' THEN 'blocked' ELSE 'inactive' END
						WHERE guild_id = ? AND inactive_since IS NULL`
					)
					.run(at, guildId);
				if (!changed.changes) return false;
				db.prepare(
					`UPDATE scrim_sessions SET status = 'cancelled', cancelled_at = ?
					WHERE guild_id = ? AND status = 'confirmed' AND ends_at > ?`
				).run(at, guildId, at);
				db.prepare('DELETE FROM host_votes WHERE guild_id = ?').run(guildId);
				return true;
			})
			.immediate();
		if (left) await hooks.onTeamInactive.run(guildId);
	}

	return {
		deactivate,

		/** Deletes the data of teams that have been gone for 30 days. Returns how many. */
		purge(): number {
			return db
				.transaction((): number => {
					const due = db
						.prepare('SELECT guild_id FROM teams WHERE inactive_since <= ?')
						.pluck()
						.all(now() - PURGE_AFTER_SECONDS) as string[];
					let purged = 0;
					for (const guildId of due) {
						// Queues the removal of any DM about this team's times.
						db.prepare('DELETE FROM notifications WHERE subject LIKE ?').run(
							`scrim:${guildId}:%`
						);
						if (store.get(guildId)?.status === 'blocked') {
							for (const table of TEAM_TABLES) {
								db.prepare(`DELETE FROM ${table} WHERE guild_id = ?`).run(guildId);
							}
						} else {
							purged += db.prepare('DELETE FROM teams WHERE guild_id = ?').run(guildId).changes;
						}
					}
					return purged;
				})
				.immediate();
		},

		/**
		 * Catches up on what happened while the bot was offline. `present` is the servers the
		 * gateway reports; a team is only given up when Discord also says the bot is not there.
		 */
		async reconcile(present: ReadonlySet<string>): Promise<void> {
			const active = db
				.prepare('SELECT guild_id FROM teams WHERE inactive_since IS NULL')
				.pluck()
				.all() as string[];
			for (const guildId of active) {
				try {
					if (present.has(guildId)) await sync.reconcileDepartures(guildId);
					else if (!(await discord.guild(guildId))) await deactivate(guildId);
				} catch (error) {
					log.warn(`Could not check server ${guildId}`, error);
				}
			}
		}
	};
}

export type Lifecycle = ReturnType<typeof createLifecycle>;
