/**
 * The rebuild tool's commands. The CLI in tools/rebuild.ts only builds the dependencies.
 * Every command reads the live server first; changing commands need the hash of a reviewed plan.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../../log.ts';
import { buildInventory, fetchActivity, formatInventory } from './inventory.ts';
import { fetchSnapshot, type Rest } from './snapshot.ts';

export interface RebuildDeps {
	rest: Rest;
	guildId: string;
	/** Private output folder, data/servers/rionnag/rebuild. */
	outDir: string;
	log: Logger;
	/** Printed to the console: the owner reads this. */
	print(text: string): void;
}

export function writePrivate(outDir: string, name: string, content: string): string {
	mkdirSync(outDir, { recursive: true });
	const path = join(outDir, name);
	writeFileSync(path, content, 'utf8');
	return path;
}

export async function inventoryCommand(deps: RebuildDeps, options: { cap: number }): Promise<void> {
	const { rest, guildId, outDir, log, print } = deps;
	log.info('Reading roles, channels and members');
	const snapshot = await fetchSnapshot(rest, guildId, { members: true });
	let done = 0;
	const total = snapshot.channels.length;
	const activity = await fetchActivity(rest, snapshot, {
		cap: options.cap,
		progress: () => {
			done += 1;
			if (done % 10 === 0) log.info(`Counted ${done} of about ${total} channels`);
		}
	});
	const inventory = buildInventory(snapshot, activity);
	const text = formatInventory(inventory);
	writePrivate(outDir, 'inventory.json', JSON.stringify(inventory, null, '\t'));
	const path = writePrivate(outDir, 'inventory.txt', text);
	print(text);
	print(`Saved to ${path} (and inventory.json). Nothing on the server was changed.`);
}
