import type { PageContext } from '#lib/server/web/pages/types.ts';

export type RequestContext = PageContext<Record<string, string>> & { request: Request };
export type Handler = (context: RequestContext) => Response | Promise<Response>;

export interface Route {
	/** `:name` matches one segment; a final `**` matches the rest. */
	path: string;
	GET?: Handler;
	POST?: Handler;
}
