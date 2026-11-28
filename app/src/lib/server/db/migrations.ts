import { initial } from './001-initial.ts';
import { optionalSecondRole } from './002-optional-second-role.ts';
import { scrims } from './003-scrims.ts';
import { discordDelivery } from './004-discord.ts';
import { advertDestination } from './005-advert-destination.ts';
import type { Db } from './index.ts';

/** Append only. The position in this list is the schema version. */
export const MIGRATIONS: readonly string[] = [
	initial,
	optionalSecondRole,
	scrims,
	discordDelivery,
	advertDestination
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
