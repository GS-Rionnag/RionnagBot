/**
 * Cleans AI-written text before the assistant sends it. A stranger can try to talk the AI into
 * writing anything, so whatever pings or links is removed here, whatever the model was told:
 * mentions, addresses, markdown links and code fences. Timestamps (`<t:...>`) stay.
 */
export const REPLY_CHARS = 300;
/** As much of the model's text as is read at all. */
const READ_CHARS = 2000;

/** Each is replaced with a space, so what stood either side does not join into something new. */
const REMOVED: RegExp[] = [
	// Code fences, with any language named after one, and stray backticks.
	/```[\w+#.-]*(?=\r?\n)|`/g,
	// Mentions of users, roles and channels, and links to commands and server pages.
	/<(?:[@#]|id:|\/[^<>:]{0,100}:)[^<>]*>/g,
	// The start of one that is not closed.
	/<(?=[@#])/g,
	// Addresses with a scheme.
	/<?[a-z][a-z0-9+.-]{0,30}:\/\/[^\s<>]*>?/gi,
	/\b(?:mailto|tel|sms|data|javascript|magnet):[^\s<>]+/gi,
	/\bwww\.[^\s<>]+/gi,
	// Addresses without one: anything with a path, such as an invite, or with a common ending.
	/(?<![\p{L}\p{N}.-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/[^\s<>]*/gu,
	/(?<![\p{L}\p{N}.-])(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|gg|io|ly|co|me|app|dev|xyz|tv|ru|info|link|gift)(?![\p{L}\p{N}-])/giu,
	/@+(?:everyone|here)/gi
];

/** Characters that show as nothing and could keep a pattern from being seen. */
const INVISIBLE = /[\u00ad\u180e\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

function once(text: string): string {
	// A markdown link keeps only its words.
	let out = text.replace(INVISIBLE, '').replace(/!?\[([^[\]]*)\]\([^()]*\)/g, ' $1 ');
	for (const pattern of REMOVED) out = out.replace(pattern, ' ');
	return (
		out
			// What is left of a link that was not whole must not form one.
			.replace(/\]\(/g, '] (')
			// eslint-disable-next-line no-control-regex
			.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
			.trim()
	);
}

/** Cleans until nothing more changes: removing one thing can uncover another. */
function scrub(text: string): string {
	let clean = text;
	for (;;) {
		const next = once(clean);
		if (next === clean) return clean;
		clean = next;
	}
}

/** The text as it may be sent: at most 300 characters, and possibly nothing. */
export function sanitizeReply(text: string): string {
	const clean = scrub(text.slice(0, READ_CHARS).replace(/[\ud800-\udbff]$/, ''));
	const characters = Array.from(clean);
	if (characters.length <= REPLY_CHARS) return clean;
	// Cleaned again, since the cut can leave a shorter word that is an address.
	return scrub(characters.slice(0, REPLY_CHARS).join(''));
}
