/** Every feature the bot runs. A feature is global: it works in each server the bot is in. */
import type { Feature } from '../bot/types.ts';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { teamsFeature, type Teams } from './teams/index.ts';
import { uwuifyFeature } from './uwuify/index.ts';

export function buildFeatures(options: {
	db: Db;
	log: Logger;
	teams: Teams;
	publicOrigin: string;
	ownerDiscordId: string | null;
	/** Built with the rest of the services, which it shares. */
	conversations?: Feature;
}): Feature[] {
	const { db, log, teams, publicOrigin, ownerDiscordId, conversations } = options;
	const features = [uwuifyFeature({ db, log }), teamsFeature(teams, { publicOrigin, ownerDiscordId })];
	return conversations ? [...features, conversations] : features;
}
