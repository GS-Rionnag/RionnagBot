import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

const PROBLEMS: Record<string, string> = {
	denied: 'Discord login was cancelled.',
	state: 'That login link expired. Please try again.',
	not_member: 'Join the RIONNAG eSports Discord server first, then log in again.',
	unavailable: 'Discord could not complete the login. Please try again in a minute.'
};

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) redirect(303, '/dashboard');
	const reason = locals.unverified ? 'unavailable' : (url.searchParams.get('error') ?? '');
	// Only our own wording is ever shown, never text from the address bar.
	return { problem: Object.hasOwn(PROBLEMS, reason) ? PROBLEMS[reason] : null };
};
