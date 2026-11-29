import { baseline } from './001-baseline.ts';
import { advertAction } from './002-advert-action.ts';
import { automation } from './003-automation.ts';
import { conversationRelays } from './004-conversations.ts';
import { extractionBudget } from './005-extraction-budget.ts';
import { intakeSessions } from './006-intake-sessions.ts';
import type { Db } from './index.ts';

/** Append only. The position in this list is the schema version. */
export const MIGRATIONS: readonly string[] = [
	baseline,
	advertAction,
	automation,
	conversationRelays,
	extractionBudget,
	intakeSessions
];

export function migrate(db: Db, migrations: readonly string[] = MIGRATIONS): number {
	const version = () => db.pragma('user_version', { simple: true }) as number;
	if (version() > migrations.length) {
		throw new Error(
			`Database version ${version()} is newer than this code (${migrations.length}); refusing to use it.`
		);
	}
	const step = db.transaction(() => {
		// Read inside the write lock so two openers cannot apply the same migration.
		const current = version();
		if (current >= migrations.length) return false;
		db.exec(migrations[current]);
		db.pragma(`user_version = ${current + 1}`);
		return true;
	});
	while (step.immediate());
	return version();
}
