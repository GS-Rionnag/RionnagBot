/** Pure text rules, matching the Python bot's reading of whitespace and links. */
import { isIPv6 } from 'node:net';

/** The characters Python treats as whitespace, as a regular expression class. */
export const SPACE =
	'[\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';

const SPACE_RUN = new RegExp(`${SPACE}+`);
const LINK = /^(?:https?:\/\/|www\.)[^<>]+$/i;
const AUTHORITY = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i;

/** Whether Python's `urlsplit` would find a host name in the address. */
function hasHost(address: string): boolean {
	const netloc = AUTHORITY.exec(address)?.[1];
	if (netloc === undefined) return false;
	const host = netloc.slice(netloc.lastIndexOf('@') + 1);
	if (!/[[\]]/.test(netloc)) return host.split(':')[0] !== '';
	// A bracketed host must be an IPv6 (or future version) address with only a port after it.
	const inside = /^\[([^\]]*)\](?::.*)?$/.exec(host)?.[1];
	if (inside === undefined) return false;
	return /^v[a-f0-9]+\..+$/i.test(inside) ? inside.startsWith('v') : isIPv6(inside);
}

export function onlyUrls(text: string): boolean {
	const parts = text.split(SPACE_RUN).filter(Boolean);
	return (
		parts.length > 0 &&
		parts.every((part) => {
			const link = part.startsWith('<') && part.endsWith('>') ? part.slice(1, -1) : part;
			return LINK.test(link) && hasHost(link.includes('://') ? link : `https://${link}`);
		})
	);
}
