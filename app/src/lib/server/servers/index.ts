import type { ServerModule } from '../bot/types.ts';
import type { Config } from '../config.ts';
import { rionnagModule } from './rionnag/index.ts';
import { thirdEyeModule } from './third_eye/index.ts';

export function buildModules(config: Config): ServerModule[] {
	return [rionnagModule(config), thirdEyeModule()];
}
