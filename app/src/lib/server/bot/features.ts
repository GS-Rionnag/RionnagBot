/** The bot's features: command names are global, component names belong to one feature. */
import type { ComponentHandler, Feature, FeatureKey, GlobalCommand } from './types.ts';

export interface LoadedFeatures {
	features: Feature[];
	/** By command name. */
	commands: ReadonlyMap<string, GlobalCommand>;
	/** By `<feature>:<name>`. */
	components: ReadonlyMap<string, ComponentHandler>;
}

function add<T>(map: Map<string, T>, key: string, value: T, what: string): void {
	if (map.has(key)) throw new Error(`Duplicate ${what}: ${key}`);
	map.set(key, value);
}

export function loadFeatures(features: Feature[]): LoadedFeatures {
	const keys = new Map<string, Feature>();
	const commands = new Map<string, GlobalCommand>();
	const components = new Map<string, ComponentHandler>();
	for (const feature of features) {
		add(keys, feature.key, feature, 'feature');
		for (const command of feature.commands) {
			add(commands, command.definition.name, command, 'command');
		}
		for (const component of feature.components) {
			add(components, componentId(feature.key, component.name), component, 'component');
		}
	}
	return { features, commands, components };
}

/** Custom IDs name their feature, so a component only ever reaches the feature that made it. */
export function componentId(feature: FeatureKey, name: string, ...args: string[]): string {
	const parts = [feature, name, ...args];
	if (parts.some((part) => part.includes(':'))) {
		throw new Error('Component ID parts cannot contain ":".');
	}
	const id = parts.join(':');
	if (id.length > 100) throw new Error('Component ID is longer than 100 characters.');
	return id;
}
