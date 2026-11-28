import { PermissionFlagsBits as P } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
	LayoutError,
	overwritesFor,
	parseLayout,
	proposeLayout
} from '../src/lib/server/servers/rionnag/rebuild/layout.ts';
import { fetchSnapshot } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';
import { BOT, fakeRest, GUILD, sampleLayout } from './rebuild-fake.ts';

const snap = (rest = fakeRest()) => fetchSnapshot(rest, GUILD, { members: false });

const messageOf = (run: () => unknown) => {
	try {
		run();
	} catch (error) {
		return (error as LayoutError).message;
	}
	return '';
};

describe('layout file', () => {
	it('accepts the sample layout', () => {
		expect(() => parseLayout(sampleLayout())).not.toThrow();
	});

	it('rejects a channel placed twice, unknown access and missing ladder roles', () => {
		const spec = sampleLayout();
		spec.categories[1].channels.push({
			key: 'again',
			from: '400000000000000002',
			name: 'x',
			type: 'text'
		});
		expect(() => parseLayout(spec)).toThrow(/used twice/);
		const bad = sampleLayout();
		bad.categories[0].access = 'everyone' as never;
		bad.roles = bad.roles.filter((r) => r.key !== 'tryout');
		const message = messageOf(() => parseLayout(bad));
		expect(message).toMatch(/unknown access/);
		expect(message).toMatch(/"tryout"/);
	});

	it('rejects deleting a role it also keeps', () => {
		const spec = sampleLayout();
		spec.finalDeleteRoles.push('1554275227901632512');
		expect(() => parseLayout(spec)).toThrow(/also a kept role/);
	});
});

describe('proposeLayout', () => {
	it('places every channel exactly once and archives the ones not named', async () => {
		const target = proposeLayout(sampleLayout(), await snap());
		const all = target.categories.flatMap((c) => c.channels.map((ch) => ch.ref));
		expect(new Set(all).size).toBe(all.length);
		const archive = target.categories.at(-1)!;
		expect(archive.name).toBe('Archive');
		expect(archive.ref).toBe('400000000000000010');
		expect(archive.channels.map((c) => [c.ref, c.name])).toEqual([
			['400000000000000011', 'ticket-someone'],
			['400000000000000012', 'empty-room']
		]);
	});

	it('gives archived channels owner-and-bot access only, dropping member overwrites', async () => {
		const target = proposeLayout(sampleLayout(), await snap());
		const ticket = target.categories.at(-1)!.channels[0];
		expect(ticket.overwrites).toEqual([
			{ id: BOT, type: 1, allow: expect.any(String), deny: '0' },
			{ id: GUILD, type: 0, allow: '0', deny: String(P.ViewChannel) }
		]);
	});

	it('marks new things with refs and resolves ones made by an earlier run', async () => {
		const snapshot = await snap();
		const first = proposeLayout(sampleLayout(), snapshot);
		expect(first.categories[0].ref).toBe('new:category:info');
		expect(first.categories[0].channels[0].ref).toBe('new:channel:announcements');
		const again = proposeLayout(sampleLayout(), snapshot, {
			'category:info': '400000000000000020',
			'channel:announcements': '999999999999999999'
		});
		expect(again.categories[0].ref).toBe('400000000000000020');
		// A saved ID that no longer exists is created again.
		expect(again.categories[0].channels[0].ref).toBe('new:channel:announcements');
	});

	it('deletes only old categories left empty', async () => {
		const target = proposeLayout(sampleLayout(), await snap());
		expect(target.deleteCategories).toEqual(['400000000000000020']);
		const rest = fakeRest();
		rest.state.channels.push({
			id: '400000000000000099',
			name: 'guide',
			type: 20,
			parent_id: '400000000000000020',
			position: 0,
			permission_overwrites: []
		});
		const kept = proposeLayout(sampleLayout(), await snap(rest));
		expect(kept.deleteCategories).toEqual([]);
		expect(kept.untouched).toEqual(['400000000000000099']);
	});

	it('adds View Channel to @everyone and keeps role colours unless given', async () => {
		const target = proposeLayout(sampleLayout(), await snap());
		expect(BigInt(target.everyonePermissions) & P.ViewChannel).toBe(P.ViewChannel);
		expect(target.roles.map((r) => r.name)).toEqual([
			'Marvel Rivals Manager',
			'Marvel Rivals Team',
			'Marvel Rivals Tryout'
		]);
	});

	it('refuses a layout naming a channel that does not exist or has another type', async () => {
		const spec = sampleLayout();
		spec.categories[1].channels[1].type = 'text';
		expect(messageOf(() => proposeLayout(spec, {} as never))).not.toBe('');
		const snapshot = await snap();
		expect(messageOf(() => proposeLayout(spec, snapshot))).toMatch(/not a text channel/);
		const gone = sampleLayout();
		gone.categories[1].channels[0].from = '400000000000000999';
		expect(messageOf(() => proposeLayout(gone, snapshot))).toMatch(/does not exist/);
	});
});

describe('access presets', () => {
	const r = { everyone: GUILD, botId: BOT, manager: 'm', team: 't', tryout: 'y' };

	it('roster channels are hidden from everyone and open to the three ladder roles', () => {
		const list = overwritesFor('roster', r);
		expect(list.find((o) => o.id === GUILD)?.deny).toBe(String(P.ViewChannel));
		expect(
			list
				.filter((o) => o.allow === String(P.ViewChannel))
				.map((o) => o.id)
				.sort()
		).toEqual(['m', 't', 'y']);
	});

	it('game channels can be read by everyone but only the roster posts', () => {
		const list = overwritesFor('game', r);
		const everyone = list.find((o) => o.id === GUILD)!;
		expect(BigInt(everyone.deny) & P.ViewChannel).toBe(0n);
		expect(BigInt(everyone.deny) & P.SendMessages).toBe(P.SendMessages);
		expect(BigInt(list.find((o) => o.id === 'y')!.allow) & P.SendMessages).toBe(P.SendMessages);
	});

	it('staff channels are for managers and the bot only', () => {
		expect(
			overwritesFor('staff', r)
				.map((o) => o.id)
				.sort()
		).toEqual([GUILD, BOT, 'm'].sort());
	});
});
