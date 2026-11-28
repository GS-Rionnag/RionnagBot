/** Pages for members only. */
import { error, redirect } from '@sveltejs/kit';
import type { Member } from './members.ts';

export function requireMember(locals: App.Locals): Member {
	if (locals.unverified) {
		error(503, 'Discord could not confirm your membership. Please try again in a minute.');
	}
	if (!locals.user) redirect(303, '/');
	return locals.user;
}
