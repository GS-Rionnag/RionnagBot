/** The Third Eye only. `/uwuify` moves here in G5; until then it has no features. */
import type { ServerModule } from '../../bot/types.ts';

export function thirdEyeModule(): ServerModule {
	return { key: 'third_eye', intents: [], commands: [], components: [], events: {} };
}
