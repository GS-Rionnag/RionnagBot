/** Explicit server list: adding a server never enables another server's features. */
import { join } from 'node:path';
import type { Config } from '../config.ts';
import type { ServerKey, ServerModule } from './types.ts';

export interface ServerProfile {
	key: ServerKey;
	guildId: string;
	/** Private state for this server only. */
	dataDir: string;
}

export interface LoadedServer {
	profile: ServerProfile;
	module: ServerModule;
}

export function buildRegistry(config: Pick<Config, 'guilds' | 'dataDir'>): ServerProfile[] {
	const profile = (key: ServerKey, guildId: string) => ({
		key,
		guildId,
		dataDir: join(config.dataDir, 'servers', key)
	});
	return [
		profile('rionnag', config.guilds.rionnag),
		profile('third_eye', config.guilds.thirdEye)
	];
}

function unique(values: string[], what: string): void {
	const repeated = values.find((value, index) => values.indexOf(value) !== index);
	if (repeated !== undefined) throw new Error(`Duplicate ${what}: ${repeated}`);
}

export function loadServers(profiles: ServerProfile[], modules: ServerModule[]): LoadedServer[] {
	unique(
		profiles.map((p) => p.key),
		'server key'
	);
	unique(
		profiles.map((p) => p.guildId),
		'server guild'
	);
	unique(
		modules.map((m) => m.key),
		'server module'
	);
	if (modules.length !== profiles.length) {
		throw new Error('Every server profile needs exactly one module, and the reverse.');
	}
	return profiles.map((profile) => {
		const module = modules.find((m) => m.key === profile.key);
		if (!module) throw new Error(`No module for server ${profile.key}`);
		unique(
			module.commands.map((c) => c.definition.name),
			`${profile.key} command`
		);
		unique(
			module.components.map((c) => c.name),
			`${profile.key} component`
		);
		return { profile, module };
	});
}

/** Custom IDs name their server so a component can never act in another one. */
export function componentId(server: ServerKey, name: string, ...args: string[]): string {
	const parts = [server, name, ...args];
	if (parts.some((part) => part.includes(':'))) {
		throw new Error('Component ID parts cannot contain ":".');
	}
	const id = parts.join(':');
	if (id.length > 100) throw new Error('Component ID is longer than 100 characters.');
	return id;
}
