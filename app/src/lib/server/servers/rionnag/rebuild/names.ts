/**
 * Plain, readable names: decorative Unicode letters become ordinary ones and symbols are dropped.
 */
export type NameKind = 'text' | 'voice' | 'category' | 'role' | 'server';

const SMALL_CAPS: Record<string, string> = Object.fromEntries(
	[...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢ'].map((letter, i) => [letter, 'abcdefghijklmnopqrstuvwyz'[i]])
);

export function plainName(name: string, kind: NameKind): string {
	const letters = [...name.normalize('NFKC')]
		.map((char) => SMALL_CAPS[char] ?? char)
		.join('')
		.replaceAll('&', ' and ')
		// Anything that is not a plain letter, digit or simple punctuation is decoration.
		.replace(/[^A-Za-z0-9 _'.-]+/g, ' ');
	if (kind === 'text') {
		const slug = letters
			.toLowerCase()
			.replace(/['.]/g, '')
			.replace(/[\s_-]+/g, '-')
			.replace(/^-+|-+$/g, '');
		return slug || 'channel';
	}
	const words = letters
		.replace(/[\s_]+/g, ' ')
		.replace(/^[\s'.-]+|[\s'.-]+$/g, '')
		.replace(/\s*-\s*-+\s*/g, ' - ');
	return words || (kind === 'role' ? 'role' : kind === 'server' ? 'server' : 'channel');
}
