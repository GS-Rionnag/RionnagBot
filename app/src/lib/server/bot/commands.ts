/** Sync globally available commands and commands installed directly in each guild. */
import { Routes, type REST, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { CommandSync } from '../config.ts';
import type { Logger } from '../log.ts';
import type { LoadedFeatures } from './features.ts';

type Body = RESTPostAPIChatInputApplicationCommandsJSONBody;

export interface CommandApi {
	/** Add or update one global command; every other command stays. */
	upsert(body: Body): Promise<unknown>;
	upsertGuild(guildId: string, body: Body): Promise<unknown>;
	/** Make the global command list exactly these. */
	replace(bodies: Body[]): Promise<unknown>;
	/** Make the guild command list exactly these. */
	replaceGuild(guildId: string, bodies: Body[]): Promise<unknown>;
}

export function restCommandApi(rest: Pick<REST, 'post' | 'put'>, applicationId: string): CommandApi {
	return {
		upsert: (body) => rest.post(Routes.applicationCommands(applicationId), { body }),
		upsertGuild: (guildId, body) =>
			rest.post(Routes.applicationGuildCommands(applicationId, guildId), { body }),
		replace: (body) => rest.put(Routes.applicationCommands(applicationId), { body }),
		replaceGuild: (guildId, body) =>
			rest.put(Routes.applicationGuildCommands(applicationId, guildId), { body })
	};
}

const guildBodies = ({ commands }: LoadedFeatures): Body[] =>
	[...commands.values()].filter(({ scope }) => scope === 'guild').map(({ definition }) => definition);

export async function syncGuildCommands(
	api: CommandApi,
	features: LoadedFeatures,
	log: Logger,
	guildId: string
): Promise<void> {
	for (const body of guildBodies(features)) {
		try {
			await api.upsertGuild(guildId, body);
			log.info(`Synced /${body.name} in a guild`);
		} catch (error) {
			log.warn(`Guild command sync failed for /${body.name}`, error);
		}
	}
}

/**
 * `upsert` adds and updates our commands. `replace` makes both registries match this build.
 */
export async function syncCommands(
	api: CommandApi,
	features: LoadedFeatures,
	mode: CommandSync,
	log: Logger,
	guildIds: string[]
): Promise<void> {
	if (mode === 'off') return;
	const bodies = [...features.commands.values()]
		.filter(({ scope }) => scope !== 'guild')
		.map(({ definition }): Body => ({ dm_permission: false, ...definition }));
	if (mode === 'upsert') {
		for (const body of bodies) {
			try {
				await api.upsert(body);
				log.info(`Synced /${body.name}`);
			} catch (error) {
				log.warn(`Command sync failed for /${body.name}`, error);
			}
		}
		for (const guildId of guildIds) await syncGuildCommands(api, features, log, guildId);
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
	const scoped = guildBodies(features);
	for (const guildId of guildIds) {
		try {
			await api.replaceGuild(guildId, scoped);
		} catch (error) {
			log.warn(`Could not replace the commands of server ${guildId}`, error);
		}
	}
}
