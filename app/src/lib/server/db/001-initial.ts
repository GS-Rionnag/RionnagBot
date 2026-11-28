/**
 * Initial schema. One file holds both the app's tables and the sidecar's feed and
 * advert queue, so confirming a scrim and queueing its advert is one transaction.
 * The Node app owns migrations; the sidecar waits for user_version before using them.
 *
 * Discord IDs are TEXT. Times are Unix seconds. Weekdays are 0 (Monday) to 6.
 * Never edit this file after release: add a new migration instead.
 */
export const initial = `
CREATE TABLE members (
	discord_id TEXT PRIMARY KEY,
	username TEXT NOT NULL,
	display_name TEXT NOT NULL,
	avatar_hash TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE web_sessions (
	token_hash TEXT PRIMARY KEY,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX web_sessions_member ON web_sessions(discord_id);

CREATE TABLE profiles (
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	game TEXT NOT NULL,
	account_uid TEXT,
	account_name TEXT,
	time_zone TEXT NOT NULL,
	best_role TEXT NOT NULL,
	second_role TEXT NOT NULL,
	answers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers)),
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (discord_id, game)
) STRICT;

-- One application per member and game; resubmitting updates the row.
CREATE TABLE applications (
	id INTEGER PRIMARY KEY,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	game TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
	account_uid TEXT NOT NULL,
	submitted_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	decided_at INTEGER,
	decided_by TEXT,
	review_channel_id TEXT,
	review_message_id TEXT,
	UNIQUE (discord_id, game)
) STRICT;
CREATE UNIQUE INDEX applications_active_account ON applications(game, account_uid)
	WHERE status IN ('pending', 'accepted');

-- A block belongs to its start day in the member's own time zone.
-- end_minute above 1440 means it ends the next day.
CREATE TABLE availability (
	discord_id TEXT NOT NULL,
	game TEXT NOT NULL,
	day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 6),
	start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
	end_minute INTEGER NOT NULL,
	CHECK (end_minute > start_minute AND end_minute - start_minute <= 1440),
	PRIMARY KEY (discord_id, game, day, start_minute),
	FOREIGN KEY (discord_id, game) REFERENCES profiles(discord_id, game) ON DELETE CASCADE
) STRICT;

CREATE TABLE host_votes (
	game TEXT NOT NULL,
	starts_at INTEGER NOT NULL,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	role TEXT,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (game, starts_at, discord_id)
) STRICT;
CREATE INDEX host_votes_member ON host_votes(discord_id);

CREATE TABLE scrim_sessions (
	id INTEGER PRIMARY KEY,
	game TEXT NOT NULL,
	starts_at INTEGER NOT NULL,
	ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
	status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
	confirmed_by TEXT NOT NULL,
	confirmed_at INTEGER NOT NULL,
	cancelled_at INTEGER
) STRICT;
CREATE UNIQUE INDEX scrim_sessions_confirmed ON scrim_sessions(game, starts_at)
	WHERE status = 'confirmed';

CREATE TABLE session_players (
	session_id INTEGER NOT NULL REFERENCES scrim_sessions(id) ON DELETE CASCADE,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	role TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('playing', 'withdrawn')),
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (session_id, discord_id)
) STRICT;
CREATE INDEX session_players_member ON session_players(discord_id);

-- One DM per member per subject (for example 'session:12'), edited as it changes.
CREATE TABLE notifications (
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	subject TEXT NOT NULL,
	channel_id TEXT,
	message_id TEXT,
	state TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'undeliverable', 'deleted')),
	expires_at INTEGER,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (discord_id, subject)
) STRICT;

CREATE TABLE feed_messages (
	message_id TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL,
	guild_id TEXT,
	author_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	content TEXT NOT NULL,
	embeds TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(embeds)),
	url TEXT NOT NULL,
	revision INTEGER NOT NULL DEFAULT 1,
	extraction TEXT NOT NULL DEFAULT 'pending'
		CHECK (extraction IN ('pending', 'parsed', 'llm', 'none', 'failed')),
	extractor_version TEXT,
	updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX feed_messages_pending ON feed_messages(created_at) WHERE extraction = 'pending';

CREATE TABLE feed_offers (
	message_id TEXT NOT NULL REFERENCES feed_messages(message_id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	rank_minimum TEXT NOT NULL,
	rank_maximum TEXT NOT NULL,
	starts_at INTEGER NOT NULL,
	ends_at INTEGER CHECK (ends_at IS NULL OR ends_at > starts_at),
	PRIMARY KEY (message_id, position)
) STRICT;
CREATE INDEX feed_offers_start ON feed_offers(starts_at);

CREATE TABLE feed_history (
	channel_id TEXT PRIMARY KEY,
	last_message_id TEXT NOT NULL
) STRICT;

CREATE TABLE advert_queue (
	id INTEGER PRIMARY KEY,
	session_id INTEGER NOT NULL UNIQUE REFERENCES scrim_sessions(id) ON DELETE CASCADE,
	destination_channel_id TEXT,
	content TEXT NOT NULL,
	lineup TEXT NOT NULL CHECK (json_valid(lineup)),
	status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN
		('queued', 'sending', 'sent', 'uncertain', 'failed', 'cancelled', 'delete_pending', 'deleted')),
	requested_by TEXT NOT NULL,
	requested_at INTEGER NOT NULL,
	message_id TEXT,
	error TEXT,
	updated_at INTEGER NOT NULL
) STRICT;
`;
