/**
 * The link between the app and the sidecar. SQLite is the record; wake calls in both directions
 * only say "look now", and a sweep every 30 seconds covers a lost one.
 */
import type { AddressInfo } from 'node:net';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { createWarnOnce } from '../warn.ts';
import { isFinished, outboxRow, type OutboxRow } from './outbox.ts';
import { createWakeClient } from './wake-client.ts';
import { startWakeServer, WAKE_TOPICS, type WakeServer, type WakeTopic } from './wake-server.ts';

export type { WakeTopic } from './wake-server.ts';

export const DEFAULT_NODE_LINK_PORT = 8102;
const SWEEP_MS = 30_000;

export function createLink(options: {
	db: Db;
	/** The supervisor's secret for this run. Without it no wake is sent or accepted. */
	secret: string | undefined;
	sidecarPort: number;
	nodeLinkPort?: number;
	log: Logger;
	now?: () => number;
	fetch?: typeof fetch;
	sweepMs?: number;
	/** How often `awaitResult` looks when no wake arrives. */
	pollMs?: number;
}) {
	const { db, secret, log, sweepMs = SWEEP_MS, pollMs = 500 } = options;
	const handlers = new Map<WakeTopic, Set<() => void>>(
		WAKE_TOPICS.map((topic) => [topic, new Set()])
	);
	const waiting = new Set<() => void>();
	let server: WakeServer | undefined;
	let sweep: ReturnType<typeof setInterval> | undefined;

	const dispatch = (topic: WakeTopic) => {
		for (const run of handlers.get(topic)!) run();
	};

	/** One run of a handler at a time; wakes during a run cause one more. */
	function serial(topic: WakeTopic, handler: () => unknown): () => void {
		let running = false;
		let again = false;
		const failed = (error: unknown) => log.error(`A ${topic} wake handler failed`, error);
		const run = () => {
			if (running) {
				again = true;
				return;
			}
			running = true;
			const done = () => {
				running = false;
				if (!again) return;
				again = false;
				run();
			};
			let result: unknown;
			try {
				result = handler();
			} catch (error) {
				failed(error);
			}
			if (result instanceof Promise) result.catch(failed).finally(done);
			else done();
		};
		return run;
	}

	/** Calls `handler` on every wake for the topic and on every sweep. Returns its remover. */
	function onWake(topic: WakeTopic, handler: () => unknown): () => void {
		const run = serial(topic, handler);
		handlers.get(topic)!.add(run);
		return () => void handlers.get(topic)!.delete(run);
	}

	return {
		onWake,
		wakeBot: createWakeClient({
			port: options.nodeLinkPort ?? DEFAULT_NODE_LINK_PORT,
			secret,
			warn: createWarnOnce(log),
			fetch: options.fetch,
			topic: 'scrim',
			peer: 'bot'
		}),
		wakeSidecar: createWakeClient({
			port: options.sidecarPort,
			secret,
			warn: createWarnOnce(log),
			fetch: options.fetch
		}),

		/**
		 * The row once it is `done` or `failed`. After `timeoutMs`, or when the link stops, the
		 * row as it is then, still unfinished.
		 */
		awaitResult(id: number, timeoutMs: number): Promise<OutboxRow> {
			return new Promise((resolve, reject) => {
				const first = outboxRow(db, id);
				if (!first) return reject(new Error(`There is no outbox row ${id}.`));
				if (isFinished(first.status)) return resolve(first);
				const finish = (row: OutboxRow) => {
					clearInterval(poll);
					clearTimeout(timer);
					removeWake();
					waiting.delete(giveUp);
					resolve(row);
				};
				const look = () => {
					const row = outboxRow(db, id) ?? first;
					if (isFinished(row.status)) finish(row);
				};
				const giveUp = () => finish(outboxRow(db, id) ?? first);
				const removeWake = onWake('outbox', look);
				const poll = setInterval(look, pollMs);
				const timer = setTimeout(giveUp, timeoutMs);
				waiting.add(giveUp);
			});
		},

		/**
		 * Starts the sweep and, with a secret, listens for the sidecar. Returns where it listens,
		 * or null when it does not.
		 */
		async start(port: number): Promise<AddressInfo | null> {
			sweep ??= setInterval(() => WAKE_TOPICS.forEach(dispatch), sweepMs);
			sweep.unref();
			if (!secret) {
				log.info('No link secret: relying on the sweep to notice the sidecar’s work');
				return null;
			}
			try {
				server = await startWakeServer({ port, secret, onWake: dispatch });
			} catch (error) {
				log.error(`Could not listen for the sidecar on port ${port}`, error);
				return null;
			}
			return server.address;
		},

		async stop(): Promise<void> {
			clearInterval(sweep);
			sweep = undefined;
			for (const giveUp of [...waiting]) giveUp();
			const open = server;
			server = undefined;
			await open?.close();
		}
	};
}

export type Link = ReturnType<typeof createLink>;
