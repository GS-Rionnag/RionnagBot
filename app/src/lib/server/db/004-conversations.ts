/**
 * What the relays need to remember: who a conversation is with and its post's first message,
 * where each relayed message sits on both sides, and which queued send carries it.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const conversationRelays = `
ALTER TABLE conversations ADD COLUMN person_name TEXT;
ALTER TABLE conversations ADD COLUMN person_avatar_url TEXT;
ALTER TABLE conversations ADD COLUMN starter_message_id TEXT;
ALTER TABLE conversation_messages ADD COLUMN dm_channel_id TEXT;
ALTER TABLE conversation_messages ADD COLUMN relay_channel_id TEXT;
ALTER TABLE conversation_messages ADD COLUMN outbox_id INTEGER;
CREATE INDEX conversation_messages_outbox ON conversation_messages(outbox_id)
	WHERE outbox_id IS NOT NULL AND status = 'pending';
CREATE INDEX conversation_messages_relay ON conversation_messages(relay_message_id)
	WHERE relay_message_id IS NOT NULL;
ALTER TABLE owner_queue ADD COLUMN person_name TEXT;
ALTER TABLE owner_queue ADD COLUMN notice_channel_id TEXT;
`;
