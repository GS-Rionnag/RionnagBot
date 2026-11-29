/** Tells the sidecar there are new rows in its queue. A lost wake only delays them. */
import type { Warn } from '../warn.ts';

const TIMEOUT_MS = 5_000;

export function createWakeClient(options: {
	port: number;
	/** Without it nothing is sent: the sidecar would refuse. */
	secret: string | undefined;
	warn: Warn;
	fetch?: typeof fetch;
}) {
	const { port, secret, warn, fetch: request = fetch } = options;

	/** True when the sidecar took the call. Never throws. */
	return async function wakeSidecar(): Promise<boolean> {
		if (!secret) return false;
		try {
			const response = await request(`http://127.0.0.1:${port}/wake`, {
				method: 'POST',
				headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
				body: JSON.stringify({ topic: 'outbox' }),
				redirect: 'manual',
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			await response.body?.cancel();
			if (response.status === 204) return true;
			warn('wake:refused', `The sidecar refused a wake (${response.status})`);
		} catch (error) {
			warn('wake:unreachable', 'Could not wake the sidecar', error);
		}
		return false;
	};
}
