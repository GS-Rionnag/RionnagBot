import { isActionFailure, isHttpError, isRedirect, json, type RequestEvent } from '@sveltejs/kit';
import type { PageActions, PageContext } from './pages/types.ts';

export const privateJson = (data: unknown, status = 200): Response =>
	json(data, { status, headers: { 'cache-control': 'private, no-store' } });

export const missingPage = () => privateJson({ error: 'There is no page here.' }, 404);

export async function respond(run: () => unknown): Promise<Response> {
	try {
		const result = await run();
		return isActionFailure(result) ? privateJson({ data: result.data }, result.status) : privateJson(result);
	} catch (error) {
		if (isRedirect(error)) return privateJson({ redirect: error.location });
		if (isHttpError(error)) return privateJson({ error: error.body.message }, error.status);
		throw error;
	}
}

export function runAction<Params extends Record<string, string>>(
	actions: PageActions<Params>,
	event: PageContext<Params> & Pick<RequestEvent, 'request'>
): Response | Promise<Response> {
	const name = event.url.searchParams.get('action') ?? 'default';
	if (!Object.hasOwn(actions, name)) return missingPage();
	const contentType = event.request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
	if (contentType !== 'application/x-www-form-urlencoded' && contentType !== 'multipart/form-data') {
		return privateJson({ error: 'Send the action as form data.' }, 415);
	}
	return respond(async () => {
		const result = await actions[name](event);
		return isActionFailure(result) ? result : { data: result ?? null };
	});
}
