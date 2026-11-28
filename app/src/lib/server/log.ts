/** Plain line logging. Never pass objects through: they can carry tokens or member answers. */
export interface Logger {
	info(message: string): void;
	warn(message: string, cause?: unknown): void;
	error(message: string, cause?: unknown): void;
}

const HIDDEN = [
	/(webhooks\/\d+\/)[\w-]+/g,
	/()[\w-]{24,}\.[\w-]{6}\.[\w-]{25,}/g,
	// Token-length values only, so ordinary text such as "Bot Testing" is not hidden.
	/((?:Bearer|Bot) )[\w.-]{20,}/g
];

const redact = (text: string) =>
	HIDDEN.reduce((result, pattern) => result.replace(pattern, '$1[redacted]'), text);

/** Only the name, code, status and message of an error are ever printed. */
export function describeError(cause: unknown): string {
	if (!(cause instanceof Error)) return redact(String(cause)).slice(0, 300);
	const { code, status } = cause as Error & { code?: unknown; status?: unknown };
	const details = [
		code === undefined ? '' : ` code=${String(code)}`,
		status === undefined ? '' : ` status=${String(status)}`
	].join('');
	return redact(`${cause.name}${details}: ${cause.message}`).slice(0, 300);
}

export function createLogger(
	scope: string,
	write: (line: string) => void = (line) => process.stdout.write(`${line}\n`)
): Logger {
	const line = (level: string, message: string, cause?: unknown) =>
		write(
			`${new Date().toISOString()} ${level} ${scope}: ${redact(message)}` +
				(cause === undefined ? '' : ` | ${describeError(cause)}`)
		);
	return {
		info: (message) => line('INFO', message),
		warn: (message, cause) => line('WARN', message, cause),
		error: (message, cause) => line('ERROR', message, cause)
	};
}
