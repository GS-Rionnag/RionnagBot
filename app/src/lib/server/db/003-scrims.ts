export const scrims = `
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
`;
