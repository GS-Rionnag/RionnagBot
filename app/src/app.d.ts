import type { Member } from '#lib/server/web/members.ts';

declare global {
	namespace App {
		interface PageState {
			profileStep?: string;
			profileFull?: boolean;
		}
		interface Locals {
			/** The signed-in Discord account. */
			user: Member | null;
		}
	}
}

export {};
