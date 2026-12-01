import { running, type Child, type ChildSpec } from './children.ts';

export type SupervisorState = 'running' | 'retrying' | 'blocked' | 'stopped';

export interface ChildStatus {
	state: 'running' | 'retrying' | 'stopped';
	pid: number | null;
	lastExit: number | string | null;
}

export interface Status {
	state: SupervisorState;
	supervisorPid: number;
	blockedBy: string | null;
	children: Record<string, ChildStatus>;
}

interface Entry {
	child: Child | null;
	nextStart: number;
	lastExit: number | string | null;
}

export class Supervisor {
	readonly #options;
	readonly #entries = new Map<string, Entry>();
	#shared: Record<string, string> = {};
	#stopped = false;
	#blockedBy: string | null = null;
	#queue: Promise<unknown> = Promise.resolve();

	constructor(options: {
		specs: () => ChildSpec[];
		spawn: (spec: ChildSpec) => Child;
		stopChild: (child: Child) => Promise<void>;
		/** A reason to run nothing right now, or null. */
		blocked: () => string | null;
		now?: () => number;
		restartDelayMs?: number;
		log?: (message: string) => void;
		/** Environment the children share, made anew when one starts while none is running. */
		sharedEnv?: () => Record<string, string>;
	}) {
		this.#options = {
			now: Date.now,
			restartDelayMs: 15_000,
			log: () => {},
			sharedEnv: () => ({}),
			...options
		};
	}

	/** Start what is due and notice what has exited. */
	tick(): Promise<void> {
		return this.#serial(() => this.#tick());
	}

	restart(): Promise<void> {
		return this.#serial(async () => {
			if (this.#stopped) return;
			await this.#endAll();
			for (const [name, entry] of this.#entries) {
				if (!entry.child) this.#entries.delete(name);
			}
			await this.#tick();
		});
	}

	stop(): Promise<void> {
		return this.#serial(async () => {
			this.#stopped = true;
			await this.#endAll();
		});
	}

	status(): Status {
		const children: Record<string, ChildStatus> = {};
		for (const [name, { child, lastExit }] of this.#entries) {
			const alive = child !== null && running(child);
			children[name] = {
				state: this.#stopped ? 'stopped' : alive ? 'running' : 'retrying',
				pid: alive ? child.pid! : null,
				lastExit
			};
		}
		const allRunning = Object.values(children).every((c) => c.state === 'running');
		return {
			state: this.#stopped
				? 'stopped'
				: this.#blockedBy
					? 'blocked'
					: allRunning
						? 'running'
						: 'retrying',
			supervisorPid: process.pid,
			blockedBy: this.#blockedBy,
			children
		};
	}

	/** Operations never overlap, so a restart cannot race the timer into two copies. */
	#serial(operation: () => Promise<void>): Promise<void> {
		const result = this.#queue.then(operation);
		this.#queue = result.catch(() => {});
		return result;
	}

	async #tick(): Promise<void> {
		if (this.#stopped) return;
		const { specs, spawn, blocked, now, restartDelayMs, log } = this.#options;
		const reason = blocked();
		if (reason !== this.#blockedBy) log(reason ? `Blocked: ${reason}` : 'No longer blocked');
		this.#blockedBy = reason;
		if (reason) {
			await this.#endAll();
			return;
		}
		for (const spec of specs()) {
			const entry = this.#entries.get(spec.name) ?? { child: null, nextStart: 0, lastExit: null };
			this.#entries.set(spec.name, entry);
			if (entry.child && !running(entry.child)) {
				entry.lastExit = entry.child.exitCode ?? entry.child.signalCode;
				entry.child = null;
				entry.nextStart = now() + restartDelayMs;
				log(`${spec.name} exited (${entry.lastExit}); restarting in ${restartDelayMs / 1000}s`);
			}
			if (entry.child || now() < entry.nextStart) continue;
			try {
				const alone = ![...this.#entries.values()].some((e) => e.child && running(e.child));
				if (alone) this.#shared = this.#options.sharedEnv();
				const child = spawn(spec.shareEnv === false ? spec : { ...spec, env: { ...spec.env, ...this.#shared } });
				if (child.pid === undefined) throw new Error('no process was created');
				entry.child = child;
				log(`Started ${spec.name} (pid ${child.pid})`);
			} catch (error) {
				entry.nextStart = now() + restartDelayMs;
				log(`Could not start ${spec.name}: ${(error as Error).message}`);
			}
		}
	}

	async #endAll(): Promise<void> {
		await Promise.all(
			[...this.#entries].map(async ([name, entry]) => {
				const { child } = entry;
				entry.nextStart = 0;
				if (!child) return;
				try {
					await this.#options.stopChild(child);
					entry.lastExit = child.exitCode ?? child.signalCode;
					entry.child = null;
				} catch (error) {
					// Keep the handle so it is not started a second time.
					this.#options.log(`Could not stop ${name}: ${(error as Error).message}`);
				}
			})
		);
	}
}
