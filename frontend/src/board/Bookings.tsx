/** The viewer's confirmed scrims, and the Managers' controls. */
import { motion } from 'motion/react';
import { useState } from 'react';
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import { clock, dayLabel, localDate, range } from '../lib/format.ts';
import type { Board, Booking } from '../lib/types.ts';
import { Countdown } from '../ui/countdown.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { AlertIcon, RoleGlyph } from '../ui/icons.tsx';

type Act = (fields: Record<string, string>, done: string) => Promise<boolean>;

const when = (start: number, zone: string, end: number) =>
  `${dayLabel(localDate(start, zone))}, ${range(start, zone, end)}`;

function status(booking: Booking) {
  if (booking.status === 'cancelled') return 'Cancelled';
  return booking.playerStatus === 'withdrawn' ? 'You withdrew' : `Playing ${ROLE_LABELS[booking.role]}`;
}

export function Bookings({ bookings, zone, busy, act }: { bookings: Booking[]; zone: string; busy: boolean; act: Act }) {
  const [leaving, setLeaving] = useState<Booking | null>(null);
  const playing = (booking: Booking) => booking.status === 'confirmed' && booking.playerStatus === 'playing';
  const next = bookings.find(playing);
  return <section id="my-scrims" className="stack" aria-labelledby="mine">
    <h2 id="mine">Your scrims</h2>
    <div className="booking-list">
      {bookings.map((booking) => <motion.article layout key={booking.id}
        className={booking === next ? 'sky booking booking-next' : 'card booking'}>
        <div className="row row-between">
          <strong>{when(booking.startsAt, zone, booking.endsAt)}</strong>
          <span className="chip" data-role={playing(booking) ? booking.role : undefined}>
            {playing(booking) && <RoleGlyph role={booking.role} />}{status(booking)}
          </span>
        </div>
        {booking === next && <Countdown start={booking.startsAt} end={booking.endsAt} />}
        {playing(booking) && <div><button className="btn-quiet btn-small" onClick={() => setLeaving(booking)}>Can’t make it</button></div>}
      </motion.article>)}
    </div>
    <Dialog open={leaving !== null} title="Can’t make it?" onClose={() => setLeaving(null)}>
      {leaving && <>
        <p>You’ll give up your seat on {when(leaving.startsAt, zone, leaving.endsAt)}. Your Managers are told so they can find a replacement.</p>
        <div className="row">
          <button className="btn-danger" disabled={busy} onClick={async () => {
            if (await act({ intent: 'withdraw', session: String(leaving.id) }, 'You’ve withdrawn.')) setLeaving(null);
          }}>Withdraw from this scrim</button>
          <button onClick={() => setLeaving(null)}>Keep my seat</button>
        </div>
      </>}
    </Dialog>
  </section>;
}

export function ManagerDeck({ board, busy, act }: { board: Board; busy: boolean; act: Act }) {
  const [cancelling, setCancelling] = useState<number | null>(null);
  const ready = board.ready ?? [];
  const sessions = board.sessions ?? [];
  const zone = board.timeZone;
  const outreach = (item: (typeof ready)[number]) =>
    item.paused ? 'Advert and outreach are paused for your team.'
      : item.asked ? 'An opponent was contacted. Watch #scrim-requests in Discord.'
        : item.advertNumber ? `Listed on the scrim advert as #${item.advertNumber}.` : 'Waiting to be listed on the advert.';
  return <section id="team-scrims" className="stack" aria-labelledby="deck">
    <div className="row row-between">
      <h2 id="deck">Manager’s deck</h2>
      <span className="muted">{ready.length} ready to confirm, {sessions.length} confirmed</span>
    </div>
    <div className="deck">
      <div className="stack">
        <h3>Ready to confirm</h3>
        {!ready.length && <p className="muted">No full lineups are waiting.</p>}
        {ready.map((item) => <motion.article layout key={item.start} className="card stack ready-card">
          <strong>{dayLabel(localDate(item.start, zone))}, {range(item.start, zone)}</strong>
          <ul className="lineup-list">{item.players.map((player, index) => <li key={index} data-role={player.role}>
            <RoleGlyph role={player.role} title={ROLE_LABELS[player.role]} />{player.displayName}
          </li>)}</ul>
          <p className="muted small">{outreach(item)}</p>
          <button className="btn-primary" disabled={busy} onClick={() => void act(
            { intent: 'confirm', start: String(item.start), lineup: item.lineupKey },
            `Confirmed ${clock(item.start, zone)}. Players are told in Discord.`)}>
            Confirm this lineup
          </button>
        </motion.article>)}
      </div>
      <div className="stack">
        <h3>Confirmed</h3>
        {!sessions.length && <p className="muted">No confirmed scrims yet.</p>}
        {sessions.map((session) => <motion.article layout key={session.id} className="card stack">
          <strong>{when(session.startsAt, zone, session.endsAt)}</strong>
          {session.short && <p className="notice notice-error"><AlertIcon />This scrim is short a player.</p>}
          <ul className="lineup-list">{session.players.map((player, index) => <li key={index} data-role={player.role} data-withdrawn={player.status === 'withdrawn' || undefined}>
            <RoleGlyph role={player.role} title={ROLE_LABELS[player.role]} />{player.displayName}{player.status === 'withdrawn' && <span className="muted"> (withdrew)</span>}
          </li>)}</ul>
          <div><button className="btn-danger btn-small" onClick={() => setCancelling(session.startsAt)}>Cancel scrim</button></div>
        </motion.article>)}
      </div>
    </div>
    <Dialog open={cancelling !== null} title="Cancel this scrim?" onClose={() => setCancelling(null)}>
      {cancelling !== null && <>
        <p>The scrim on {dayLabel(localDate(cancelling, zone))} at {clock(cancelling, zone)} will be cancelled and its players told.</p>
        <div className="row">
          <button className="btn-danger" disabled={busy} onClick={async () => {
            if (await act({ intent: 'cancel', start: String(cancelling), confirm: 'yes' }, 'Scrim cancelled.')) setCancelling(null);
          }}>Cancel the scrim</button>
          <button onClick={() => setCancelling(null)}>Keep it</button>
        </div>
      </>}
    </Dialog>
  </section>;
}
