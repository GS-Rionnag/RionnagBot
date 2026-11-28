/** Commands are global, so any server that adds the bot has them. None is registered per server. */
import { Routes, type REST, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { CommandSync } from '../config.ts';
import type { Logger } from '../log.ts';
import type { LoadedFeatures } from './features.ts';

type Body = RESTPostAPIChatInputApplicationCommandsJSONBody;

export interface CommandApi {
	/** Add or update one global command; every other command stays. */
	upsert(body: Body): Promise<unknown>;
	/** Make the global command list exactly these. */
	replace(bodies: Body[]): Promise<unknown>;
	/** Remove every command registered to one server. */
	clearGuild(guildId: string): Promise<unknown>;
}

export function restCommandApi(rest: Pick<REST, 'post' | 'put'>, applicationId: string): CommandApi {
	return {
		upsert: (body) => rest.post(Routes.applicationCommands(applicationId), { body }),
		replace: (body) => rest.put(Routes.applicationCommands(applicationId), { body }),
		clearGuild: (guildId) =>
			rest.put(Routes.applicationGuildCommands(applicationId, guildId), { body: [] })
	};
}

/**
 * `upsert` adds and updates our commands. `replace` also deletes any other global command and
 * the per-server commands of the old design in every server the bot is in.
 */
export async function syncCommands(
	api: CommandApi,
	{ commands }: LoadedFeatures,
	mode: CommandSync,
	log: Logger,
	guildIds: string[]
): Promise<void> {
	if (mode === 'off') return;
	const bodies = [...commands.values()].map(
		({ definition }): Body => ({ dm_permission: false, ...definition })
	);
	if (mode === 'upsert') {
		for (const body of bodies) {
			try {
				await api.upsert(body);
				log.info(`Synced /${body.name}`);
			} catch (error) {
				log.warn(`Command sync failed for /${body.name}`, error);
			}
		}
		return;
	}
	try {
		await api.replace(bodies);
		log.info(`Synced ${bodies.length} global commands`);
	} catch (error) {
		// Keep the old commands rather than leaving servers with none.
		log.warn('Command sync failed', error);
		return;
	}
	for (const guildId of guildIds) {
		try {
			await api.clearGuild(guildId);
		} catch (error) {
			log.warn(`Could not clear the commands of server ${guildId}`, error);
		}
	}
}
