/**
 * What a DM says right now. `notable` means it is worth sending to someone who has had no DM
 * about this time yet. A DM already sent is edited to whatever is current, unless it carries
 * an `alert` the member has not had: Discord does not notify for edits, so that news is sent
 * as a new DM in place of the old one.
 */
import { ROLE_LABELS, SCRIM_GAME, SCRIM_ROLES } from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import type { Game } from '../../../forms/games.ts';
import { getProfile } from '../../../profiles/store.ts';
import type { Message } from '../discord.ts';
import { availableStarts, eligibleMember, volunteersAt } from '../scrims/eligibility.ts';
import { fullTeam, selectLineup, type Player } from '../scrims/lineup.ts';
import { opponentSnapshot } from '../scrims/opponents.ts';
import { plainText } from '../text.ts';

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
	players: (Pick<Player, 'discordId' | 'displayName' | 'role'> & { status: 'playing' | 'withdrawn' })[];
}

/** The confirmed booking for a time, or else the most recently cancelled one. */
function bookingAt(db: Db, start: number): Booking | undefined {
	const session = db
		.prepare(
			`SELECT id, status FROM scrim_sessions WHERE game = ? AND starts_at = ?
			ORDER BY status = 'confirmed' DESC, id DESC LIMIT 1`
		)
		.get(SCRIM_GAME, start) as { id: number; status: Booking['status'] } | undefined;
	if (!session) return;
	const players = db
		.prepare(
			`SELECT p.discord_id AS discordId, m.display_name AS displayName, p.role, p.status
			FROM session_players p JOIN members m USING (discord_id)
			WHERE p.session_id = ? ORDER BY m.display_name, m.discord_id`
		)
		.all(session.id) as Booking['players'];
	return { ...session, players };
}

const roster = (players: readonly Pick<Player, 'displayName' | 'role'>[]) =>
	SCRIM_ROLES.flatMap((role) =>
		players
			.filter((player) => player.role === role)
			.map((player) => `${ROLE_LABELS[role]}: ${plainText(player.displayName)}`)
	);

export function scrimNotice(
	db: Db,
	discordId: string,
	start: number,
	options: { now: number; ownerId: string | null; publicOrigin: string }
): Notice {
	const { now, ownerId, publicOrigin } = options;
	const time = `<t:${start}:F>`;
	const link = (label: string, path: string) => `[${label}](${publicOrigin}${path})`;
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

	const booking = bookingAt(db, start);
	const confirmed = booking?.status === 'confirmed';
	const mine = booking?.players.find((player) => player.discordId === discordId);
	const volunteers = volunteersAt(db, start);
	const lineup = selectLineup(volunteers);
	const ready = fullTeam(lineup);
	const joined = volunteers.some((player) => player.discordId === discordId);
	const adverts = opponentSnapshot(db, now).get(start) ?? [];
	const opponents = adverts.length
		? `${adverts.length} opponent advert${adverts.length === 1 ? '' : 's'} (${adverts
				.slice(0, 5)
				.map((a) => plainText(`${a.rankMinimum} to ${a.rankMaximum}`))
				.join(', ')})`
		: 'No opponent advert right now';
	const isOwner = discordId === ownerId;

	if (confirmed && isOwner) {
		const playing = booking.players.filter((player) => player.status === 'playing');
		const short = !fullTeam(playing);
		const news = short && `short:${booking.id}`;
		return notice(news, short ? 'A player cannot make it' : 'Scrim confirmed', short ? BAD : GOOD, [
			...roster(playing),
			...booking.players
				.filter((player) => player.status === 'withdrawn')
				.map((player) => `Cannot make it: ${plainText(player.displayName)}`),
			link('Manage on the site', '/owner/scrims#bookings')
		]);
	}
	if (confirmed) {
		const bookings = link('Your scrims', '/scrims#my-scrims');
		if (mine?.status === 'playing') {
			return notice(`confirmed:${booking.id}`, 'Scrim confirmed', GOOD, [
				`You are playing ${ROLE_LABELS[mine.role]}.`,
				'If you cannot make it, say so on the site.',
				bookings
			]);
		}
		return mine
			? notice(false, 'You cannot make it', QUIET, ['You withdrew from this scrim.', bookings])
			: notice(false, 'This time is booked', QUIET, [link('See other times', '/scrims')]);
	}
	if (isOwner && ready && start > now) {
		// One alert per time, however often the team stops and starts being ready.
		return notice('ready', 'A team is ready to confirm', ACT, [
			...roster(lineup),
			opponents,
			link('Confirm on the site', '/owner/scrims')
		]);
	}
	if (booking && !joined && (mine || isOwner)) {
		// The owner did the cancelling, so it is no news to them.
		const playing = mine?.status === 'playing';
		const news = playing && (isOwner || `cancelled:${booking.id}`);
		return notice(news, 'Scrim cancelled', BAD, [link('See other times', '/scrims')]);
	}
	if (start <= now) return notice(false, 'This time has started', QUIET, []);

	const open = link('Open on the site', `/scrims?at=${start}#slot-${start}`);
	const filled = `${lineup.length}/6 in`;
	if (joined) {
		const role = lineup.find((player) => player.discordId === discordId)?.role;
		return notice(false, 'You are in', GOOD, [
			role ? `Your role: ${ROLE_LABELS[role]}.` : 'Waiting for a free role.',
			`${filled}. The owner confirms once the team is full.`,
			open
		]);
	}
	if (ready) return notice(false, 'The team for this time is full', QUIET, [open]);
	if (!adverts.length) return notice(false, 'No opponent advert right now', QUIET, [filled, open]);

	const profile = eligibleMember(db, discordId) && getProfile(db, discordId, SCRIM_GAME);
	const fits =
		profile && availableStarts(profile.availability, profile.timeZone, now).has(start);
	if (!fits) {
		return notice(false, 'This time no longer fits your weekly times', QUIET, [filled, open]);
	}
	return notice(true, 'A scrim fits you', ACT, [
		`${filled} · ${opponents}`,
		link('Join on the site', `/scrims?at=${start}#slot-${start}`)
	]);
}

export function decisionMessage(
	game: Game,
	decision: 'accepted' | 'rejected',
	publicOrigin: string
): Message {
	const accepted = decision === 'accepted';
	return card(accepted ? 'Application accepted' : 'Application not accepted', accepted ? GOOD : QUIET, [
		accepted
			? `Your ${game.name} application was accepted. Welcome!`
			: `Your ${game.name} application was not accepted. You can change it and apply again.`,
		`[Open your dashboard](${publicOrigin}/dashboard)`
	]);
}
