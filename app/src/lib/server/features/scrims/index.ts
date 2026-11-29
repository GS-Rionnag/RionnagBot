/**
 * Each team's scrims: what happens when players come and go, and the background round that keeps
 * Discord matching the database. The website and the bot share one `Scrims` object; only the
 * process running the bot starts its round.
 */
import type { AdvertConfig, DmRecipients } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { createWarnOnce } from '../../warn.ts';
import { createBoard } from '../adverts/board.ts';
import { createAdvertSync } from '../adverts/sync.ts';
import type { TeamStore } from '../teams/store.ts';
import { memberBookings, withdraw, type BookingResult } from './booking.ts';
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
	store: Pick<TeamStore, 'log'>;
	log: Logger;
	publicOrigin: string;
	/** Whether members who could play are told when an opponent advert appears. */
	opponentDms: boolean;
	/** The combined advert's settings. Without a channel there is no advert. */
	advert?: Partial<AdvertConfig>;
	/** Called after the sidecar has been given something to do. */
	wakeSidecar?: () => unknown;
	now?: () => number;
}) {
	const { db, store, log, publicOrigin, now = () => Math.floor(Date.now() / 1000) } = options;
	const advert = { channelId: null, ...options.advert };
	const board = createBoard(db, { ...advert, log: store.log });
	const adverts = createAdvertSync({ db, board, settings: advert });
	let runtime: Runtime | undefined;

	/** Something about a scrim time changed. Does nothing while the round is not running. */
	const changed = () => runtime?.poke();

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

	return {
		board,
		changed,

		/** The bot left the server. */
		teamInactive(guildId: string): void {
			board.removeTeam(guildId, now());
			changed();
		},

		/** The team's rank range changed. */
		rangeChanged(): void {
			board.refreshRanks();
			changed();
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
