/**
 * Each team's scrims: what happens when players come and go, and the background round that keeps
 * Discord matching the database. Only the bot starts the background round.
 */
import type { AdvertConfig, DmRecipients } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { createWarnOnce } from '../../warn.ts';
import { createBoard } from '../adverts/board.ts';
import {
	createOutreach, type OutreachEnd, type OutreachSeed, type OutreachSettings
} from '../adverts/outreach.ts';
import { createAdvertSync } from '../adverts/sync.ts';
import { hookList } from '../teams/hooks.ts';
import type { TeamStore } from '../teams/store.ts';
import { createAutomation } from './automation.ts';
import {
	cancelBooking, confirmBooking, confirmedAt, lineupKey, memberBookings, withdraw,
	type BookingResult
} from './booking.ts';
import { volunteersAt } from './eligibility.ts';
import { selectLineup } from './lineup.ts';
import { deliverNotifications, emptyTrash, removeExpiredNotifications } from './notify/deliver.ts';
import type { DmDiscord } from './notify/discord.ts';
import { planNotifications } from './notify/plan.ts';
import { startRuntime, type Runtime } from './runtime.ts';

export interface RoundOptions {
	/** Sends, edits and removes the players' DMs. */
	discord: DmDiscord;
	recipients: DmRecipients;
	everyMs?: number;
}

export function createScrims(options: {
	db: Db;
	store: Pick<TeamStore, 'get' | 'log' | 'setBlocked'>;
	log: Logger;
	publicOrigin: string;
	/** Whether members who could play are told when an opponent advert appears. */
	opponentDms: boolean;
	/** The combined advert's settings. Without a channel there is no advert. */
	advert?: Partial<AdvertConfig>;
	/** Limits on the messages to opponents. */
	outreach?: OutreachSettings;
	/** Called after the sidecar has been given something to do. */
	wakeSidecar?: () => unknown;
	/** Tells the bot process to look for changes committed by the web API. */
	onChanged?: () => unknown;
	now?: () => number;
}) {
	const { db, store, log, publicOrigin, now = () => Math.floor(Date.now() / 1000) } = options;
	const advert = { channelId: null, ...options.advert };
	const board = createBoard(db, { ...advert, log: store.log });
	const adverts = createAdvertSync({ db, board, settings: advert });
	const outreach = createOutreach({ db, log: store.log, settings: options.outreach });
	const automation = createAutomation({ db, board, outreach, log: store.log });
	/** What the conversations feature listens to. */
	const hooks = {
		/** A message to an opponent was queued: `(seed)`. Awaited by the round. */
		onOutreach: hookList<[seed: OutreachSeed]>('outreach', log),
		/** An outreach is over: `(end)`. */
		onOutreachEnded: hookList<[end: OutreachEnd]>('outreach end', log)
	};
	let runtime: Runtime | undefined;

	/** Something about a scrim time changed. Prompt the round locally or through the wake link. */
	const changed = () => {
		runtime?.poke();
		void options.onChanged?.();
	};

	/** The line Managers get when a confirmed scrim loses a player. */
	function shortOfPlayer(guildId: string, userId: string, startsAt: number): void {
		store.log(
			guildId,
			`<@${userId}> can no longer play the scrim at <t:${startsAt}:F>. ` +
				'Managers: find a replacement or cancel it.'
		);
	}

	/** Withdraws a player from one of the team's confirmed scrims and tells its Managers. */
	function withdrawFrom(guildId: string, userId: string, sessionId: number): BookingResult {
		return db
			.transaction((): BookingResult => {
				const at = now();
				const result = withdraw(db, guildId, userId, sessionId, at);
				if (result === 'ok') {
					const startsAt = db
						.prepare('SELECT starts_at FROM scrim_sessions WHERE id = ?')
						.pluck()
						.get(sessionId) as number;
					shortOfPlayer(guildId, userId, startsAt);
				}
				return result;
			})
			.immediate();
	}

	/** Brings the advert up to date with what is listed. */
	function advertise(): void {
		board.dropStarted(now());
		if (adverts.sync(now())) void options.wakeSidecar?.();
	}

	async function tellEnded(ended: OutreachEnd[]): Promise<void> {
		for (const end of ended) await hooks.onOutreachEnded.run(end);
	}

	/** Looks for opponents for every full time and lists the rest. */
	async function automate(): Promise<void> {
		const { asked, ended } = automation.pass(now());
		if (asked.length) void options.wakeSidecar?.();
		await tellEnded(ended);
		for (const seed of asked) await hooks.onOutreach.run(seed);
	}

	/** Runs a change that may end outreach, then lets the listeners and the round know. */
	function change<T>(work: (at: number, ended: OutreachEnd[]) => T): T {
		const ended: OutreachEnd[] = [];
		const result = db.transaction(() => work(now(), ended)).immediate();
		void tellEnded(ended);
		changed();
		return result;
	}

	function endTeamOutreach(
		guildId: string,
		reason: 'blocked' | 'inactive',
		at: number,
		ended: OutreachEnd[]
	): void {
		for (const row of outreach.openRows(guildId)) outreach.end(row, reason, at, ended);
	}

	return {
		board,
		hooks,
		changed,

		/** What is being done to find an opponent for a time. */
		search(guildId: string, startsAt: number): { advertNumber: number | null; asked: boolean } {
			const item = board
				.listed(now())
				.find((item) => item.guildId === guildId && item.startsAt === startsAt);
			return {
				advertNumber: item?.number ?? null,
				asked: Boolean(outreach.openAt(guildId, startsAt))
			};
		},

		/** One automation pass and an advert update, without the DMs. */
		async advance(): Promise<void> {
			await automate();
			advertise();
		},

		/**
		 * Confirms a full time for its six players, takes it off the advert and ends its
		 * outreach. `by` and `opponentId` are Discord IDs; the caller checks that `by` may
		 * confirm for this team. With `expectedLineup` (see `lineupKey`), a lineup that has
		 * changed since the Manager saw it is refused.
		 */
		confirmScrim(
			guildId: string,
			startsAt: number,
			by: string,
			opponentId: string | null = null,
			expectedLineup?: string
		): BookingResult {
			return change((at, ended): BookingResult => {
				const key =
					expectedLineup ?? lineupKey(selectLineup(volunteersAt(db, guildId, startsAt)));
				const result = confirmBooking(db, guildId, by, startsAt, key, at, opponentId);
				if (result !== 'ok') return result;
				store.log(guildId, `<@${by}> confirmed the scrim at <t:${startsAt}:F>.`);
				db.prepare('DELETE FROM scrim_ready_times WHERE guild_id = ? AND starts_at = ?').run(
					guildId,
					startsAt
				);
				board.removeItem(guildId, startsAt, at);
				const asked = outreach.openAt(guildId, startsAt);
				if (asked) outreach.end(asked, 'confirmed', at, ended);
				return result;
			});
		},

		/** Cancels the team's confirmed scrim at this time. Its players are told by DM. */
		cancelScrim(guildId: string, startsAt: number, by: string): 'ok' | 'not_booked' {
			return change((at): 'ok' | 'not_booked' => {
				const session = confirmedAt(db, guildId, startsAt);
				if (!session || cancelBooking(db, guildId, session.id, at) !== 'ok') {
					return 'not_booked';
				}
				store.log(guildId, `<@${by}> cancelled the scrim at <t:${startsAt}:F>.`);
				return 'ok';
			});
		},

		/**
		 * An outreach's conversation closed without a scrim: the next matching advert may be
		 * asked. False when there was none open.
		 */
		endOutreach(guildId: string, startsAt: number): boolean {
			return change((at, ended) => {
				const row = outreach.openAt(guildId, startsAt);
				if (row) outreach.end(row, 'closed', at, ended);
				return Boolean(row);
			});
		},

		/** Takes a team off the advert and stops its outreach until it is unblocked. */
		blockTeam(guildId: string): boolean {
			return change((at, ended) => {
				if (!store.get(guildId)) return false;
				store.setBlocked(guildId, true);
				board.removeTeam(guildId, at);
				endTeamOutreach(guildId, 'blocked', at, ended);
				return true;
			});
		},

		unblockTeam(guildId: string): boolean {
			return change(() => {
				if (!store.get(guildId)) return false;
				store.setBlocked(guildId, false);
				return true;
			});
		},

		/** The bot left the server. */
		teamInactive(guildId: string): void {
			change((at, ended) => {
				db.prepare('DELETE FROM scrim_ready_times WHERE guild_id = ?').run(guildId);
				board.removeTeam(guildId, at);
				endTeamOutreach(guildId, 'inactive', at, ended);
			});
		},

		/**
		 * The team's rank range changed: listed times follow it, and a message not yet sent is
		 * withdrawn, so that opponents are looked for again with the new range.
		 */
		rangeChanged(guildId: string): void {
			change((at, ended) => {
				board.refreshRanks();
				for (const row of outreach.openRows(guildId)) {
					const queued = db
						.prepare("SELECT 1 FROM sidecar_outbox WHERE id = ? AND status = 'queued'")
						.get(row.outboxId);
					if (queued) outreach.end(row, 'range_changed', at, ended);
				}
			});
		},

		/** A player says they cannot make a confirmed scrim. */
		withdraw(guildId: string, userId: string, sessionId: number): BookingResult {
			const result = withdrawFrom(guildId, userId, sessionId);
			changed();
			return result;
		},

		/** Someone is no longer on the team: they leave its confirmed scrims too. */
		memberRemoved(guildId: string, userId: string): void {
			for (const booking of memberBookings(db, guildId, userId, now())) {
				if (booking.status === 'confirmed' && booking.playerStatus === 'playing') {
					withdrawFrom(guildId, userId, booking.id);
				}
			}
			changed();
		},

		/** Starts the background round. The returned function stops it. */
		start({ discord, recipients, everyMs }: RoundOptions): () => Promise<void> {
			const warn = createWarnOnce(log);
			const dms =
				recipients === 'all'
					? 'DMs go to every member'
					: recipients.length
						? `DMs go only to ${recipients.length} listed members`
						: 'DMs are off';
			log.info(`Scrim round started: ${dms} (DM_RECIPIENTS)`);
			const started = startRuntime(
				[
					['automation', automate],
					['advert', advertise],
					[
						'notification planning',
						() => planNotifications(db, { now: now(), opponentAlerts: options.opponentDms })
					],
					[
						'notification delivery',
						() =>
							deliverNotifications({
								db,
								discord,
								recipients,
								publicOrigin,
								now: now(),
								warn
							})
					],
					['expiry', () => removeExpiredNotifications(db, discord, now(), warn)],
					['deletion', () => emptyTrash(db, discord, warn)]
				],
				warn,
				everyMs
			);
			runtime = started;
			return async () => {
				if (runtime === started) runtime = undefined;
				await started.stop();
			};
		},

		/** Resolves once the round has nothing left to do. */
		async idle(): Promise<void> {
			await runtime?.idle();
		}
	};
}

export type Scrims = ReturnType<typeof createScrims>;
