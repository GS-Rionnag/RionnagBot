/** Each team's Discord server picture, fetched in the background and kept for a while. */
import type { TeamDiscord } from '../features/teams/discord.ts';

const FRESH_MS = 60 * 60_000;
/** After a failure, try again sooner than a success would be refreshed. */
const RETRY_MS = 2 * 60_000;
const WAIT_MS = 1_500;
/** What Discord uses for an icon: 32 hex digits, with an a_ prefix when it is animated. */
const HASH = /^(?:a_)?[0-9a-f]{32}$/;

const cache = new Map<string, { url: string | null; until: number }>();

export const forgetIcons = () => cache.clear();

/** The picture to show, or null when there is none or it has not been fetched yet. */
export const cachedIcon = (guildId: string) => cache.get(guildId)?.url ?? null;

async function fetchOne(guildId: string, discord: Pick<TeamDiscord, 'guild'>) {
	try {
		const icon = (await discord.guild(guildId))?.icon;
		const url = icon && HASH.test(icon)
			? `https://cdn.discordapp.com/icons/${guildId}/${icon}.png?size=128` : null;
		cache.set(guildId, { url, until: Date.now() + FRESH_MS });
	} catch {
		cache.set(guildId, { url: cache.get(guildId)?.url ?? null, until: Date.now() + RETRY_MS });
	}
}

/** Fetches the pictures that are missing or old, giving Discord a moment to answer. */
export async function warmIcons(guildIds: readonly string[], discord: Pick<TeamDiscord, 'guild'>) {
	const stale = guildIds.filter((id) => (cache.get(id)?.until ?? 0) <= Date.now());
	if (!stale.length) return;
	let timer: NodeJS.Timeout | undefined;
	await Promise.race([
		Promise.allSettled(stale.map((id) => fetchOne(id, discord))),
		new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS); })
	]);
	clearTimeout(timer);
}
