import { missingPage, respond, runAction } from '#lib/server/web/json-api.ts';
import * as account from '#lib/server/web/pages/account.ts';
import * as dashboard from '#lib/server/web/pages/dashboard.ts';
import * as home from '#lib/server/web/pages/home.ts';
import * as layout from '#lib/server/web/pages/layout.ts';
import * as owner from '#lib/server/web/pages/owner.ts';
import * as profile from '#lib/server/web/pages/profile.ts';
import * as teamLayout from '#lib/server/web/pages/team-layout.ts';
import * as teamSettings from '#lib/server/web/pages/team-settings.ts';
import type { PageActions, PageContext } from '#lib/server/web/pages/types.ts';
import type { RequestHandler } from './$types';

const pages = { '': home, dashboard, account, owner };

type Event = Parameters<RequestHandler>[0];

function bindPage<Params extends Record<string, string>>(
	event: Event,
	params: Params,
	page: { load: (context: PageContext<Params>) => unknown; actions?: PageActions<Params> },
	extraLayout: () => object = () => ({})
) {
	const context = { ...event, params };
	return {
		get: () => respond(async () => {
			const data = await page.load(context);
			return { layout: { ...layout.load(context), ...extraLayout() }, page: data };
		}),
		post: () => page.actions ? runAction(page.actions, context) : missingPage()
	};
}

function resolvePage(event: Event) {
	const path = event.params.page ?? '';
	if (Object.hasOwn(pages, path)) return bindPage(event, {}, pages[path as keyof typeof pages]);
	const [section, id, tail, extra] = path.split('/');
	if (section === 'profile' && id && tail === undefined) {
		return bindPage(event, { game: id }, profile);
	}
	if (section === 'team' && id && tail === 'settings' && extra === undefined) {
		const params = { guild: id };
		return bindPage(event, params, teamSettings, () => teamLayout.load({ ...event, params }));
	}
}

export const GET: RequestHandler = (event) => resolvePage(event)?.get() ?? missingPage();
export const POST: RequestHandler = (event) => resolvePage(event)?.post() ?? missingPage();
