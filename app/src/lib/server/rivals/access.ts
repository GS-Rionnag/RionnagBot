import { SCRIM_GAME } from '#lib/scrims.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';

export function canSearchAccounts(discordId: string) {
	const { db, teams } = getServices();
	return teams.store.teamsOf(discordId).length > 0 || !!getProfile(db, discordId, SCRIM_GAME);
}
