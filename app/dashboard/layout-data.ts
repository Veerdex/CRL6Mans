import { getPlayerInfo, getStaffRole, hasMfaEnabled, type StaffRole } from "@/app/lib/players";
import { getNavVisuals, type NavVisuals } from "@/app/lib/sponsors-public";
import { supabaseAdmin } from "@/app/lib/supabase";
import { getNameDecorations } from "@/app/lib/patreon-entitlements";
import { type NavTabOverrides } from "@/app/lib/nav-tabs";
import { needsPlatformAccountClaim } from "@/app/lib/platform-account-gate";
import { REGISTRATION_BONUS, WEEKLY_GRANT, creditCoins } from "@/app/lib/coins";
import { isTestTournament } from "@/app/lib/test-tournament";
import { tournamentEntrantPlayerIds } from "@/app/lib/tournament-entrants";

// ── The switch ────────────────────────────────────────────────────────────────
// How the dashboard chrome fetches its data. Change it here, in code — there is
// deliberately no admin control or env var, because the point is to A/B the two
// schedules against each other, not to let them drift apart in production.
//
//   "waterfall"  Await in stages, the way this ran before: player info, then the
//                coin grant, then settings/staff, then the nav-visibility
//                checks, then the name decorations. Each stage waits for the one
//                before it even when it does not depend on it.
//   "bulk"       Start every chain at once and await them together. A chain that
//                genuinely depends on another (the nav-visibility checks need
//                active_tournament_id; the coin grant needs the player's status)
//                still waits for just that one, not for the whole stage.
//
// Both modes issue exactly the same queries and return the same bundle — only
// the scheduling differs, which is what makes the comparison mean anything.
//
// Roughly 2x, not 10x - Node's fetch opens a fresh TCP+TLS connection per
// concurrent request, so connection setup rather than round-trip count is what
// bounds bulk mode. `npm run bench:layout-modes` measures the two schedules
// against the real database; on 2026-09-04 it read 1395ms median for waterfall
// against 654ms for bulk, 17 queries either way. Re-run it after changing what
// the chrome fetches - equal query counts are what make the comparison honest.
export type LoadMode = "waterfall" | "bulk";
export const LOAD_MODE: LoadMode = "bulk";

// Isolated from any component body so React's purity lint sees a plain function
// call rather than a side effect.
const perfNow = () => performance.now();

type Settings = {
  seasonActive: boolean;
  draftActive: boolean;
  activeTournamentId: string | null;
  activeTournamentIsTest: boolean;
  statsEnabled: boolean;
  navTabOverrides: NavTabOverrides;
};

type CoinGrants = {
  coinGrantStart: number;
  coinGrantWeekly: number;
  coinGrantRegister: number;
  teamSignupMessage: string | null;
};

export type DashboardChromeData = CoinGrants & {
  playerInfo: Awaited<ReturnType<typeof getPlayerInfo>>;
  settings: Settings;
  hasPlayers: boolean;
  navSponsors: NavVisuals;
  staffRole: StaffRole | null;
  mfaOk: boolean;
  hasTeams: boolean;
  hasLiveBracket: boolean;
  hasPodium: boolean;
  hasSponsors: boolean;
  needsPlatformClaim: boolean;
  decorations: Awaited<ReturnType<typeof getNameDecorations>>;
};

async function fetchSettings(): Promise<Settings> {
  const { data } = await supabaseAdmin
    .from("league_settings")
    .select("draft_active, season_active, active_tournament_id, stats_enabled, nav_tab_overrides")
    .single();
  const activeTournamentId = (data?.active_tournament_id as string | null) ?? null;
  return {
    seasonActive: data?.season_active ?? false,
    draftActive: data?.draft_active ?? false,
    activeTournamentId,
    activeTournamentIsTest: await isTestTournament(activeTournamentId),
    statsEnabled: data?.stats_enabled ?? true,
    navTabOverrides: (data?.nav_tab_overrides as NavTabOverrides | null) ?? {},
  };
}

async function fetchHasPlayers(): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("players")
    .select("*", { count: "exact", head: true })
    .eq("status", "approved")
    .eq("draft_entered", true);
  return (count ?? 0) > 0;
}

// ── Claim pending coin grants on visit ───────────────────────────────────────
// crl_coins/coin_grant_pending_* live on accounts (Tier 1) so unregistered and
// pending guests can wager too, not just approved players. Rejected accounts are
// excluded to match the wagering gate (accounts.status !== "rejected").
// team_signup_not_selected/too_few_players stay on players (Tier 3) — they only
// make sense for someone who was actually on a roster.
//
// This is the one part of the bundle that writes, so it must never be started
// speculatively. Banned is gated here rather than relying on the layout's
// redirect: under "bulk" this runs concurrently with everything else, so the
// redirect no longer happens first and a banned account would otherwise burn its
// pending grant on the way out.
async function claimGrants(
  userId: string,
  playerInfo: Awaited<ReturnType<typeof getPlayerInfo>>,
): Promise<CoinGrants> {
  const blank: CoinGrants = { coinGrantStart: 0, coinGrantWeekly: 0, coinGrantRegister: 0, teamSignupMessage: null };
  if (playerInfo.status === "rejected" || playerInfo.status === "banned" || playerInfo.isGuest) {
    return blank;
  }

  const grants = { ...blank };

  const { data: accountCoins } = await supabaseAdmin
    .from("accounts")
    .select("id, coin_grant_pending_start, coin_grant_pending_weekly, coin_grant_pending_register")
    .eq("discord_id", userId)
    .single();

  const pendingStart = accountCoins?.coin_grant_pending_start ?? false;
  const pendingWeekly = accountCoins?.coin_grant_pending_weekly ?? false;
  const pendingRegister = accountCoins?.coin_grant_pending_register ?? false;

  if ((pendingStart || pendingWeekly || pendingRegister) && accountCoins) {
    const { data: ls } = await supabaseAdmin
      .from("league_settings")
      .select("pending_start_coin_amount, start_grant_expires_at, weekly_grant_expires_at")
      .single();

    // An expired flag is cleared without crediting rather than left set: a stale
    // flag is indistinguishable from the next event's grant, and the whole point
    // of the window is that missing it costs you the coins.
    const now = Date.now();
    const expired = (at: unknown) => !!at && new Date(at as string).getTime() <= now;

    const startAmount = pendingStart && !expired(ls?.start_grant_expires_at)
      ? ((ls?.pending_start_coin_amount as number | null) ?? 0)
      : 0;
    const weeklyAmount = pendingWeekly && !expired(ls?.weekly_grant_expires_at) ? WEEKLY_GRANT : 0;
    const registerAmount = pendingRegister ? REGISTRATION_BONUS : 0;

    const clearFlags = {
      coin_grant_pending_start: false,
      coin_grant_pending_weekly: false,
      coin_grant_pending_register: false,
    };

    // Clearing the flags is the claim, and it is conditional on them still being
    // set: two dashboard renders in flight at once used to both read `pending`,
    // both credit, and both write back `read + total`. The balance moves only
    // through the ledger afterwards, never by writing back the value this render
    // read -- a bet settling in between would be clobbered with a stale number.
    let claim = supabaseAdmin.from("accounts").update(clearFlags).eq("id", accountCoins.id);
    if (pendingStart) claim = claim.eq("coin_grant_pending_start", true);
    if (pendingWeekly) claim = claim.eq("coin_grant_pending_weekly", true);
    if (pendingRegister) claim = claim.eq("coin_grant_pending_register", true);
    const { data: claimed, error: claimError } = await claim.select("id");

    if (claimError) console.error(`[grants] could not claim grants for ${userId}: ${claimError.message}`);

    if (claimed?.length) {
      const credits: [number, string][] = [
        [startAmount, "event start grant"],
        [weeklyAmount, "weekly grant"],
        [registerAmount, "registration bonus"],
      ];
      for (const [amount, reason] of credits) {
        if (amount <= 0) continue;
        try {
          await creditCoins(userId, amount, reason);
        } catch (e) {
          // The flag is already cleared, so this grant is gone rather than
          // double-paid. Losing coins is the safe side of that trade, but it
          // needs saying out loud.
          console.error(`[grants] ${reason} of ${amount} not credited to ${userId}: ${(e as Error).message}`);
        }
      }
      grants.coinGrantStart = startAmount;
      grants.coinGrantWeekly = weeklyAmount;
      grants.coinGrantRegister = registerAmount;
    }
  }

  if (playerInfo.status === "approved") {
    const flagCols = "id, team_signup_not_selected, team_signup_too_few_players";
    // Pre-migration, naming draft_not_selected_reason fails the whole statement,
    // which would silently take the two team-signup messages below with it.
    const withReason = await supabaseAdmin
      .from("players")
      .select(`${flagCols}, draft_not_selected_reason`)
      .eq("discord_id", userId)
      .single();
    const playerFlags: {
      id: string;
      team_signup_not_selected?: boolean | null;
      team_signup_too_few_players?: boolean | null;
      draft_not_selected_reason?: string | null;
    } | null = withReason.error
      ? ((await supabaseAdmin.from("players").select(flagCols).eq("discord_id", userId).single()).data ?? null)
      : withReason.data;

    if (playerFlags?.team_signup_not_selected) {
      grants.teamSignupMessage = "Your team didn't make the cutoff for the last tournament you signed up for.";
      await supabaseAdmin.from("players").update({ team_signup_not_selected: false }).eq("id", playerFlags.id);
    } else if (playerFlags?.team_signup_too_few_players) {
      // No roster size here: the flag is read after the tournament is over, by
      // which point league_settings has already reset to the league default.
      grants.teamSignupMessage = "Your team didn't reach the required roster size in time, so it wasn't entered in the last tournament.";
      await supabaseAdmin.from("players").update({ team_signup_too_few_players: false }).eq("id", playerFlags.id);
    } else if (playerFlags?.draft_not_selected_reason) {
      // Already a finished sentence with the numbers baked in — notifyPoolCutoff
      // wrote it while the event's settings were still live.
      grants.teamSignupMessage = `You weren't placed on a team. ${playerFlags.draft_not_selected_reason}`;
      await supabaseAdmin.from("players").update({ draft_not_selected_reason: null }).eq("id", playerFlags.id);
    }
  }

  return grants;
}

// Determine whether the Teams page would show any teams in the current context.
// Active tournament: check if any player who entered it has been placed on a team.
// Otherwise: check if any team has at least one player assigned (browsable any time).
async function fetchHasTeams(activeTournamentId: string | null): Promise<boolean> {
  if (activeTournamentId) {
    const { data: t } = await supabaseAdmin
      .from("tournaments").select("join_mode").eq("id", activeTournamentId).single();
    const entryIds = await tournamentEntrantPlayerIds(activeTournamentId, t?.join_mode);
    if (entryIds.length === 0) return false;
    const { count: teamedCount } = await supabaseAdmin
      .from("players")
      .select("*", { count: "exact", head: true })
      .in("id", entryIds)
      .not("team_id", "is", null);
    return (teamedCount ?? 0) > 0;
  }
  const { count: teamedCount } = await supabaseAdmin
    .from("players")
    .select("*", { count: "exact", head: true })
    .not("team_id", "is", null);
  return (teamedCount ?? 0) > 0;
}

// Sponsors nav only shows when the page would have something on it — same
// status filter as getPublicSponsors, so an all-inactive roster hides the tab.
async function fetchHasSponsors(): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("sponsors")
    .select("*", { count: "exact", head: true })
    .eq("status", "active");
  return (count ?? 0) > 0;
}

// Drives the red badge on the Settings tab. Only approved players can claim a
// platform account at all, so nobody else is ever nagged about one.
async function fetchNeedsPlatformClaim(
  userId: string,
  playerInfo: Awaited<ReturnType<typeof getPlayerInfo>>,
): Promise<boolean> {
  if (playerInfo.status !== "approved" || playerInfo.isGuest) return false;
  const { data: player } = await supabaseAdmin
    .from("players")
    .select("id")
    .eq("discord_id", userId)
    .single();
  if (!player) return false;
  return needsPlatformAccountClaim(player.id, new Date());
}

// Podium nav only shows when there's a non-hidden completed event with a champion.
async function fetchHasPodium(): Promise<boolean> {
  const [{ data: podSeasons }, { data: podTournaments }] = await Promise.all([
    // Same window the page itself reads, so the link can't point at a podium that
    // redirects straight back to /dashboard.
    supabaseAdmin.from("seasons").select("summary").eq("hidden_from_home", false).order("ended_at", { ascending: false }).limit(10),
    supabaseAdmin.from("tournaments").select("summary").eq("status", "completed").eq("hidden_from_home", false).order("ended_at", { ascending: false }).limit(10),
  ]);
  const anyChamp = (rows: { summary: unknown }[] | null) =>
    (rows ?? []).some((r) => !!(r.summary as { champion?: string | null } | null)?.champion);
  return anyChamp(podSeasons) || anyChamp(podTournaments);
}

// The same count the season page gates its own content on, so the nav link and
// the page can't disagree during the half-hour the bracket exists before the
// event starts — otherwise settling the seeding early is unreachable.
async function fetchHasLiveBracket(): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("matches")
    .select("*", { count: "exact", head: true })
    .not("stage", "is", null)
    .eq("status", "scheduled");
  return (count ?? 0) > 0;
}

async function loadWaterfall(userId: string): Promise<DashboardChromeData> {
  const t0 = perfNow();

  // Kicked off here but not awaited until after the coin grant, which is what
  // makes this the waterfall: the stages below wait on each other in order.
  const settingsPromise = fetchSettings();
  const hasPlayersPromise = fetchHasPlayers();
  const navSponsorsPromise = getNavVisuals();
  const staffRolePromise = getStaffRole(userId);
  const mfaOkPromise = hasMfaEnabled(userId);

  const playerInfo = await getPlayerInfo(userId);
  const tPlayerInfo = perfNow();

  const grants = await claimGrants(userId, playerInfo);

  const [settings, hasPlayers, navSponsors, staffRole, mfaOk] = await Promise.all([
    settingsPromise,
    hasPlayersPromise,
    navSponsorsPromise,
    staffRolePromise,
    mfaOkPromise,
  ]);
  const tSettings = perfNow();

  const [hasTeams, hasLiveBracket, hasPodium, hasSponsors, needsPlatformClaim] = await Promise.all([
    fetchHasTeams(settings.activeTournamentId),
    fetchHasLiveBracket(),
    fetchHasPodium(),
    fetchHasSponsors(),
    fetchNeedsPlatformClaim(userId, playerInfo),
  ]);
  const tNav = perfNow();

  const decorations = await getNameDecorations();
  const tEnd = perfNow();

  if (process.env.NODE_ENV !== "production") {
    console.log(
      `[layout timing] mode=waterfall · playerInfo ${(tPlayerInfo - t0).toFixed(0)}ms · ` +
      `+settings/staff/coin ${(tSettings - tPlayerInfo).toFixed(0)}ms · ` +
      `+nav-visibility ${(tNav - tSettings).toFixed(0)}ms · ` +
      `+decorations ${(tEnd - tNav).toFixed(0)}ms · ` +
      `total ${(tEnd - t0).toFixed(0)}ms`
    );
  }

  return { playerInfo, ...grants, settings, hasPlayers, navSponsors, staffRole, mfaOk, hasTeams, hasLiveBracket, hasPodium, hasSponsors, needsPlatformClaim, decorations };
}

async function loadBulk(userId: string): Promise<DashboardChromeData> {
  const t0 = perfNow();

  // One settings promise shared by everyone who needs it, so chaining off it
  // costs a dependency rather than a second query.
  const settingsPromise = fetchSettings();
  const playerInfoPromise = getPlayerInfo(userId);

  const [
    playerInfo,
    grants,
    settings,
    hasPlayers,
    navSponsors,
    staffRole,
    mfaOk,
    hasTeams,
    hasLiveBracket,
    hasPodium,
    hasSponsors,
    needsPlatformClaim,
    decorations,
  ] = await Promise.all([
    playerInfoPromise,
    playerInfoPromise.then((info) => claimGrants(userId, info)),
    settingsPromise,
    fetchHasPlayers(),
    getNavVisuals(),
    getStaffRole(userId),
    hasMfaEnabled(userId),
    settingsPromise.then((s) => fetchHasTeams(s.activeTournamentId)),
    fetchHasLiveBracket(),
    fetchHasPodium(),
    fetchHasSponsors(),
    playerInfoPromise.then((info) => fetchNeedsPlatformClaim(userId, info)),
    getNameDecorations(),
  ]);

  if (process.env.NODE_ENV !== "production") {
    console.log(`[layout timing] mode=bulk · total ${(perfNow() - t0).toFixed(0)}ms`);
  }

  return { playerInfo, ...grants, settings, hasPlayers, navSponsors, staffRole, mfaOk, hasTeams, hasLiveBracket, hasPodium, hasSponsors, needsPlatformClaim, decorations };
}

export function loadDashboardChrome(userId: string): Promise<DashboardChromeData> {
  return LOAD_MODE === "bulk" ? loadBulk(userId) : loadWaterfall(userId);
}
