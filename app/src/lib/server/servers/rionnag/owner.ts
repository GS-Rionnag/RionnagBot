import { Routes, type REST } from 'discord.js';
import type { Logger } from '../../log.ts';

export type GuildOwner = (fresh?: boolean) => Promise<string | null>;

export function restFetchOwner(rest: Pick<REST, 'get'>, guildId: string) {
	return async (): Promise<string> => {
		const guild = await rest.get(Routes.guild(guildId)) as { id?: string; owner_id?: string };
		if (guild?.id !== guildId || !guild.owner_id || !/^\d{17,20}$/.test(guild.owner_id)) {
			throw new Error('Discord returned an invalid guild owner');
		}
		return guild.owner_id;
	};
}

export function createGuildOwner(fetchOwner: () => Promise<string>, log: Logger): GuildOwner {
	let cached: { id: string | null; until: number } | undefined;
	return async (fresh = false) => {
		if (!fresh && cached && Date.now() < cached.until) return cached.id;
		try {
			const id = await fetchOwner();
			cached = { id, until: Date.now() + 60_000 };
			return id;
		} catch (error) {
			cached = { id: null, until: Date.now() + 10_000 };
			log.warn('Could not verify the RIONNAG guild owner', error);
			return null;
		}
	};
}
