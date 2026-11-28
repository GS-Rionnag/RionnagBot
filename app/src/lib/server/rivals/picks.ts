/**
 * Search results are signed for the member who searched, so the sign-up form can only name
 * an account the search really returned. The key lives as long as the process.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { Account } from '../forms/signup.ts';
import { sameValue } from '../web/security.ts';

export interface PickSigner {
	sign(discordId: string, account: Account): string;
	read(discordId: string, token: string): Account | null;
}

export function createPickSigner(key: Buffer = randomBytes(32)): PickSigner {
	const signature = (discordId: string, payload: string) =>
		createHmac('sha256', key).update(`${discordId}\n${payload}`).digest('base64url');
	return {
		sign(discordId, { uid, name }) {
			const payload = Buffer.from(JSON.stringify([uid, name])).toString('base64url');
			return `${payload}.${signature(discordId, payload)}`;
		},
		read(discordId, token) {
			const [payload, mac, ...rest] = token.split('.');
			if (!payload || !mac || rest.length) return null;
			if (!sameValue(mac, signature(discordId, payload))) return null;
			const [uid, name] = JSON.parse(Buffer.from(payload, 'base64url').toString());
			return { uid, name };
		}
	};
}
