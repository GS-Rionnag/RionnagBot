import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	if (locals.unverified) {
		error(503, 'Discord could not confirm your membership. Please try again in a minute.');
	}
	if (!locals.user) redirect(303, '/');
	return { name: locals.user.displayName };
};
