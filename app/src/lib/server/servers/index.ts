import type { ServerModule } from '../bot/types.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { rionnagModule, type RionnagDeps } from './rionnag/index.ts';
import { thirdEyeModule } from './third_eye/index.ts';

export function buildModules(
	config: Pick<Config, 'publicOrigin'>,
	db: Db,
	log: Logger,
	rionnag: RionnagDeps
): ServerModule[] {
	return [rionnagModule(config, db, log, rionnag), thirdEyeModule()];
}
