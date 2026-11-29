/**
 * Which queued action the advert is waiting on, so its outcome is applied exactly once, also
 * after a restart. The sidecar only counts messages in this table.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const advertAction = `
ALTER TABLE advert_post ADD COLUMN outbox_id INTEGER;
`;
