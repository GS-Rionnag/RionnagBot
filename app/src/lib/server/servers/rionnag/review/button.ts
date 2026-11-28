/** The Accept and Reject buttons. The router has already checked the server. */
import { MessageFlags, type MessageComponentInteraction } from 'discord.js';
import type { ComponentHandler } from '../../../bot/types.ts';
import type { Db } from '../../../db/index.ts';
import { getGame } from '../../../forms/games.ts';
import type { RionnagDiscord } from '../discord.ts';
import { grantTryoutRole, memberRoleIds } from '../roles.ts';
import type { Warn } from '../warn.ts';
import { canReview, decide, matchesReviewPost, reviewApplication } from './store.ts';

export interface ReviewButtonDeps {
	db: Db;
	discord: RionnagDiscord;
	warn: Warn;
	changed(): void;
	now?(): number;
}

const NUMBER = /^\d{1,15}$/;
const GONE = 'This application no longer exists.';

export function reviewButton(deps: ReviewButtonDeps): ComponentHandler {
	const { db, discord, warn, changed, now = () => Math.floor(Date.now() / 1000) } = deps;
	return {
		name: 'review',
		async execute(interaction, [action, id = '', revision = '']) {
			const press = interaction as MessageComponentInteraction;
			const reply = (content: string) =>
				press.reply({ content, flags: MessageFlags.Ephemeral });
			if (
				!press.isButton() ||
				(action !== 'accept' && action !== 'reject') ||
				!NUMBER.test(id) ||
				!NUMBER.test(revision)
			) {
				return reply('That button no longer works.');
			}
			const application = reviewApplication(db, Number(id));
			const game = application && getGame(application.game);
			const post = { channelId: press.channelId, messageId: press.message.id };
			if (!application || !game || !matchesReviewPost(application, post)) return reply(GONE);
			const reviewer = {
				reviewerId: press.user.id,
				ownerId: press.guild?.ownerId,
				roleIds: memberRoleIds(press.member),
				applicantId: application.discordId
			};
			if (!canReview(reviewer, game)) {
				return reply(
					reviewer.reviewerId === reviewer.applicantId
						? 'You cannot review your own application.'
						: `Only ${game.name} managers and the server owner can review this.`
				);
			}

			await press.deferReply({ flags: MessageFlags.Ephemeral });
			const accept = action === 'accept';
			const result = decide(
				db,
				{
					applicationId: application.id,
					revision: Number(revision),
					accept,
					reviewerId: reviewer.reviewerId,
					post
				},
				now()
			);
			changed();
			let content = {
				missing: GONE,
				already: 'Someone already decided this application.',
				stale: 'The applicant changed this application. Check the updated post, then press again.',
				ok: accept ? 'Accepted.' : 'Rejected.'
			}[result];
			if (result === 'ok' && accept) {
				try {
					await grantTryoutRole(db, discord, application.id);
				} catch (error) {
					warn(`role:${application.id}`, 'Could not give the tryout role; it will be retried', error);
					content =
						'Accepted, but I could not give the tryout role yet. I will keep trying: check that ' +
						'I have Manage Roles and that my role is above the team roles.';
				}
			}
			await press.editReply({ content });
		}
	};
}
