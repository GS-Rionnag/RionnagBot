/** The roster ladder: tryout on accept, then /promote to team and to manager. */
import { ApplicationCommandOptionType, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SCRIM_GAME } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { getGame } from '../src/lib/server/forms/games.ts';
import { grantPendingRoles, promote, promoteCommand } from '../src/lib/server/servers/rionnag/roles.ts';
import { createWarnOnce } from '../src/lib/server/servers/rionnag/warn.ts';
import { fakeDiscord, textOf, type FakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import { addPlayer, OWNER } from './scrim-fixtures.ts';

const game = getGame(SCRIM_GAME)!;
const { tryoutRole, teamRole, managerRole } = game.discord;
const MANAGER = '100000000000000050';
const UNRELATED = '300000000000000001';

let db: Db;
let discord: FakeDiscord;
beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeDiscord();
});
afterEach(() => db.close());

function accepted(index = 1, roles: string[] = []) {
	const id = addPlayer(db, index);
	db.prepare('UPDATE applications SET role_pending=1 WHERE discord_id=?').run(id);
	discord.roles.set(id, new Set(roles));
	return id;
}
const pending = () => db.prepare('SELECT count(*) FROM applications WHERE role_pending=1').pluck().get();
const held = (id: string) => [...discord.roles.get(id)!].sort();

describe('the tryout role', () => {
	test('is granted once, keeping other roles', async () => {
		const id = accepted(1, [UNRELATED]);
		const warn = createWarnOnce(silentLogger);
		await grantPendingRoles(db, discord, warn);
		await grantPendingRoles(db, discord, warn);
		expect(held(id)).toEqual([tryoutRole, UNRELATED].sort());
		expect(discord.addRole).toHaveBeenCalledTimes(1);
		expect(pending()).toBe(0);
	});

	test.each([[teamRole], [managerRole], [tryoutRole]])('is not added on top of %s', async (role) => {
		accepted(1, [role]);
		await grantPendingRoles(db, discord, createWarnOnce(silentLogger));
		expect(discord.addRole).not.toHaveBeenCalled();
		expect(pending()).toBe(0);
	});

	test('is retried after a failure, which is logged once', async () => {
		const id = accepted();
		const log = { ...silentLogger, warn: vi.fn() };
		const warn = createWarnOnce(log);
		discord.addRole.mockRejectedValueOnce(new Error('Missing Permissions'))
			.mockRejectedValueOnce(new Error('Missing Permissions'));
		await grantPendingRoles(db, discord, warn);
		await grantPendingRoles(db, discord, warn);
		expect(pending()).toBe(1);
		expect(log.warn).toHaveBeenCalledTimes(1);
		await grantPendingRoles(db, discord, warn);
		expect(held(id)).toEqual([tryoutRole]);
		expect(pending()).toBe(0);
	});

	test('is dropped for someone who is not in the server', async () => {
		const id = accepted();
		discord.roles.delete(id);
		await grantPendingRoles(db, discord, createWarnOnce(silentLogger));
		expect(discord.addRole).not.toHaveBeenCalled();
		expect(pending()).toBe(0);
	});

	test('is never granted to someone whose application is not accepted', async () => {
		accepted();
		db.prepare("UPDATE applications SET status='rejected'").run();
		await grantPendingRoles(db, discord, createWarnOnce(silentLogger));
		expect(discord.addRole).not.toHaveBeenCalled();
	});
});

describe('promotion', () => {
	const run = (id: string) => promote(db, discord, game, id);

	test('moves a tryout to the team, adding before removing', async () => {
		const id = accepted(1, [tryoutRole, UNRELATED]);
		expect(await run(id)).toBe('team');
		expect(held(id)).toEqual([teamRole, UNRELATED].sort());
		expect(discord.addRole.mock.invocationCallOrder[0])
			.toBeLessThan(discord.removeRole.mock.invocationCallOrder[0]);
		expect(pending()).toBe(0);
	});

	test('keeps the tryout role if the team role cannot be added', async () => {
		const id = accepted(1, [tryoutRole]);
		discord.addRole.mockRejectedValue(new Error('Missing Permissions'));
		await expect(run(id)).rejects.toThrow();
		expect(held(id)).toEqual([tryoutRole]);
	});

	test('makes a team member a manager who stays on the team', async () => {
		const id = accepted(1, [teamRole]);
		expect(await run(id)).toBe('manager');
		expect(held(id)).toEqual([teamRole, managerRole].sort());
		expect(await run(id)).toBe('already_manager');
	});

	test('runs one change at a time for the same member', async () => {
		const id = accepted(1, [tryoutRole]);
		expect((await Promise.all([run(id), run(id)])).sort()).toEqual(['manager', 'team']);
		expect(held(id)).toEqual([teamRole, managerRole].sort());
	});

	test('needs an accepted application and a ladder role', async () => {
		const waiting = addPlayer(db, 2, { status: 'pending' });
		discord.roles.set(waiting, new Set([tryoutRole]));
		expect(await run(waiting)).toBe('not_accepted');
		expect(await run(accepted(3, [UNRELATED]))).toBe('no_role');
		const left = accepted(4);
		discord.roles.delete(left);
		expect(await run(left)).toBe('not_member');
		expect(discord.addRole).not.toHaveBeenCalled();
	});
});

describe('/promote', () => {
	const changed = vi.fn();
	const command = () =>
		promoteCommand({ db, discord, changed, warn: createWarnOnce(silentLogger) });
	function use(userId: string, target: string, roles: string[] = []) {
		const interaction = {
			user: { id: userId },
			member: { roles: { cache: new Map(roles.map((role) => [role, {}])) } },
			guild: { ownerId: OWNER },
			options: { getUser: () => ({ id: target, bot: false }) },
			reply: vi.fn(),
			deferReply: vi.fn(),
			editReply: vi.fn()
		};
		return {
			interaction,
			done: command().execute(interaction as unknown as ChatInputCommandInteraction)
		};
	}

	test('asks for the member', () => {
		expect(command().definition).toMatchObject({
			name: 'promote',
			options: [{ name: 'member', type: ApplicationCommandOptionType.User, required: true }]
		});
	});

	test.each([
		['a manager', MANAGER, [managerRole]],
		['the owner', OWNER, []]
	])('works for %s and answers privately', async (_, userId, roles) => {
		const id = accepted(1, [tryoutRole]);
		const { interaction, done } = use(userId, id, roles);
		await done;
		expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
		expect(held(id)).toEqual([teamRole]);
		expect(textOf(interaction.editReply.mock.calls[0][0])).toContain(`<@${id}>`);
	});

	test('refuses everyone else', async () => {
		const id = accepted(1, [tryoutRole]);
		const { interaction, done } = use(MANAGER, id, [teamRole]);
		await done;
		expect(held(id)).toEqual([tryoutRole]);
		expect(interaction.reply).toHaveBeenCalledWith(
			expect.objectContaining({ flags: MessageFlags.Ephemeral })
		);
	});

	test('explains a role problem instead of failing silently', async () => {
		const id = accepted(1, [tryoutRole]);
		discord.addRole.mockRejectedValue(new Error('Missing Permissions'));
		const { interaction, done } = use(OWNER, id);
		await done;
		expect(textOf(interaction.editReply.mock.calls[0][0])).toMatch(/Manage Roles/);
	});
});
