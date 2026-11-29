/**
 * Runs a list of steps in order, on a timer and whenever something changes. One pass at a time;
 * a change during a pass starts another straight after it. A step that fails is retried in the
 * next pass and does not stop the later ones.
 */
import type { Warn } from '../../warn.ts';

export type Stage = [name: string, work: () => unknown];

export interface Runtime {
	/** Something changed: run a pass now, or straight after the current one. */
	poke(): void;
	/** Resolves once no pass is running or waiting. */
	idle(): Promise<void>;
	/** Waits for the current step. Nothing further runs. */
	stop(): Promise<void>;
}

export function startRuntime(stages: readonly Stage[], warn: Warn, everyMs = 15_000): Runtime {
	let stopped = false;
	let again = false;
	let running: Promise<void> | undefined;

	const pass = async () => {
		for (const [name, work] of stages) {
			if (stopped) return;
			try {
				await work();
			} catch (error) {
				warn(`stage:${name}`, `The ${name} step failed; it will be retried`, error);
			}
		}
	};

	const poke = () => {
		if (stopped) return;
		if (running) {
			again = true;
			return;
		}
		again = false;
		running = pass().finally(() => {
			running = undefined;
			if (again) poke();
		});
	};

	const timer = setInterval(poke, everyMs);
	timer.unref();
	poke();
	return {
		poke,
		async idle() {
			while (running) await running;
		},
		async stop() {
			stopped = true;
			clearInterval(timer);
			await running;
		}
	};
}
