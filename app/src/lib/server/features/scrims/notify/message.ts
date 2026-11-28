/**
 * What a DM says right now. `notable` means it is worth sending to someone who has had no DM
 * about this time yet. A DM already sent is edited to whatever is current, unless it carries
 * an `alert` the member has not had: Discord does not notify for edits, so that news is sent
 * as a new DM in place of the old one.
 */
import { ROLE_LABELS, SCRIM_GAME } from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import { getProfile } from '../../../profiles/store.ts';
import { availableStarts, eligibleMember, volunteersAt } from '../eligibility.ts';
import { fullTeam, selectLineup, type Player } from '../lineup.ts';
import { opponentSnapshot } from '../opponents.ts';
import type { Message } from './discord.ts';
import { plainText } from './text.ts';

export interface Notice {
	notable: boolean;
	/** Names a piece of important news, such as `confirmed:12`. No spaces. */
	alert?: string;
	message: Message;
}

const GOOD = 0x23a55a;
const ACT = 0xf0b232;
const BAD = 0xda373c;
const QUIET = 0x80848e;

const card = (title: string, color: number, lines: string[]): Message => ({
	embeds: [{ title, color, description: lines.join('\n').slice(0, 4000) }]
});

interface Booking {
	id: number;
	status: 'confirmed' | 'cancelled';
	players: (Pick<Player, 'discordId' | 'role'> & { status: 'playing' | 'withdrawn' })[];
}

/** The team's confirmed booking for a time, or else the most recently cancelled one. */
function bookingAt(db: Db, guildId: string, start: number): Booking | undefined {
	const session = db
		.prepare(
			`SELECT id, status FROM scrim_sessions WHERE guild_id = ? AND starts_at = ?
			ORDER BY status = 'confirmed' DESC, id DESC LIMIT 1`
		)
		.get(guildId, start) as { id: number; status: Booking['status'] } | undefined;
	if (!session) return;
	const players = db
		.prepare(
			`SELECT discord_id AS discordId, role, status FROM session_players WHERE session_id = ?`
		)
		.all(session.id) as Booking['players'];
	return { ...session, players };
}

export function scrimNotice(
	db: Db,
	discordId: string,
	guildId: string,
	start: number,
	options: { now: number; publicOrigin: string }
): Notice {
	const { now, publicOrigin } = options;
	const time = `<t:${start}:F>`;
	const page = `${publicOrigin}/team/${guildId}/scrims`;
	const link = (label: string, suffix = '') => `[${label}](${page}${suffix})`;
	/** `news` is true for anything worth a first DM, or the name of an alert. */
	const notice = (
		news: boolean | string,
		title: string,
		color: number,
		lines: string[]
	): Notice => ({
		notable: Boolean(news),
		alert: typeof news === 'string' ? news : undefined,
		message: card(title, color, [time, ...lines])
	});

	const booking = bookingAt(db, guildId, start);
	const mine = booking?.players.find((player) => player.discordId === discordId);

	if (booking?.status === 'confirmed') {
		const bookings = link('Your scrims', '#my-scrims');
		if (mine?.status === 'playing') {
			return notice(`confirmed:${booking.id}`, 'Scrim confirmed', GOOD, [
				`You are playing ${ROLE_LABELS[mine.role]}.`,
				'If you cannot make it, say so on the site.',
				bookings
			]);
		}
		return mine
			? notice(false, 'You cannot make it', QUIET, ['You withdrew from this scrim.', bookings])
			: notice(false, 'This time is booked', QUIET, [link('See other times')]);
	}

	const volunteers = volunteersAt(db, guildId, start);
	const lineup = selectLineup(volunteers);
	const joined = volunteers.some((player) => player.discordId === discordId);
	if (mine && !joined) {
		const news = mine.status === 'playing' && `cancelled:${booking!.id}`;
		return notice(news, 'Scrim cancelled', BAD, [link('See other times')]);
	}
	if (start <= now) return notice(false, 'This time has started', QUIET, []);

	const slot = `?at=${start}#slot-${start}`;
	const open = link('Open on the site', slot);
	const filled = `${lineup.length}/6 in`;
	if (joined) {
		const role = lineup.find((player) => player.discordId === discordId)?.role;
		return notice(false, 'You are in', GOOD, [
			role ? `Your role: ${ROLE_LABELS[role]}.` : 'Waiting for a free role.',
			`${filled}. A manager confirms the scrim once the team is full.`,
			open
		]);
	}
	if (fullTeam(lineup)) return notice(false, 'The team for this time is full', QUIET, [open]);
	const adverts = opponentSnapshot(db, now).get(start) ?? [];
	if (!adverts.length) return notice(false, 'No opponent advert right now', QUIET, [filled, open]);

	const profile = eligibleMember(db, guildId, discordId) && getProfile(db, discordId, SCRIM_GAME);
	const fits =
		profile && availableStarts(profile.availability, profile.timeZone, now).has(start);
	if (!fits) {
		return notice(false, 'This time no longer fits your weekly times', QUIET, [filled, open]);
	}
	const ranks = adverts
		.slice(0, 5)
		.map((advert) => plainText(`${advert.rankMinimum} to ${advert.rankMaximum}`))
		.join(', ');
	const count = `${adverts.length} opponent advert${adverts.length === 1 ? '' : 's'}`;
	return notice(true, 'A scrim fits you', ACT, [
		`${filled} · ${count} (${ranks})`,
		link('Join on the site', slot)
	]);
}
