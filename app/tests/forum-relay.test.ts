/** The forum relay: posts, replay, both directions, ticks, closing and failures. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	accountCreatedAt,
	postTitle,
	stripMentions
} from '../src/lib/server/features/conversations/forum.ts';
import {
	addForumTeam,
	conversationHarness,
	MANAGER_ID,
	PERSON,
	type ConversationHarness
} from './conversation-harness.ts';
import { discordError } from './relay-fake.ts';
import { GUILD, NOW, OTHER_GUILD } from './scrim-fixtures.ts';

let h: ConversationHarness;
let forumId: string;

beforeEach(() => {
	h = conversationHarness();
	forumId = addForumTeam(h.db, h.fake);
});
afterEach(() => h.db.close());

/** DMs naming a listed item and agreeing to it, each handled in turn. */
async function accept(number: number) {
	for (const text of [`#${number}`, 'yes']) {
		h.dm(text);
		await h.intake.processInbox();
	}
}

/** A listed item the person agreed to: returns the open conversation and its thread. */
async function opened() {
	const item = h.list(GUILD, 5);
	await accept(item.number);
	const conversation = h.store.openFor(PERSON)!;
	return {
		item,
		conversation,
		thread: h.fake.state.threads.get(conversation.threadId!)!
	};
}

const managerSays = (
	threadId: string,
	content: string,
	extra: Partial<Parameters<ConversationHarness['forum']['onThreadMessage']>[0]> = {}
) =>
	h.forum.onThreadMessage({
		id: `manager-${content.length}-${Math.random()}`,
		channelId: threadId,
		guildId: GUILD,
		authorId: MANAGER_ID,
		fromHuman: true,
		content,
		attachments: [],
		...extra
	});

describe('opening', () => {
	test('a post titled "<name> · #<n> · <time>" with the details and buttons', async () => {
		addForumTeam(h.db, h.fake, OTHER_GUILD);
		const { item, conversation, thread } = await opened();
		expect(thread.forumId).toBe(forumId);
		expect(thread.starter.managerRoleId).toBe(`manager-${GUILD}`);
		expect(thread.title).toBe(
			postTitle('Opponent', item.number, item.startsAt, 'America/New_York')
		);
		expect(thread.title).toMatch(
			new RegExp(`^Opponent · #${item.number} · \\w{3}, \\w{3} \\d+, \\d+:\\d{2} [AP]M E[SD]T$`)
		);
		const embed = thread.starter.embeds![0] as {
			fields: { name: string; value: string }[];
		};
		const fields = Object.fromEntries(embed.fields.map((f) => [f.name, f.value]));
		expect(fields['Discord name']).toBe('Opponent');
		expect(fields.ID).toBe(PERSON);
		expect(fields['Account age']).toContain(`<t:${accountCreatedAt(PERSON)}:R>`);
		expect(fields[`Item #${item.number}`]).toContain(`<t:${item.startsAt}:F>`);
		expect(fields['Rank range']).toBe('Diamond I - Grandmaster III');
		expect(thread.starter.buttons!.map((b) => b.label)).toEqual([
			'Confirm scrim',
			'Cancel scrim',
			'Close conversation'
		]);
		expect(thread.starter.buttons![0].customId).toBe(`conversations:confirm:${conversation.id}`);
		expect(h.teamLog()).toContain(
			`A scrim request conversation opened for <t:${item.startsAt}:F>.`
		);
	});

	test('replays the conversation in order, as the person and as the assistant', async () => {
		const item = h.list(GUILD, 5);
		h.dm('scrim tonight?');
		h.dm(`ok #${item.number}`);
		await h.intake.processInbox();
		h.dm('yes');
		await h.intake.processInbox();
		const thread = h.fake.state.threads.get(h.store.openFor(PERSON)!.threadId!)!;
		expect(thread.posts.map((p) => [p.username, p.content])).toEqual([
			['Opponent', 'scrim tonight?'],
			['Opponent', `ok #${item.number}`],
			[
				'Assistant',
				`Do you want the scrim at <t:${item.startsAt}:F> (Diamond I - Grandmaster III)? Reply yes or no.`
			],
			['Opponent', 'yes'],
			[
				'Assistant',
				`Got it, #${item.number}: <t:${item.startsAt}:F>. A team manager will reply here shortly.`
			]
		]);
		expect(thread.posts[0].avatarUrl).toBe('https://cdn.discordapp.com/avatars/opponent.png');
		expect(thread.posts[4].avatarUrl).toBe('https://cdn.discordapp.com/assistant.png');
	});
});

describe('person to post', () => {
	test('each DM is posted through the webhook, then ticked', async () => {
		const { thread } = await opened();
		const dmId = h.dm('what ranks?');
		await h.intake.processInbox();
		expect(thread.posts.at(-1)).toMatchObject({
			username: 'Opponent',
			content: 'what ranks?'
		});
		const react = h.outbox('react').at(-1)!;
		expect(react.payload).toEqual({
			channel_id: `dmch-${PERSON}`,
			message_id: dmId,
			emoji: '✅'
		});
	});

	test('attachments are uploaded up to the limit and linked beyond it', async () => {
		const { thread } = await opened();
		const small = 'https://cdn.discordapp.com/attachments/1/2/small.png';
		const big = 'https://cdn.discordapp.com/attachments/1/2/big.mp4';
		h.fake.state.files.set(small, 1000);
		h.fake.state.files.set(big, 30 * 1024 * 1024);
		h.dm('', {
			attachments: [
				{ url: small, filename: 'small.png', size: 1000 },
				{ url: big, filename: 'big.mp4', size: 30 * 1024 * 1024 }
			]
		});
		await h.intake.processInbox();
		const post = thread.posts.at(-1)!;
		expect(post.files.map((f) => f.name)).toEqual(['small.png']);
		expect(post.content).toBe(big);
	});

	test('a sticker alone is still shown', async () => {
		const { thread } = await opened();
		h.dm('');
		await h.intake.processInbox();
		expect(thread.posts.at(-1)!.content).toBe('*(a sticker or forwarded message)*');
	});
});

describe('post to person', () => {
	test('a manager message is sent as a DM and ticked once delivered', async () => {
		const { conversation } = await opened();
		await h.forum.onThreadMessage({
			id: 'manager-msg',
			channelId: conversation.threadId!,
			guildId: GUILD,
			authorId: MANAGER_ID,
			fromHuman: true,
			content: 'hey <@123456789012345678> we are ready @everyone',
			attachments: [
				{
					url: 'https://cdn.discordapp.com/a/b/lineup.png',
					name: 'lineup.png',
					size: 10
				}
			]
		});
		const send = h.outbox('dm_send').at(-1)!;
		expect(send.payload).toMatchObject({
			user_id: PERSON,
			content: 'hey we are ready everyone',
			attachments: [
				{
					url: 'https://cdn.discordapp.com/a/b/lineup.png',
					filename: 'lineup.png'
				}
			]
		});
		h.finish(send.id, 'done');
		await h.delivery.settle();
		expect(h.fake.state.reactions).toContain(`${conversation.threadId}/manager-msg ✅`);
		await h.delivery.settle();
		expect(h.fake.state.reactions.filter((r) => r.includes('manager-msg'))).toHaveLength(1);
	});

	test('; notes, bots and webhooks are not sent', async () => {
		const { conversation } = await opened();
		const before = h.outbox('dm_send').length;
		await managerSays(conversation.threadId!, '; they look smurfy');
		await managerSays(conversation.threadId!, 'from a bot', {
			fromHuman: false
		});
		expect(h.outbox('dm_send')).toHaveLength(before);
	});

	test('closed DMs get ❌ and a note, with no retry', async () => {
		const { conversation } = await opened();
		await managerSays(conversation.threadId!, 'are you there');
		const send = h.outbox('dm_send').at(-1)!;
		h.finish(send.id, 'failed', 'dm_closed');
		await h.delivery.settle();
		await h.delivery.settle();
		expect(h.fake.state.reactions.filter((r) => r.endsWith('❌'))).toHaveLength(1);
		const notes = h.fake.state.sent.filter((s) => s.channelId === conversation.threadId);
		expect(notes.map((n) => n.message.content)).toEqual([
			'Couldn’t deliver that message: they don’t accept DMs from the assistant.'
		]);
		expect(h.outbox('dm_send').filter((r) => r.payload.content === 'are you there')).toHaveLength(
			1
		);
	});

	test('a send that expired in the queue counts as failed', async () => {
		const { conversation } = await opened();
		await managerSays(conversation.threadId!, 'hello?');
		h.finish(h.outbox('dm_send').at(-1)!.id, 'failed', 'expired');
		await h.delivery.settle();
		expect(h.fake.state.reactions.at(-1)).toMatch(/❌$/);
	});
});

describe('buttons', () => {
	const press = (action: string, id: number, threadId: string | null, userId = MANAGER_ID) =>
		h.forum.press(action, String(id), {
			userId,
			guildId: GUILD,
			channelId: threadId
		});

	test('Confirm passes the person as the opponent', async () => {
		const { item, conversation } = await opened();
		const answer = await press('confirm', conversation.id, conversation.threadId);
		expect(h.scrims.confirmScrim).toHaveBeenCalledWith(GUILD, item.startsAt, MANAGER_ID, PERSON);
		expect(answer).toEqual({
			content: `Scrim confirmed by <@${MANAGER_ID}>.`,
			ephemeral: false
		});
	});

	test('Cancel only asks "are you sure?" first', async () => {
		const { item, conversation } = await opened();
		const answer = await press('cancel', conversation.id, conversation.threadId);
		expect(h.scrims.cancelScrim).not.toHaveBeenCalled();
		expect(answer).toEqual({
			content: `Are you sure? This cancels the confirmed scrim at <t:${item.startsAt}:F> for the whole team and can’t be undone.`,
			ephemeral: true,
			confirm: { action: 'cancelyes', label: 'Yes, cancel the scrim' }
		});
	});

	test('Yes, cancel cancels the team’s scrim at that time', async () => {
		const { item, conversation } = await opened();
		const answer = await press('cancelyes', conversation.id, conversation.threadId);
		expect(h.scrims.cancelScrim).toHaveBeenCalledWith(GUILD, item.startsAt, MANAGER_ID);
		expect(answer.ephemeral).toBe(false);
	});

	test('Yes, cancel is for Managers only', async () => {
		const { conversation } = await opened();
		await press('cancelyes', conversation.id, conversation.threadId, PERSON);
		expect(h.scrims.cancelScrim).not.toHaveBeenCalled();
	});

	test('only Managers, and only in the conversation’s own post', async () => {
		const { conversation } = await opened();
		expect((await press('confirm', conversation.id, conversation.threadId, PERSON)).ephemeral).toBe(
			true
		);
		expect((await press('confirm', conversation.id, 'other-thread')).content).toBe(
			'This conversation has ended.'
		);
		expect(h.scrims.confirmScrim).not.toHaveBeenCalled();
	});

	test('Close ends the relay, locks the post and tells the person the AI is back', async () => {
		const { conversation, thread } = await opened();
		const sends = h.outbox('dm_send').length;
		await press('close', conversation.id, conversation.threadId);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
		expect(thread.closed).toBe(true);
		expect(h.outbox('dm_send').slice(sends).map((r) => r.payload.content)).toEqual([
			'This scrim conversation has ended. Messages are handled by AI again.'
		]);
		expect((await press('close', conversation.id, conversation.threadId)).content).toBe(
			'This conversation has ended.'
		);
	});
});

describe('closing in Discord', () => {
	test('archives and locks the post even when sending the closing note fails', async () => {
		const { conversation, thread } = await opened();
		vi.spyOn(h.fake.discord, 'send').mockRejectedValueOnce(discordError(50035));
		await h.forum.press('close', String(conversation.id), {
			userId: MANAGER_ID,
			guildId: GUILD,
			channelId: conversation.threadId
		});
		expect(thread.closed).toBe(true);
	});

	test('an archived or locked post ends the relay; reopening does not resume it', async () => {
		const { conversation } = await opened();
		const told = h.outbox('dm_send').length;
		await h.forum.onThreadClosed(conversation.threadId!);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
		expect(h.outbox('dm_send').slice(told).map((r) => r.payload.content)).toEqual([
			'This scrim conversation has ended. Messages are handled by AI again.'
		]);
		const sends = h.outbox('dm_send').length;
		await managerSays(conversation.threadId!, 'still there?');
		expect(h.outbox('dm_send')).toHaveLength(sends);
		// The person's next DM starts routing again.
		h.dm('hello again');
		await h.intake.processInbox();
		expect(h.store.openFor(PERSON)).toBeUndefined();
	});
});

describe('failures', () => {
	test('a deleted webhook is made again once', async () => {
		const { thread } = await opened();
		h.fake.state.webhooks.clear();
		h.dm('still on?');
		await h.intake.processInbox();
		expect(thread.posts.at(-1)!.content).toBe('still on?');
		const team = h.db.prepare('SELECT webhook_id FROM teams WHERE guild_id = ?').pluck().get(GUILD);
		expect(team).not.toBe(`hook-${GUILD}`);
		expect(h.fake.state.webhooks.has(team as string)).toBe(true);
	});

	test('a deleted forum ends the conversation, is logged, and the next DM routes afresh', async () => {
		const { conversation } = await opened();
		h.fake.state.forums.clear();
		h.dm('hello?');
		await expect(h.intake.processInbox()).resolves.toBe(1);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
		expect(h.teamLog().at(-1)).toContain('ended: its post, the forum or the webhook is gone');
		h.dm('anyone?');
		await h.intake.processInbox();
		expect(h.store.openFor(PERSON)).toBeUndefined();
		expect(h.owner.fallback).toHaveBeenCalled();
	});

	test('a deleted post ends the conversation', async () => {
		const { conversation } = await opened();
		await h.forum.onThreadGone(conversation.threadId!);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
	});

	test('a deleted forum channel ends all of the team’s conversations', async () => {
		const { conversation } = await opened();
		await h.forum.onChannelGone(GUILD, forumId);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
	});

	test('a team that left ends its conversations', async () => {
		const { conversation } = await opened();
		await h.forum.teamInactive(GUILD);
		expect(h.store.byId(conversation.id)!.status).toBe('closed');
	});
});

describe('a webhook call that fails', () => {
	const breakWebhook = () => {
		const working = h.fake.discord.executeWebhook;
		h.fake.discord.executeWebhook = async () => {
			throw discordError(0);
		};
		return () => void (h.fake.discord.executeWebhook = working);
	};

	test('is tried again on the sweep, then ticked, and posted only once', async () => {
		const { thread } = await opened();
		const mend = breakWebhook();
		const dmId = h.dm('are you there');
		await h.intake.processInbox();
		mend();
		await h.forum.retryUnposted();
		await h.forum.retryUnposted();
		expect(thread.posts.filter((p) => p.content === 'are you there')).toHaveLength(1);
		expect(h.outbox('react').at(-1)!.payload).toMatchObject({ message_id: dmId, emoji: '✅' });
	});

	test('keeps messages in order', async () => {
		const { thread } = await opened();
		const mend = breakWebhook();
		h.dm('first');
		h.dm('second');
		await h.intake.processInbox();
		await h.forum.retryUnposted();
		mend();
		await h.forum.retryUnposted();
		expect(thread.posts.slice(-2).map((p) => p.content)).toEqual(['first', 'second']);
	});

	test('is given up after repeated failures, and the post says so once', async () => {
		const { conversation } = await opened();
		breakWebhook();
		h.dm('are you there');
		await h.intake.processInbox();
		for (let sweep = 0; sweep < 15; sweep++) await h.forum.retryUnposted();
		const notes = h.fake.state.sent.filter((s) => s.channelId === conversation.threadId);
		expect(notes.map((n) => n.message.content)).toEqual([
			'Couldn’t post one of their messages here. It is in the assistant’s DMs.'
		]);
		expect(h.store.messages(conversation.id).at(-1)!.status).toBe('failed');
	});

	test('a retry while the message is being posted does not post it twice', async () => {
		const { thread } = await opened();
		const working = h.fake.discord.executeWebhook;
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		h.fake.discord.executeWebhook = async (...args) => {
			await held;
			return working(...args);
		};
		h.dm('slow one');
		const handling = h.intake.processInbox();
		const retrying = h.forum.retryUnposted();
		release();
		await Promise.all([handling, retrying]);
		expect(thread.posts.filter((p) => p.content === 'slow one')).toHaveLength(1);
	});
});

describe('outreach', () => {
	const seed = (outboxId: number) => ({
		outreachId: 1,
		guildId: GUILD,
		startsAt: NOW + 5 * 3600,
		endsAt: NOW + 7 * 3600,
		personId: PERSON,
		offer: {
			messageId: 'offer',
			url: 'https://discord.com/channels/1/2/3',
			rankMinimum: 'Diamond I',
			rankMaximum: 'Diamond III'
		},
		rankMin: 'Diamond I',
		rankMax: 'Grandmaster III',
		content: 'Hi! We’re looking for a scrim',
		outboxId,
		at: NOW
	});
	const queued = () =>
		Number(
			h.db
				.prepare(
					`INSERT INTO sidecar_outbox(kind, payload, created_at, updated_at)
					VALUES ('dm_send', '{"user_id":"x","content":"Hi","nonce":"n"}', 0, 0)`
				)
				.run().lastInsertRowid
		);

	test('opens a post with the message already queued, and does not queue it again', async () => {
		h.fake.state.users.set(PERSON, { name: 'Rival Captain', avatarUrl: null });
		const outboxId = queued();
		await h.forum.onOutreach(seed(outboxId));
		const conversation = h.store.openFor(PERSON)!;
		const thread = h.fake.state.threads.get(conversation.threadId!)!;
		expect(thread.title).toMatch(/^Rival Captain · outreach · /);
		expect(thread.posts.map((p) => [p.username, p.content])).toEqual([
			['Assistant', 'Hi! We’re looking for a scrim']
		]);
		expect(h.outbox('dm_send')).toHaveLength(1);
		h.finish(outboxId, 'done');
		await h.delivery.settle();
		expect(h.fake.state.reactions.at(-1)).toBe(`${conversation.threadId}/${thread.posts[0].id} ✅`);
		// Their reply goes into the post.
		h.dm('sure, what ranks?');
		await h.intake.processInbox();
		expect(thread.posts.at(-1)!.content).toBe('sure, what ranks?');
	});

	test('without a forum no conversation opens and the outreach stays', async () => {
		h.fake.state.forums.clear();
		await h.forum.onOutreach(seed(queued()));
		expect(h.store.openFor(PERSON)).toBeUndefined();
		expect(h.scrims.endOutreach).not.toHaveBeenCalled();
		expect(h.teamLog().at(-1)).toContain('its post could not be made');
	});

	test('takes in nothing said before it, and takes the person off the owner', async () => {
		h.store.addMessage({
			personId: PERSON,
			conversationId: null,
			direction: 'in',
			content: 'a word for the owner only',
			createdAt: NOW - 600
		});
		await h.forum.onOutreach(seed(queued()));
		const thread = h.fake.state.threads.get(h.store.openFor(PERSON)!.threadId!)!;
		expect(thread.posts.map((p) => p.content)).toEqual(['Hi! We’re looking for a scrim']);
		expect(h.owner.forget).toHaveBeenCalledWith(PERSON);
	});

	test('whose post cannot be made leaves no message for another team to see', async () => {
		h.fake.state.forums.clear();
		await h.forum.onOutreach(seed(queued()));
		addForumTeam(h.db, h.fake, OTHER_GUILD);
		const item = h.list(OTHER_GUILD, 8);
		await accept(item.number);
		const conversation = h.store.openFor(PERSON)!;
		expect(conversation.guildId).toBe(OTHER_GUILD);
		const posts = h.fake.state.threads.get(conversation.threadId!)!.posts.map((p) => p.content);
		expect(posts).not.toContain('Hi! We’re looking for a scrim');
	});

	test('sends only two follow-ups until they answer', async () => {
		await h.forum.onOutreach(seed(queued()));
		const threadId = h.store.openFor(PERSON)!.threadId!;
		for (const [index, text] of ['one', 'two', 'three'].entries()) {
			await managerSays(threadId, text, { id: `follow-${index}` });
		}
		const said = () => h.outbox('dm_send').map((row) => row.payload.content);
		expect(said().slice(1)).toEqual(['one', 'two']);
		expect(h.fake.state.reactions).toContain(`${threadId}/follow-2 ❌`);
		expect(h.fake.state.sent.at(-1)!.message.content).toMatch(/^Not sent: they haven’t answered/);
		// Once they write back, the Managers can say what they like.
		h.dm('yes, tell me more');
		await h.intake.processInbox();
		await managerSays(threadId, 'four', { id: 'follow-3' });
		expect(said().at(-1)).toBe('four');
	});

	test('closing an outreach conversation gives the outreach up', async () => {
		await h.forum.onOutreach(seed(queued()));
		h.db
			.prepare(
				`INSERT INTO outreach(guild_id, starts_at, person_id, offer_message_id, status, at)
			VALUES (?, ?, ?, 'offer', 'open', ?)`
			)
			.run(GUILD, NOW + 5 * 3600, PERSON, NOW);
		const conversation = h.store.openFor(PERSON)!;
		await h.forum.press('close', String(conversation.id), {
			userId: MANAGER_ID,
			guildId: GUILD,
			channelId: conversation.threadId
		});
		expect(h.scrims.endOutreach).toHaveBeenCalledWith(GUILD, NOW + 5 * 3600);
	});

	test('a failed outreach message closes its conversation', async () => {
		await h.forum.onOutreach(seed(queued()));
		await h.forum.onOutreachEnded({
			outreachId: 1,
			guildId: GUILD,
			startsAt: NOW + 5 * 3600,
			personId: PERSON,
			reason: 'failed',
			error: 'dm_closed',
			sent: false
		});
		expect(h.store.openFor(PERSON)).toBeUndefined();
	});

	test('a withdrawn, unanswered outreach closes; a sent one stays open', async () => {
		await h.forum.onOutreach(seed(queued()));
		const end = {
			outreachId: 1,
			guildId: GUILD,
			startsAt: NOW + 5 * 3600,
			personId: PERSON
		};
		await h.forum.onOutreachEnded({ ...end, reason: 'confirmed', sent: true });
		expect(h.store.openFor(PERSON)).toBeDefined();
		await h.forum.onOutreachEnded({
			...end,
			reason: 'range_changed',
			sent: false
		});
		expect(h.store.openFor(PERSON)).toBeUndefined();
	});
});

test('mentions are stripped', () => {
	expect(stripMentions('<@1> <@!2> <@&3> <#4> @here hi')).toBe('here hi');
});
