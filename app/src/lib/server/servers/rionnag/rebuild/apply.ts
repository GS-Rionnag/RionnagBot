/**
 * Step 33: sends a reviewed plan to Discord, one change at a time, stopping at the first error.
 * Each created ID is handed to `record` straight away, so a run that stops half-way is resumed
 * by planning again rather than by creating things twice.
 */
import { Routes } from 'discord.js';
import type { Logger } from '../../../log.ts';
import { isNew, type Ref } from './layout.ts';
import type { Change } from './plan.ts';
import { ChannelKind, type Overwrite, type Rest } from './snapshot.ts';

export const REASON = 'RIONNAG server rebuild, approved by the owner';

export interface ApplyOptions {
	log: Logger;
	/** IDs created earlier, by ref (`new:<kind>:<key>`). */
	created: Map<Ref, string>;
	/** Called once for each new role or channel, before the next change is sent. */
	record(ref: Ref, id: string): void;
	describe(change: Change): string;
}

export async function applyChanges(
	rest: Rest,
	guildId: string,
	changes: Change[],
	options: ApplyOptions
): Promise<void> {
	const { log, created, record } = options;
	const id = (ref: Ref) => {
		if (!isNew(ref)) return ref;
		const found = created.get(ref);
		if (!found) throw new Error(`${ref} was not created before it was needed`);
		return found;
	};
	const overwrites = (list: Overwrite[]) => list.map((o) => ({ ...o, id: id(o.id) }));
	const made = (ref: Ref, newId: string) => {
		created.set(ref, newId);
		record(ref, newId);
	};
	const send = { reason: REASON };

	for (const [index, change] of changes.entries()) {
		log.info(`(${index + 1}/${changes.length}) ${options.describe(change)}`);
		switch (change.kind) {
			case 'rename-server':
				await rest.patch(Routes.guild(guildId), { body: { name: change.to }, ...send });
				break;
			case 'create-role': {
				const role = (await rest.post(Routes.guildRoles(guildId), {
					body: {
						name: change.name,
						color: change.color,
						hoist: change.hoist,
						mentionable: change.mentionable,
						permissions: change.permissions
					},
					...send
				})) as { id: string };
				made(change.ref, role.id);
				break;
			}
			case 'edit-role':
				await rest.patch(Routes.guildRole(guildId, change.id), { body: change.set, ...send });
				break;
			case 'order-roles': {
				const roles = (await rest.get(Routes.guildRoles(guildId))) as { id: string; position: number }[];
				const ids = change.order.map(id);
				// Reuse the positions these roles already hold, so roles outside the layout keep theirs.
				const slots = roles
					.filter((role) => ids.includes(role.id))
					.map((role) => role.position)
					.sort((a, b) => b - a);
				await rest.patch(Routes.guildRoles(guildId), {
					body: ids.map((roleId, i) => ({ id: roleId, position: slots[i] })),
					...send
				});
				break;
			}
			case 'create-channel': {
				const channel = (await rest.post(Routes.guildChannels(guildId), {
					body: {
						name: change.name,
						type: change.type,
						parent_id: change.parent === null ? undefined : id(change.parent),
						...(change.topic ? { topic: change.topic } : {}),
						permission_overwrites: overwrites(change.overwrites)
					},
					...send
				})) as { id: string };
				made(change.ref, channel.id);
				break;
			}
			case 'edit-channel': {
				const { name, parent, topic, overwrites: list } = change.set;
				await rest.patch(Routes.channel(change.id), {
					body: {
						...(name !== undefined ? { name } : {}),
						...(parent !== undefined ? { parent_id: parent === null ? null : id(parent) } : {}),
						...(topic !== undefined ? { topic } : {}),
						...(list !== undefined ? { permission_overwrites: overwrites(list) } : {})
					},
					...send
				});
				break;
			}
			case 'order-channels':
				await rest.patch(Routes.guildChannels(guildId), {
					body: change.order.map((item) => ({ id: id(item.id), position: item.position })),
					...send
				});
				break;
			case 'delete-category': {
				// Checked again here: a category is deleted only while it is a category with no channels.
				const channels = (await rest.get(Routes.guildChannels(guildId))) as {
					id: string;
					type: number;
					parent_id?: string | null;
				}[];
				const category = channels.find((c) => c.id === change.id);
				if (!category) break;
				if (category.type !== ChannelKind.category || channels.some((c) => c.parent_id === change.id)) {
					throw new Error(`Refusing to delete ${change.id}: it is not an empty category`);
				}
				await rest.delete(Routes.channel(change.id), send);
				break;
			}
		}
	}
}
