/** Every feature the bot runs. A feature is global: it works in each server the bot is in. */
import type { Feature } from '../bot/types.ts';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { uwuifyFeature } from './uwuify/index.ts';

export function buildFeatures({ db, log }: { db: Db; log: Logger }): Feature[] {
	return [uwuifyFeature({ db, log })];
}
