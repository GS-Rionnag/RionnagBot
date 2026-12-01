/**
 * The small vocabulary pages use to answer a request: refuse it, send it elsewhere, or report
 * what was wrong with a form. The API turns these into HTTP responses.
 */

export class HttpError extends Error {
	override name = 'HttpError';
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export class Redirect {
	readonly status: 302 | 303;
	readonly location: string;

	constructor(status: 302 | 303, location: string) {
		this.status = status;
		this.location = location;
	}
}

export class ActionFailure<T = unknown> {
	readonly status: number;
	readonly data: T;

	constructor(status: number, data: T) {
		this.status = status;
		this.data = data;
	}
}

export function error(status: number, message: string): never {
	throw new HttpError(status, message);
}

export function redirect(status: 302 | 303, location: string): never {
	throw new Redirect(status, location);
}

export const fail = <T>(status: number, data: T) => new ActionFailure(status, data);

export const isHttpError = (value: unknown, status?: number): value is HttpError =>
	value instanceof HttpError && (status === undefined || value.status === status);
export const isRedirect = (value: unknown): value is Redirect => value instanceof Redirect;
export const isActionFailure = (value: unknown): value is ActionFailure =>
	value instanceof ActionFailure;

export function json(data: unknown, init: ResponseInit = {}): Response {
	const headers = new Headers(init.headers);
	headers.set('content-type', 'application/json');
	return new Response(JSON.stringify(data), { ...init, headers });
}

export interface CookieOptions {
	path: string;
	httpOnly: boolean;
	sameSite: 'lax';
	secure: boolean;
	maxAge: number;
}

export interface Cookies {
	get(name: string): string | undefined;
	set(name: string, value: string, options: CookieOptions): void;
	delete(name: string, options: CookieOptions): void;
}

function decoded(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/** One request's cookies, and the `Set-Cookie` headers its response has to carry. */
export function createCookies(header: string | null): Cookies & { headers(): string[] } {
	const values = new Map<string, string>();
	for (const part of header?.split(';') ?? []) {
		const equals = part.indexOf('=');
		if (equals < 1) continue;
		const name = part.slice(0, equals).trim();
		// The first of two cookies with one name is the more specific one.
		if (!values.has(name)) values.set(name, decoded(part.slice(equals + 1).trim()));
	}
	const changes = new Map<string, string>();
	const write = (name: string, value: string, options: CookieOptions) => {
		const attributes = [
			`${name}=${encodeURIComponent(value)}`,
			`Max-Age=${options.maxAge}`,
			`Path=${options.path}`,
			...(options.httpOnly ? ['HttpOnly'] : []),
			...(options.secure ? ['Secure'] : []),
			'SameSite=Lax'
		];
		changes.set(`${name};${options.path}`, attributes.join('; '));
	};
	return {
		get: (name) => values.get(name),
		set(name, value, options) {
			values.set(name, value);
			write(name, value, options);
		},
		delete(name, options) {
			values.delete(name);
			write(name, '', { ...options, maxAge: 0 });
		},
		headers: () => [...changes.values()]
	};
}
