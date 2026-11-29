/**
 * When the sidecar asked a model to read scrim posts, so its daily limit holds across restarts.
 * The SQL must stay this file's only backtick string: the sidecar's tests read it that way.
 */
export const extractionBudget = `
CREATE TABLE extraction_calls (
	at INTEGER NOT NULL
) STRICT;
CREATE INDEX extraction_calls_at ON extraction_calls(at);
`;
