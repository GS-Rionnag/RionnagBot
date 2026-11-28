import { describe, expect, it } from 'vitest';
import { plainName } from '../src/lib/server/servers/rionnag/rebuild/names.ts';

describe('plainName', () => {
	it('turns the real server decorations into plain text', () => {
		expect(plainName('╭♣⋅𝙲𝚑𝚊𝚝', 'text')).toBe('chat');
		expect(plainName('┊♣⋅𝙷𝚒𝚐𝚑𝚕𝚒𝚐𝚑𝚝𝚜＆𝙲𝚕𝚒𝚙𝚜', 'text')).toBe('highlights-and-clips');
		expect(plainName('┊✮⋅𝚂𝚔𝚒𝚛𝚖𝚜-𝙾𝚙𝚙𝚘𝚛𝚝𝚞𝚗𝚒𝚝𝚒𝚎𝚜', 'text')).toBe('skirms-opportunities');
		expect(plainName('【Ｍａｒｖｅｌ　Ｒｉｖａｌｓ】', 'category')).toBe('Marvel Rivals');
		expect(plainName('【Ｗｅｌｃｏｍｅ！】', 'category')).toBe('Welcome');
		expect(plainName('╰♣⋅𝚅𝙲', 'voice')).toBe('VC');
	});

	it('handles bold letters, small capitals, emoji and separators', () => {
		expect(plainName('𝐠𝐞𝐧𝐞𝐫𝐚𝐥', 'text')).toBe('general');
		expect(plainName('ɢᴇɴᴇʀᴀʟ ᴄʜᴀᴛ', 'text')).toBe('general-chat');
		expect(plainName('💬・general┃talk︱»', 'text')).toBe('general-talk');
		expect(plainName('👑 𝐌𝐚𝐧𝐚𝐠𝐞𝐫', 'role')).toBe('Manager');
		expect(plainName('𝐑𝐈𝐎𝐍𝐍𝐀𝐆 𝐞𝐒𝐩𝐨𝐫𝐭𝐬', 'server')).toBe('RIONNAG eSports');
	});

	it('keeps case and spaces except for text channels', () => {
		expect(plainName('Scrim  Room', 'voice')).toBe('Scrim Room');
		expect(plainName('Scrim  Room', 'text')).toBe('scrim-room');
		expect(plainName("Team_Talk's", 'text')).toBe('team-talks');
	});

	it('falls back when nothing readable is left', () => {
		expect(plainName('✧☀🕷', 'text')).toBe('channel');
		expect(plainName('✧', 'role')).toBe('role');
		expect(plainName('✧', 'category')).toBe('channel');
	});
});
