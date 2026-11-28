import type { Db } from '../db/index.ts';
import type { Identity } from './oauth.ts';

export interface Member {
	discordId: string;
	username: string;
	displayName: string;
	avatarHash: string | null;
}

export function upsertMember(db: Db, identity: Identity, nowS: number): void {
	db.prepare(
		`INSERT INTO members(discord_id, username, display_name, avatar_hash, created_at, updated_at)
		VALUES(@id, @username, @displayName, @avatar, @now, @now)
		ON CONFLICT(discord_id) DO UPDATE SET username=excluded.username,
			display_name=excluded.display_name, avatar_hash=excluded.avatar_hash,
			updated_at=excluded.updated_at`
	).run({ ...identity, now: nowS });
}

/**
 * Deletes everything the site holds about a person: profiles, sign-ins, memberships and votes
 * all go with this row. Take them off their teams first, so Discord roles follow.
 */
export function deleteMember(db: Db, discordId: string): void {
	db.prepare('DELETE FROM members WHERE discord_id=?').run(discordId);
}

export function getMember(db: Db, discordId: string): Member | null {
	const row = db
		.prepare(
			`SELECT discord_id AS discordId, username, display_name AS displayName,
			avatar_hash AS avatarHash FROM members WHERE discord_id=?`
		)
		.get(discordId);
	return (row as Member | undefined) ?? null;
}
