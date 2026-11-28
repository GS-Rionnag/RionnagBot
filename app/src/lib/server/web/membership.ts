/** Is a Discord user currently in the RIONNAG server? Asked over REST with the bot token. */
import { DiscordAPIError, RESTJSONErrorCodes, Routes, type REST } from 'discord.js';
import type { Logger } from '../log.ts';

export type Membership = 'member' | 'not_member' | 'unknown';
/** `fresh` skips the cache and never answers from it. */
export type MembershipChecker = (discordId: string, fresh?: boolean) => Promise<Membership>;

export function createMembershipChecker(options: {
	fetchMember: (discordId: string) => Promise<boolean>;
	ttlMs?: number;
	now?: () => number;
	log?: Logger;
}): MembershipChecker {
	const { fetchMember, ttlMs = 60_000, now = Date.now, log } = options;
	const cache = new Map<string, { answer: Membership; at: number }>();
	return async (discordId, fresh = false) => {
		const known = cache.get(discordId);
		if (!fresh && known && now() - known.at < ttlMs) return known.answer;
		try {
			const answer = (await fetchMember(discordId)) ? 'member' : 'not_member';
			cache.set(discordId, { answer, at: now() });
			return answer;
		} catch (error) {
			log?.warn('Membership check failed', error);
			return fresh ? 'unknown' : (known?.answer ?? 'unknown');
		}
	};
}

export function restFetchMember(
	rest: Pick<REST, 'get'>,
	guildId: string
): (discordId: string) => Promise<boolean> {
	const absent: unknown[] = [RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser];
	return async (discordId) => {
		try {
			await rest.get(Routes.guildMember(guildId, discordId));
			return true;
		} catch (error) {
			if (error instanceof DiscordAPIError && absent.includes(error.code)) return false;
			throw error;
		}
	};
}
