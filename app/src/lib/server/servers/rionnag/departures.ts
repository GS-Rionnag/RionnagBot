/** Leaving the Rionnag server deletes everything the site holds about that member. */
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { recordDeparture } from './scrims/booking.ts';

const HOUR_MS = 3_600_000;
/** From this many members up, "everyone left" is treated as a fault, not a fact. */
const SUSPICIOUS = 3;

export function removeMember(db: Db, discordId: string, now = Math.floor(Date.now() / 1000)): boolean {
	const remove = db.transaction(() => {
		recordDeparture(db, discordId, now);
		// The advert queue keeps its roster as JSON, which the cascade cannot reach.
		// updated_at stays: the sender reads it as the time it claimed the advert.
		const key = `$."${discordId.replace(/\D/g, '')}"`;
		db.prepare(
			`UPDATE advert_queue SET lineup = json_remove(lineup, @key)
			WHERE json_type(lineup, @key) IS NOT NULL`
		).run({ key });
		// Every other table about a member cascades from this row.
		return db.prepare('DELETE FROM members WHERE discord_id=?').run(discordId).changes > 0;
	});
	return remove.immediate();
}

/**
 * Catches up on departures the bot did not see. Data is kept whenever Discord cannot give a
 * clear answer, and nothing is deleted if it claims that everyone is gone, which is what a
 * wrong server setting would look like.
 */
export async function removeDepartedMembers(
	db: Db,
	isMember: (discordId: string) => Promise<boolean>,
	log: Logger
): Promise<number> {
	const ids = db.prepare('SELECT discord_id FROM members').pluck().all() as string[];
	const gone: string[] = [];
	let answered = 0;
	let failure: unknown;
	for (const id of ids) {
		try {
			if (!(await isMember(id))) gone.push(id);
			answered++;
		} catch (error) {
			failure = error;
		}
	}
	if (answered < ids.length) {
		log.warn(`Could not check ${ids.length - answered} members; their data is kept`, failure);
	}
	if (answered >= SUSPICIOUS && gone.length === answered) {
		log.warn(
			`Discord says all ${answered} checked members left, so nothing was deleted. ` +
				'Check RIONNAG_GUILD_ID and that the bot is in the server.'
		);
		return 0;
	}
	const removed = gone.filter((id) => removeMember(db, id)).length;
	if (removed) log.info(`Deleted the site data of ${removed} departed members`);
	return removed;
}

/** Checks now and then hourly. Returns a function that stops the checks. */
export function watchDepartures(
	db: Db,
	isMember: (discordId: string) => Promise<boolean>,
	log: Logger,
	everyMs = HOUR_MS
): () => void {
	let busy = false;
	const check = async () => {
		if (busy) return;
		busy = true;
		try {
			await removeDepartedMembers(db, isMember, log);
		} catch (error) {
			log.warn('Could not check for members who left', error);
		} finally {
			busy = false;
		}
	};
	void check();
	const timer = setInterval(check, everyMs);
	timer.unref();
	return () => clearInterval(timer);
}
