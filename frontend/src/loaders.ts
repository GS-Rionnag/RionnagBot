/** What each page reads before it is shown. */
import { redirect, redirectDocument, type LoaderFunctionArgs } from 'react-router';
import { get, localPath, ApiError } from './lib/api.ts';
import type {
  AccountPage, Board, DashboardPage, HomePage, Layout, OwnerPage, ProfilePage, SettingsPage, Sky, Team
} from './lib/types.ts';

export type Loaded<Page> = { layout: Layout; page: Page };

/** A page's data from the site API, following the redirect it may answer instead. */
async function site<Page>(path: string, request: Request): Promise<Loaded<Page>> {
  const answer = await get<Loaded<Page> | { redirect: string }>(
    `/api/v1/site${path}`, request.signal
  );
  if ('redirect' in answer) {
    const to = localPath(answer.redirect);
    if (!to) throw new ApiError(502, 'The server sent an invalid address.');
    // Sign-in belongs to the server, so the browser must leave the app for it.
    throw to.startsWith('/auth/') ? redirectDocument(to) : redirect(to);
  }
  return answer;
}

const search = (request: Request) => new URL(request.url).search;

export const home = ({ request }: LoaderFunctionArgs) => site<HomePage>(search(request), request);
export const account = ({ request }: LoaderFunctionArgs) =>
  site<AccountPage>(`/account${search(request)}`, request);
export const owner = ({ request }: LoaderFunctionArgs) => site<OwnerPage>('/owner', request);

export const settings = ({ params, request }: LoaderFunctionArgs) =>
  site<SettingsPage>(`/team/${encodeURIComponent(params.guild!)}/settings${search(request)}`, request);

const teamApi = (guild: string) => `/api/v1/teams/${encodeURIComponent(guild)}`;

export interface TeamTime {
  team: Team;
  /** Null when this team could not be read just now. */
  board: Board | null;
}

/** Home also shows each team's next scrim and best upcoming time. */
export async function dashboard({ request }: LoaderFunctionArgs) {
  const loaded = await site<DashboardPage>(`/dashboard${search(request)}`, request);
  const teams: TeamTime[] = await Promise.all(loaded.layout.teams.map(async (team) => ({
    team,
    board: await get<Board>(`${teamApi(team.guildId)}/scrims?view=all`, request.signal).catch(() => null)
  })));
  return { ...loaded, teams };
}

export interface ProfileLoad extends Loaded<ProfilePage> {
  /** Each team's sky, for the gold hours in the painter. */
  skies: { team: Team; sky: Sky }[];
}

export async function profile({ params, request }: LoaderFunctionArgs): Promise<ProfileLoad> {
  const loaded = await site<ProfilePage>(
    `/profile/${encodeURIComponent(params.game!)}${search(request)}`, request
  );
  const wanted = loaded.page.returnTeam ? [loaded.page.returnTeam] : loaded.layout.teams;
  const skies = await Promise.all(wanted.map(async (team) => {
    const sky = await get<Sky>(`${teamApi(team.guildId)}/sky`, request.signal).catch(() => null);
    return sky && { team, sky };
  }));
  return { ...loaded, skies: skies.filter((entry) => entry !== null) };
}

export async function scrims({ params, request }: LoaderFunctionArgs) {
  const guild = params.guild!;
  const query = new URLSearchParams(search(request));
  // Used only until the player saves a profile with their own zone.
  query.set('zone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [loaded, board, sky] = await Promise.all([
    site<DashboardPage>('/dashboard', request),
    get<Board>(`${teamApi(guild)}/scrims?${query}`, request.signal),
    get<Sky>(`${teamApi(guild)}/sky`, request.signal)
  ]);
  const team = loaded.layout.teams.find((entry) => entry.guildId === guild);
  if (!team) throw new ApiError(404, 'That team page isn’t available to you.');
  // The board shows Manager lists only to Managers.
  const tier = board.ready ? ('manager' as const) : ('member' as const);
  return { layout: { ...loaded.layout, currentTeam: team, tier }, team, board, sky };
}

export type ScrimsLoad = Awaited<ReturnType<typeof scrims>>;
export type DashboardLoad = Awaited<ReturnType<typeof dashboard>>;
export type SettingsLoad = Loaded<SettingsPage>;
export type AccountLoad = Loaded<AccountPage>;
export type OwnerLoad = Loaded<OwnerPage>;
export type HomeLoad = Loaded<HomePage>;
