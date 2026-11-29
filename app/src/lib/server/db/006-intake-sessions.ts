/**
 * Where someone without a conversation stands with the intake: asked whether they want one listed
 * item, or talking with the AI. The conversation itself is their unattached messages from the one
 * numbered first_message_id on.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const intakeSessions = `
CREATE TABLE intake_sessions (
	person_id TEXT PRIMARY KEY,
	stage TEXT NOT NULL CHECK (stage IN ('confirming', 'ai')),
	item_number INTEGER,
	guild_id TEXT,
	starts_at INTEGER,
	first_message_id INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	CHECK ((stage = 'confirming') = (item_number IS NOT NULL)),
	CHECK ((item_number IS NULL) = (guild_id IS NULL)),
	CHECK ((item_number IS NULL) = (starts_at IS NULL))
) STRICT;
`;
