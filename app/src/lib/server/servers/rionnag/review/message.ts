/** The staff review post: the member's answers, and Accept and Reject while it waits. */
import { ButtonStyle, ComponentType } from 'discord.js';
import { DAY_NAMES, describeWeek } from '../../../../availability.ts';
import { zoneLabel } from '../../../../time.ts';
import { componentId } from '../../../bot/registry.ts';
import type { Db } from '../../../db/index.ts';
import { getGame } from '../../../forms/games.ts';
import { getProfile } from '../../../profiles/store.ts';
import { getMember } from '../../../web/members.ts';
import type { Message } from '../discord.ts';
import { plainText } from '../text.ts';
import { reviewApplication } from './store.ts';

const LOOK = {
	pending: { color: 0xf0b232, word: 'Waiting for review' },
	accepted: { color: 0x23a55a, word: 'Accepted' },
	rejected: { color: 0xda373c, word: 'Rejected' }
};

const field = (name: string, value: string, inline = false) => ({
	name: name.slice(0, 256),
	value: value.slice(0, 1024) || 'Not set',
	inline
});

export function reviewMessage(db: Db, applicationId: number, publicOrigin: string): Message | null {
	const application = reviewApplication(db, applicationId);
	if (!application) return null;
	const { discordId, status, revision, decidedBy, decidedAt } = application;
	const game = getGame(application.game);
	const member = getMember(db, discordId);
	const profile = getProfile(db, discordId, application.game);
	if (!game || !member || !profile) return null;

	const role = (key: string | null) => game.roles.find((r) => r.key === key)?.label ?? 'None';
	const week = describeWeek(profile.availability)
		.map(({ day, ranges }) => `${DAY_NAMES[day]}: ${ranges.join(', ')}`)
		.join('\n');
	const decision =
		status === 'pending'
			? LOOK.pending.word
			: `${LOOK[status].word} by <@${decidedBy}> <t:${decidedAt}:f>`;
	const button = (action: 'accept' | 'reject', label: string, style: ButtonStyle) => ({
		type: ComponentType.Button as const,
		style: style as ButtonStyle.Success | ButtonStyle.Danger,
		label,
		custom_id: componentId('rionnag', 'review', action, String(applicationId), String(revision))
	});

	return {
		embeds: [
			{
				title: `${game.name} application`,
				color: LOOK[status].color,
				description:
					`<@${discordId}> · ${plainText(member.displayName)} (${plainText(member.username)})\n` +
					`[Open the site](${publicOrigin})`,
				fields: [
					field(
						'Game account',
						`${plainText(profile.accountName ?? '')} (ID ${plainText(profile.accountUid ?? '')})`
					),
					field('Main role', role(profile.bestRole), true),
					field('Second role', role(profile.secondRole), true),
					field(`Weekly times (${zoneLabel(profile.timeZone)})`, week),
					...game.questions
						.filter((question) => profile.answers[question.key])
						.slice(0, 18)
						.map((question) => field(question.label, plainText(profile.answers[question.key]))),
					field('Status', decision)
				],
				footer: { text: `Application #${applicationId}` }
			}
		],
		components:
			status === 'pending'
				? [
						{
							type: ComponentType.ActionRow,
							components: [
								button('accept', 'Accept', ButtonStyle.Success),
								button('reject', 'Reject', ButtonStyle.Danger)
							]
						}
					]
				: []
	};
}
