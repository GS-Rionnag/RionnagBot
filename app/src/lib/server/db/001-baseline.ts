/**
 * Baseline schema of the multi-team database. One file holds both the app's tables and the
 * sidecar's feed, DM inbox and send queue, so a decision and the message it queues are one
 * transaction. The Node app owns migrations; the sidecar waits for user_version before using them.
 *
 * Discord IDs are TEXT. Times are Unix seconds. Weekdays are 0 (Monday) to 6. Every team-owned
 * row carries guild_id and goes when its team is purged.
 * Never edit this file after release: add a new migration instead.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const baseline = `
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

-- A profile belongs to the Discord account and game, not to a team. One game account backs
-- only one Discord account.
CREATE TABLE profiles (
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	game TEXT NOT NULL,
	account_uid TEXT,
	account_name TEXT,
	time_zone TEXT NOT NULL,
	best_role TEXT NOT NULL,
	second_role TEXT,
	answers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers)),
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (discord_id, game),
	UNIQUE (game, account_uid)
) STRICT;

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

-- One server is one team.
CREATE TABLE teams (
	guild_id TEXT PRIMARY KEY,
	game TEXT NOT NULL,
	name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'blocked')),
	rank_min TEXT NOT NULL,
	rank_max TEXT NOT NULL,
	invite_code TEXT NOT NULL UNIQUE,
	discord_invite_url TEXT,
	manager_role_id TEXT,
	member_role_id TEXT,
	tryout_role_id TEXT,
	category_id TEXT,
	log_channel_id TEXT,
	chat_channel_id TEXT,
	forum_channel_id TEXT,
	webhook_id TEXT,
	webhook_token TEXT,
	created_by TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	inactive_since INTEGER
) STRICT;

CREATE TABLE team_members (
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	tier TEXT NOT NULL CHECK (tier IN ('tryout', 'member', 'manager')),
	joined_at INTEGER NOT NULL,
	PRIMARY KEY (guild_id, discord_id)
) STRICT;
CREATE INDEX team_members_member ON team_members(discord_id);

-- Lines waiting to be posted in the team's log channel.
CREATE TABLE team_log (
	id INTEGER PRIMARY KEY,
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	text TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	posted_at INTEGER
) STRICT;
CREATE INDEX team_log_unposted ON team_log(guild_id, id) WHERE posted_at IS NULL;

CREATE TABLE host_votes (
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	discord_id TEXT NOT NULL REFERENCES members(discord_id) ON DELETE CASCADE,
	role TEXT,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (guild_id, starts_at, discord_id)
) STRICT;
CREATE INDEX host_votes_member ON host_votes(discord_id);

CREATE TABLE scrim_sessions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
	status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
	confirmed_by TEXT NOT NULL,
	confirmed_at INTEGER NOT NULL,
	cancelled_at INTEGER,
	opponent_discord_id TEXT
) STRICT;
CREATE UNIQUE INDEX scrim_sessions_confirmed ON scrim_sessions(guild_id, starts_at)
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

-- One DM per member per subject (a team's scrim time), edited as it changes.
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

-- A DM that holds member information must go when its row goes, however that happens.
CREATE TABLE discord_trash (
	message_id TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL
) STRICT;
CREATE TRIGGER notification_removed AFTER DELETE ON notifications
WHEN OLD.channel_id IS NOT NULL AND OLD.message_id IS NOT NULL
BEGIN
	INSERT OR IGNORE INTO discord_trash(channel_id, message_id)
	VALUES (OLD.channel_id, OLD.message_id);
END;

-- Opponent adverts already considered for a team's time, so each one is announced once.
CREATE TABLE scrim_advert_seen (
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	message_id TEXT NOT NULL,
	PRIMARY KEY (guild_id, starts_at, message_id)
) STRICT;

-- The scrim finder feed, shared by every team.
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

-- Members locked by /uwuify, per server (a server need not be a team).
CREATE TABLE uwu_locks (
	guild_id TEXT NOT NULL,
	user_id TEXT NOT NULL,
	PRIMARY KEY (guild_id, user_id)
) STRICT;

-- What Node asks the assistant account to do. A row stuck in sending is checked, never resent.
CREATE TABLE sidecar_outbox (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL CHECK (kind IN
		('dm_send', 'react', 'advert_post', 'advert_edit', 'advert_delete')),
	payload TEXT NOT NULL CHECK (json_valid(payload)),
	status TEXT NOT NULL DEFAULT 'queued'
		CHECK (status IN ('queued', 'sending', 'done', 'failed', 'uncertain')),
	result TEXT CHECK (result IS NULL OR json_valid(result)),
	error TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sidecar_outbox_open ON sidecar_outbox(id)
	WHERE status IN ('queued', 'sending', 'uncertain');

-- DMs the assistant account received, waiting for Node.
CREATE TABLE dm_inbox (
	message_id TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL,
	author_id TEXT NOT NULL,
	author_name TEXT NOT NULL,
	author_avatar_url TEXT,
	content TEXT NOT NULL,
	attachments TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attachments)),
	created_at INTEGER NOT NULL,
	processed_at INTEGER
) STRICT;
CREATE INDEX dm_inbox_unprocessed ON dm_inbox(created_at, message_id) WHERE processed_at IS NULL;

-- People accepted without the mutual-server check, such as outreach recipients.
CREATE TABLE dm_allow (
	user_id TEXT PRIMARY KEY,
	until INTEGER NOT NULL
) STRICT;

-- The one combined advert the assistant account keeps in the scrim post server.
CREATE TABLE advert_post (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	channel_id TEXT NOT NULL,
	message_id TEXT,
	content TEXT,
	posted_at INTEGER,
	others_since_post INTEGER NOT NULL DEFAULT 0
) STRICT;

-- Numbered advert lines. Removed rows are kept so a number is not reused too soon.
CREATE TABLE advert_items (
	number INTEGER NOT NULL CHECK (number >= 1),
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
	rank_min TEXT NOT NULL,
	rank_max TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('listed', 'removed')),
	listed_at INTEGER NOT NULL,
	removed_at INTEGER,
	CHECK ((status = 'removed') = (removed_at IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX advert_items_number ON advert_items(number) WHERE status = 'listed';
CREATE UNIQUE INDEX advert_items_time ON advert_items(guild_id, starts_at) WHERE status = 'listed';

CREATE TABLE outreach (
	id INTEGER PRIMARY KEY,
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	person_id TEXT NOT NULL,
	offer_message_id TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('open', 'done')),
	at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX outreach_open ON outreach(guild_id, starts_at) WHERE status = 'open';
CREATE INDEX outreach_person ON outreach(person_id, at);
CREATE INDEX outreach_at ON outreach(at);

-- A relayed conversation: in a team's forum post, or in the owner's DMs.
CREATE TABLE conversations (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	person_id TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('forum', 'owner')),
	guild_id TEXT REFERENCES teams(guild_id) ON DELETE CASCADE,
	item_number INTEGER,
	starts_at INTEGER,
	thread_id TEXT,
	status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'expired')),
	opened_at INTEGER NOT NULL,
	last_activity_at INTEGER NOT NULL,
	closed_at INTEGER,
	CHECK ((kind = 'forum') = (guild_id IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX conversations_open ON conversations(person_id) WHERE status = 'open';
CREATE INDEX conversations_thread ON conversations(thread_id) WHERE thread_id IS NOT NULL;

CREATE TABLE conversation_messages (
	id INTEGER PRIMARY KEY,
	person_id TEXT NOT NULL,
	conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
	direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
	dm_message_id TEXT,
	relay_message_id TEXT,
	content TEXT NOT NULL,
	attachments TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attachments)),
	created_at INTEGER NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('pending', 'delivered', 'failed'))
) STRICT;
CREATE INDEX conversation_messages_conversation ON conversation_messages(conversation_id, id);
CREATE INDEX conversation_messages_person ON conversation_messages(person_id, created_at);
CREATE INDEX conversation_messages_dm ON conversation_messages(dm_message_id)
	WHERE dm_message_id IS NOT NULL;

CREATE TABLE conversation_queue (
	person_id TEXT NOT NULL,
	item_number INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (person_id, item_number)
) STRICT;

-- People waiting for the owner. Only one is notified or linked at a time.
CREATE TABLE owner_queue (
	person_id TEXT PRIMARY KEY,
	status TEXT NOT NULL CHECK (status IN ('waiting', 'notified', 'linked')),
	notice_message_id TEXT,
	first_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX owner_queue_active ON owner_queue(status IN ('notified', 'linked'))
	WHERE status IN ('notified', 'linked');

CREATE TABLE dm_limits (
	person_id TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('ai', 'unclear', 'msg')),
	at INTEGER NOT NULL
) STRICT;
CREATE INDEX dm_limits_person ON dm_limits(person_id, kind, at);
CREATE INDEX dm_limits_kind ON dm_limits(kind, at);

CREATE TABLE dm_mutes (
	person_id TEXT PRIMARY KEY,
	until INTEGER NOT NULL
) STRICT;
`;
