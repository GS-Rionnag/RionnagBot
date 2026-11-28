/** Commands are registered to their own guild. There are no global feature commands. */
import { Routes, type REST, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { CommandSync } from '../config.ts';
import type { Logger } from '../log.ts';
import type { LoadedServer } from './registry.ts';

type Body = RESTPostAPIChatInputApplicationCommandsJSONBody;

export interface CommandApi {
	/** Add or update one command; every other command stays. */
	upsert(guildId: string, body: Body): Promise<unknown>;
	replaceGuild(guildId: string, bodies: Body[]): Promise<unknown>;
	replaceGlobal(bodies: Body[]): Promise<unknown>;
}

export function restCommandApi(rest: Pick<REST, 'post' | 'put'>, applicationId: string): CommandApi {
	return {
		upsert: (guildId, body) =>
			rest.post(Routes.applicationGuildCommands(applicationId, guildId), { body }),
		replaceGuild: (guildId, body) =>
			rest.put(Routes.applicationGuildCommands(applicationId, guildId), { body }),
		replaceGlobal: (body) => rest.put(Routes.applicationCommands(applicationId), { body })
	};
}

export async function syncCommands(
	api: CommandApi,
	servers: LoadedServer[],
	mode: CommandSync,
	log: Logger,
	onlyGuildId?: string
): Promise<void> {
	if (mode === 'off') return;
	for (const { profile, module } of servers) {
		if (onlyGuildId !== undefined && profile.guildId !== onlyGuildId) continue;
		const bodies = module.commands.map((c) => c.definition);
		try {
			if (mode === 'replace') await api.replaceGuild(profile.guildId, bodies);
			else for (const body of bodies) await api.upsert(profile.guildId, body);
			log.info(`Synced ${bodies.length} commands for ${profile.key} (${mode})`);
		} catch (error) {
			log.warn(`Command sync failed for ${profile.key}`, error);
		}
	}
	if (mode === 'replace' && onlyGuildId === undefined) {
		try {
			await api.replaceGlobal([]);
		} catch (error) {
			log.warn('Could not clear global commands', error);
		}
	}
}
