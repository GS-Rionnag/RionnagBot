/**
 * What the automation remembers: which times it has already seen full, so each is announced
 * once, and which queued message belongs to an outreach and whether its delivery was logged.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const automation = `
CREATE TABLE scrim_ready_times (
	guild_id TEXT NOT NULL REFERENCES teams(guild_id) ON DELETE CASCADE,
	starts_at INTEGER NOT NULL,
	since INTEGER NOT NULL,
	PRIMARY KEY (guild_id, starts_at)
) STRICT;

ALTER TABLE outreach ADD COLUMN outbox_id INTEGER;
ALTER TABLE outreach ADD COLUMN sent_at INTEGER;
`;
