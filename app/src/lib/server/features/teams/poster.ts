/** Sends waiting team log lines to each team's log channel, oldest first. */
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import type { TeamDiscord } from './discord.ts';

/** Lines per team in one round, so a long backlog cannot starve the others. */
const BATCH = 10;

export function createLogPoster(options: {
	db: Db;
	discord: Pick<TeamDiscord, 'post'>;
	log: Logger;
	now: () => number;
}) {
	const { db, discord, log, now } = options;
	let running: Promise<void> | undefined;

	async function round(): Promise<void> {
		const waiting = db
			.prepare(
				`SELECT DISTINCT t.guild_id AS guildId, t.log_channel_id AS channelId
				FROM team_log l JOIN teams t USING (guild_id)
				WHERE l.posted_at IS NULL AND t.inactive_since IS NULL
					AND t.log_channel_id IS NOT NULL`
			)
			.all() as { guildId: string; channelId: string }[];
		const lines = db.prepare(
			`SELECT id, text FROM team_log WHERE guild_id = ? AND posted_at IS NULL
			ORDER BY id LIMIT ${BATCH}`
		);
		const posted = db.prepare('UPDATE team_log SET posted_at = ? WHERE id = ?');
		for (const { guildId, channelId } of waiting) {
			for (const { id, text } of lines.all(guildId) as { id: number; text: string }[]) {
				try {
					await discord.post(channelId, text);
				} catch (error) {
					// Keep the order: this team waits for the next round.
					log.warn(`Could not post the team log of server ${guildId}`, error);
					break;
				}
				posted.run(now(), id);
			}
		}
	}

	return {
		/** One round. A call made while one is running waits for that one instead. */
		flush(): Promise<void> {
			running ??= round().finally(() => {
				running = undefined;
			});
			return running;
		},
		/** Resolves once no round is running. */
		async idle(): Promise<void> {
			await running?.catch(() => {});
		}
	};
}
