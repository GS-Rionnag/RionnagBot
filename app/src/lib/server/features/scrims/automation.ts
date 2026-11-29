/**
 * What happens by itself when a team's time is full. One pass brings everything in line with the
 * database, so it does not matter what changed or whether a restart came between:
 * a full time is announced once in the team log, then an opponent advert's author is asked, or
 * else the time goes on the combined advert. Times that are no longer wanted leave both.
 */
import { isCandidateStart, SESSION_SECONDS } from '../../../scrims.ts';
import type { Db } from '../../db/index.ts';
import { expireQueued } from '../../link/outbox.ts';
import type { Board } from '../adverts/board.ts';
import type { Outreach, OutreachEnd, OutreachSeed, OutreachTeam } from '../adverts/outreach.ts';
import { confirmedAt, votedStarts } from './booking.ts';
import { volunteersAt } from './eligibility.ts';
import { fullTeam, selectLineup } from './lineup.ts';

interface Team extends OutreachTeam {
	status: 'active' | 'inactive' | 'blocked';
}

interface ReadyTime {
	team: Team;
	startsAt: number;
	/** An opponent is looked for: the team is not blocked and not already playing then. */
	wanted: boolean;
}

export interface Pass {
	/** Messages to opponents queued in this pass. */
	asked: OutreachSeed[];
	ended: OutreachEnd[];
}

const key = (guildId: string, startsAt: number) => `${guildId}:${startsAt}`;

export function createAutomation(options: {
	db: Db;
	board: Board;
	outreach: Outreach;
	log: (guildId: string, text: string) => void;
}) {
	const { db, board, outreach, log } = options;

	/** The full, unconfirmed times of every team the bot is with, soonest first. */
	function readyTimes(now: number): ReadyTime[] {
		const teams = db
			.prepare(
				`SELECT guild_id AS guildId, status, rank_min AS rankMin, rank_max AS rankMax
				FROM teams WHERE inactive_since IS NULL`
			)
			.all() as Team[];
		const playing = db.prepare(
			`SELECT 1 FROM scrim_sessions WHERE guild_id = ? AND status = 'confirmed'
				AND starts_at < ? AND ends_at > ?`
		);
		const ready: ReadyTime[] = [];
		for (const team of teams) {
			for (const startsAt of votedStarts(db, team.guildId, now)) {
				if (!isCandidateStart(startsAt, now) || confirmedAt(db, team.guildId, startsAt)) {
					continue;
				}
				if (!fullTeam(selectLineup(volunteersAt(db, team.guildId, startsAt)))) continue;
				const busy = playing.get(team.guildId, startsAt + SESSION_SECONDS, startsAt);
				ready.push({ team, startsAt, wanted: team.status !== 'blocked' && !busy });
			}
		}
		return ready.sort(
			(a, b) => a.startsAt - b.startsAt || a.team.guildId.localeCompare(b.team.guildId)
		);
	}

	/** Writes the team log line once each time a time becomes full. */
	function announce(ready: ReadyTime[], now: number): void {
		const known = db
			.prepare('SELECT guild_id AS guildId, starts_at AS startsAt FROM scrim_ready_times')
			.all() as { guildId: string; startsAt: number }[];
		const full = new Set(ready.map(({ team, startsAt }) => key(team.guildId, startsAt)));
		const forget = db.prepare(
			'DELETE FROM scrim_ready_times WHERE guild_id = ? AND starts_at = ?'
		);
		for (const { guildId, startsAt } of known) {
			if (!full.has(key(guildId, startsAt))) forget.run(guildId, startsAt);
		}
		const remember = db.prepare(
			`INSERT INTO scrim_ready_times(guild_id, starts_at, since) VALUES (?, ?, ?)
			ON CONFLICT DO NOTHING`
		);
		for (const { team, startsAt } of ready) {
			if (remember.run(team.guildId, startsAt, now).changes) {
				log(team.guildId, `<t:${startsAt}:F> has a full team (6/6).`);
			}
		}
	}

	/** Takes off the advert, and ends the outreach of, whatever is no longer wanted. */
	function withdrawUnwanted(
		wanted: ReadonlySet<string>,
		now: number,
		ended: OutreachEnd[]
	): void {
		const listed = db
			.prepare(
				`SELECT guild_id AS guildId, starts_at AS startsAt FROM advert_items
				WHERE status = 'listed' ORDER BY starts_at, number`
			)
			.all() as { guildId: string; startsAt: number }[];
		for (const { guildId, startsAt } of listed) {
			if (!wanted.has(key(guildId, startsAt))) board.removeItem(guildId, startsAt, now);
		}
		const status = db.prepare(
			'SELECT status FROM teams WHERE guild_id = ? AND inactive_since IS NULL'
		);
		for (const row of outreach.openRows()) {
			const team = status.pluck().get(row.guildId) as Team['status'] | undefined;
			if (row.startsAt <= now) outreach.end(row, 'past', now, ended);
			else if (!team) outreach.end(row, 'inactive', now, ended);
			else if (team === 'blocked') outreach.end(row, 'blocked', now, ended);
			else if (!wanted.has(key(row.guildId, row.startsAt))) {
				// A conversation that has begun stays open, so the Managers can tell the opponent.
				// Only a message that has not gone yet is withdrawn.
				const queued = db
					.prepare("SELECT 1 FROM sidecar_outbox WHERE id = ? AND status = 'queued'")
					.get(row.outboxId);
				if (queued) outreach.end(row, 'not_ready', now, ended);
				else if (outreach.unanswered(row, now)) outreach.end(row, 'expired', now, ended);
			} else if (outreach.unanswered(row, now)) outreach.end(row, 'expired', now, ended);
		}
	}

	return {
		pass(now: number): Pass {
			return db
				.transaction((): Pass => {
					const asked: OutreachSeed[] = [];
					const ended: OutreachEnd[] = [];
					expireQueued(db, now);
					outreach.settle(now, ended);
					const ready = readyTimes(now);
					announce(ready, now);
					const wanted = ready.filter((time) => time.wanted);
					withdrawUnwanted(
						new Set(wanted.map(({ team, startsAt }) => key(team.guildId, startsAt))),
						now,
						ended
					);
					board.refreshRanks();
					for (const { team, startsAt } of wanted) {
						const { guildId, rankMin, rankMax } = team;
						if (outreach.openAt(guildId, startsAt)) {
							board.removeItem(guildId, startsAt, now);
							continue;
						}
						const offer = outreach.candidate(team, startsAt, now);
						if (!offer) {
							board.listItem(
								{ guildId, startsAt, endsAt: startsAt + SESSION_SECONDS, rankMin, rankMax },
								now
							);
						} else if (outreach.hasRoom(now)) {
							board.removeItem(guildId, startsAt, now);
							asked.push(outreach.start(team, startsAt, offer, now));
						}
						// Otherwise it waits for the hourly limit, staying wherever it is.
					}
					return { asked, ended };
				})
				.immediate();
		}
	};
}

export type Automation = ReturnType<typeof createAutomation>;
