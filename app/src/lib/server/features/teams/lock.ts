import { setTimeout } from 'node:timers/promises';
import { acquireLock, siteLockName } from '../../instance.ts';

/** Runs tasks that share a key one after another, so two changes never interleave. */
export function keyedLock() {
	const tails = new Map<string, Promise<unknown>>();
	return <T>(key: string, task: () => Promise<T>): Promise<T> => {
		const run = (tails.get(key) ?? Promise.resolve()).then(task);
		const tail = run.catch(() => {});
		tails.set(key, tail);
		void tail.then(() => {
			if (tails.get(key) === tail) tails.delete(key);
		});
		return run;
	};
}

export type MemberLock = ReturnType<typeof keyedLock>;

/** The API's REST changes and the bot's gateway events use the same member lock. */
export function processRoleLock(databasePath: string): MemberLock {
	const namespace = siteLockName(databasePath);
	const local = keyedLock();
	return (key, task) => local(key, async () => {
		const name = `${namespace}-roles-${key.replace(':', '-')}`;
		const deadline = Date.now() + 60_000;
		let lease = await acquireLock(name);
		while (!lease && Date.now() < deadline) {
			await setTimeout(50);
			lease = await acquireLock(name);
		}
		if (!lease) throw new Error('Timed out waiting for a team role change.');
		try {
			return await task();
		} finally {
			await lease.release();
		}
	});
}
