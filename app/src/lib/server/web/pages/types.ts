import type { Cookies } from '../http.ts';
import type { Member } from '../members.ts';

export interface Locals {
	/** The signed-in Discord account. */
	user: Member | null;
}

export interface PageContext<Params extends Record<string, string | undefined> = Record<string, string>> {
	locals: Locals;
	params: Params;
	url: URL;
	cookies: Cookies;
}

export type PageActions<Params extends Record<string, string> = Record<string, string>> =
	Record<string, (event: PageContext<Params> & { request: Request }) => unknown>;
