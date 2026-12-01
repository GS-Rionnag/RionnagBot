/** Asks another process to read committed changes. Polling covers a missed wake. */
import type { Warn } from '../warn.ts';
import type { WakeTopic } from './wake-server.ts';

const TIMEOUT_MS = 5_000;

export function createWakeClient(options: {
	port: number;
	/** Without it nothing is sent: the sidecar would refuse. */
	secret: string | undefined;
	warn: Warn;
	fetch?: typeof fetch;
	topic?: WakeTopic;
	peer?: 'sidecar' | 'bot';
}) {
	const { port, secret, warn, fetch: request = fetch, topic = 'outbox', peer = 'sidecar' } = options;

	/** True when the peer took the call. Never throws. */
	return async function wake(): Promise<boolean> {
		if (!secret) return false;
		try {
			const response = await request(`http://127.0.0.1:${port}/wake`, {
				method: 'POST',
				headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
				body: JSON.stringify({ topic }),
				redirect: 'manual',
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			await response.body?.cancel();
			if (response.status === 204) return true;
			warn(`wake:${peer}:refused`, `The ${peer} refused a wake (${response.status})`);
		} catch (error) {
			warn(`wake:${peer}:unreachable`, `Could not wake the ${peer}`, error);
		}
		return false;
	};
}
