import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	return {
		user: user && {
			displayName: user.displayName,
			avatarUrl: user.avatarHash
				? `https://cdn.discordapp.com/avatars/${user.discordId}/${user.avatarHash}.png?size=64`
				: null
		}
	};
};
