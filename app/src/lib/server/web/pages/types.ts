import type { RequestEvent } from '@sveltejs/kit';

export type PageContext<Params extends Record<string, string | undefined> = Record<string, string>> =
	Pick<RequestEvent<Params>, 'locals' | 'params' | 'url' | 'cookies'>;

export type PageActions<Params extends Record<string, string> = Record<string, string>> =
	Record<string, (event: PageContext<Params> & Pick<RequestEvent, 'request'>) => unknown>;
