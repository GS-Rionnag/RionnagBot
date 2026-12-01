/**
 * Guards that keep one connection per bot identity. Also used by the supervisor,
 * so this runs under plain Node.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Shared with the retired Python bot, so the two never connect together. The app ID cannot
 * select a different gateway lock.
 */
export const GATEWAY_LOCK = 'rionnag-discord-gateway';

/** One API per database. Maintenance must hold both database locks. */
export function siteLockName(databasePath: string): string {
	const path = resolve(databasePath);
	const key = process.platform === 'win32' ? path.toLowerCase() : path;
	return `rionnag-site-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}

/** Keeps the bot and a maintenance reset from writing to the same database. */
export const botLockName = (databasePath: string): string => `${siteLockName(databasePath)}-bot`;

/** A named pipe (Windows) or abstract socket (Linux): released by the OS when its owner dies. */
export function pipePath(name: string): string {
	if (process.platform === 'win32') return `\\\\.\\pipe\\${name}`;
	if (process.platform === 'linux') return `\0${name}`;
	return join(tmpdir(), `${name}.sock`);
}

export interface Lock {
	release(): Promise<void>;
}

export function acquireLock(name: string): Promise<Lock | null> {
	return new Promise((resolve, reject) => {
		const server = createServer((socket) => socket.destroy());
		server.once('error', (error: NodeJS.ErrnoException) =>
			error.code === 'EADDRINUSE' ? resolve(null) : reject(error)
		);
		server.listen(pipePath(name), () => {
			server.unref();
			resolve({ release: () => new Promise((done) => server.close(() => done())) });
		});
	});
}

/**
 * Is the old Python supervisor alive? Read-only look at its status file, which it
 * refreshes every second. Its bot uses the same Discord identity.
 */
export function legacyServiceActive(rootDir: string, nowMs = Date.now()): boolean {
	try {
		const status = JSON.parse(
			readFileSync(join(rootDir, 'data', 'service', 'status.json'), 'utf8')
		);
		const alive = status.state === 'running' || status.state === 'retrying';
		return alive && nowMs / 1000 - status.heartbeat < 15;
	} catch {
		return false;
	}
}
