-- The retired single-server site schema (user_version 5), as the rebuild tool finds it.
-- 001-initial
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

-- 002-optional-second-role
ALTER TABLE profiles ADD COLUMN second_role_optional TEXT;
UPDATE profiles SET second_role_optional = second_role;
ALTER TABLE profiles DROP COLUMN second_role;
ALTER TABLE profiles RENAME COLUMN second_role_optional TO second_role;

-- 003-scrims
ALTER TABLE scrim_sessions ADD COLUMN opponent_url TEXT;

CREATE TABLE scrim_owner_events (
	id INTEGER PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('ready', 'team_broken')),
	starts_at INTEGER NOT NULL,
	session_id INTEGER REFERENCES scrim_sessions(id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	CHECK ((kind = 'ready' AND session_id IS NULL) OR
		(kind = 'team_broken' AND session_id IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX scrim_owner_ready ON scrim_owner_events(starts_at) WHERE kind = 'ready';
CREATE UNIQUE INDEX scrim_owner_broken ON scrim_owner_events(session_id) WHERE kind = 'team_broken';

CREATE TABLE scrim_feed_revision (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	revision INTEGER NOT NULL
) STRICT;
INSERT INTO scrim_feed_revision VALUES (1, 0);

CREATE TRIGGER scrim_offer_insert AFTER INSERT ON feed_offers BEGIN
	UPDATE scrim_feed_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER scrim_offer_update AFTER UPDATE ON feed_offers BEGIN
	UPDATE scrim_feed_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER scrim_offer_delete AFTER DELETE ON feed_offers BEGIN
	UPDATE scrim_feed_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER scrim_offer_link AFTER UPDATE OF url ON feed_messages
WHEN OLD.url <> NEW.url AND EXISTS (SELECT 1 FROM feed_offers WHERE message_id = NEW.message_id)
BEGIN
	UPDATE scrim_feed_revision SET revision = revision + 1 WHERE id = 1;
END;

-- 004-discord
ALTER TABLE applications ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE applications ADD COLUMN review_state TEXT;
ALTER TABLE applications ADD COLUMN role_pending INTEGER NOT NULL DEFAULT 0
	CHECK (role_pending IN (0, 1));

CREATE TABLE discord_trash (
	message_id TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL
) STRICT;

CREATE TRIGGER application_post_removed AFTER DELETE ON applications
WHEN OLD.review_channel_id IS NOT NULL AND OLD.review_message_id IS NOT NULL
BEGIN
	INSERT OR IGNORE INTO discord_trash(channel_id, message_id)
	VALUES (OLD.review_channel_id, OLD.review_message_id);
END;
CREATE TRIGGER application_post_replaced AFTER UPDATE OF review_message_id ON applications
WHEN OLD.review_channel_id IS NOT NULL AND OLD.review_message_id IS NOT NULL
	AND OLD.review_message_id IS NOT NEW.review_message_id
BEGIN
	INSERT OR IGNORE INTO discord_trash(channel_id, message_id)
	VALUES (OLD.review_channel_id, OLD.review_message_id);
END;
CREATE TRIGGER notification_removed AFTER DELETE ON notifications
WHEN OLD.channel_id IS NOT NULL AND OLD.message_id IS NOT NULL
BEGIN
	INSERT OR IGNORE INTO discord_trash(channel_id, message_id)
	VALUES (OLD.channel_id, OLD.message_id);
END;

-- Adverts already considered for opponent alerts, so each one is announced once.
CREATE TABLE scrim_advert_seen (
	starts_at INTEGER NOT NULL,
	message_id TEXT NOT NULL,
	PRIMARY KEY (starts_at, message_id)
) STRICT;

-- 005-advert-destination
ALTER TABLE advert_queue ADD COLUMN destination_guild_id TEXT;
