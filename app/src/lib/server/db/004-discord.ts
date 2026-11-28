/**
 * Discord delivery state.
 *
 * "revision" counts saved changes to an application, so an out-of-date review button can be
 * told apart. "review_state" is what the review post currently shows. "role_pending" marks an
 * accepted member who still needs the tryout role.
 *
 * A message that holds member information must go when its row goes, however that happens, so
 * triggers queue it in discord_trash for the bot to delete.
 * Never edit this file after release: add a new migration instead.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const discordDelivery = `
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
`;
