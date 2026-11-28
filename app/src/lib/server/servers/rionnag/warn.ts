/** The runtime retries every few seconds, so a lasting problem is logged only once an hour. */
import type { Logger } from '../../log.ts';

export type Warn = (key: string, message: string, cause?: unknown) => void;

export function createWarnOnce(log: Logger, everyMs = 3_600_000, now = Date.now): Warn {
	const logged = new Map<string, number>();
	return (key, message, cause) => {
		const last = logged.get(key);
		if (last !== undefined && now() - last < everyMs) return;
		if (logged.size >= 500) logged.clear();
		logged.set(key, now());
		log.warn(message, cause);
	};
}
