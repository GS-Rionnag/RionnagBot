import type { Member } from '#lib/server/web/members.ts';

declare global {
	namespace App {
		interface Locals {
			/** Signed in and confirmed as a current server member. */
			user: Member | null;
			/** Has a login, but Discord could not confirm membership right now. */
			unverified: boolean;
		}
	}
}

export {};
