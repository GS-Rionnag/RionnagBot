/**
 * The API's answers, taken from the backend's own code, so a change there fails this build.
 * Type-only imports: nothing from the server reaches the browser.
 */
import type { teamSky } from '../../../app/src/lib/server/features/scrims/views.ts';
import type { load as accountLoad } from '../../../app/src/lib/server/web/pages/account.ts';
import type { load as dashboardLoad } from '../../../app/src/lib/server/web/pages/dashboard.ts';
import type { load as homeLoad } from '../../../app/src/lib/server/web/pages/home.ts';
import type { load as layoutLoad } from '../../../app/src/lib/server/web/pages/layout.ts';
import type { load as ownerLoad } from '../../../app/src/lib/server/web/pages/owner.ts';
import type { load as profileLoad } from '../../../app/src/lib/server/web/pages/profile.ts';
import type { load as teamLayoutLoad } from '../../../app/src/lib/server/web/pages/team-layout.ts';
import type { load as settingsLoad } from '../../../app/src/lib/server/web/pages/team-settings.ts';
import type { readTeamBoard } from '../../../app/src/lib/server/web/team-board.ts';
import type { BoardFilters } from '../../../app/src/lib/board-filters.ts';
import type { ScrimRole } from '../../../app/src/lib/scrims.ts';

type Loaded<Load extends (...args: never[]) => unknown> = Awaited<ReturnType<Load>>;

export type Role = ScrimRole;
type SignedLayout = Exclude<Loaded<typeof layoutLoad>, { user: null }>;
/** The signed-out answer has no teams and nothing else. */
export type Layout = Pick<SignedLayout, 'teams' | 'currentTeam'> &
  Partial<Pick<SignedLayout, 'profileGame' | 'owner'>> &
  Partial<Loaded<typeof teamLayoutLoad>> & { user: SignedLayout['user'] | null };
export type Team = SignedLayout['teams'][number];

export type HomePage = Loaded<typeof homeLoad>;
export type DashboardPage = Loaded<typeof dashboardLoad>;
export type AccountPage = Loaded<typeof accountLoad>;
export type OwnerPage = Loaded<typeof ownerLoad>;
export type ProfilePage = Loaded<typeof profileLoad>;
export type SettingsPage = Loaded<typeof settingsLoad>;

export type Board = Loaded<typeof readTeamBoard>;
export type Choice = Board['times'][number];
export type Booking = Board['bookings'][number];
export type Sky = ReturnType<typeof teamSky> & { now: number; timeZone: string | null };
export type SkySlot = Sky['slots'][number];

export type { BoardFilters };

/** What a form action answers when it neither redirects nor fails outright. */
export interface ActionData {
  message?: string | null;
  errors?: Partial<Record<string, string>>;
  board?: Pick<Board, 'days' | 'selectedDay' | 'times' | 'selected' | 'details' | 'matchCount' | 'teammates' | 'showAll' | 'outsideHours' | 'invalidStart'>;
  filters?: BoardFilters;
  receipt?: string;
}
