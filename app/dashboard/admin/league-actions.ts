"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { execStartDraft, execEndDraft, execStartSeason, execAutoBalanceTeams, deleteMatchChannels, execSyncRoles, voidAllPendingWagers, setDraftChannelVisibility } from "@/app/lib/discord-bot";
import { editRole, getGuildRoles, removeRoleById, getMemberRoleIds } from "@/app/lib/discord-api";
import { pushToAllApproved, pushToAdmins, pushToEnteredDraft, pushToPlayerIds, pushToRosteredPlayers } from "@/app/lib/push";
import { isActiveTournamentTest, isTestEventActive } from "@/app/lib/test-tournament";
import { ADMIN_NOTIFICATION_CATEGORIES } from "@/app/lib/admin-notification-prefs";
import { APP_NAME } from "@/app/lib/constants";
import { computeTopStats } from "@/app/lib/game-stats";
import { rollUpCareerStats } from "@/app/lib/career-stats";
import { rollbackFantasyTestRun } from "@/app/lib/fantasy-draft-server";
import { cancelRunningFantasySeason, endFantasySeason, snapshotFantasySeason } from "@/app/lib/fantasy-season-end";
import { fetchAllRows } from "@/app/lib/paginate";
import { fetchEventWinner } from "@/app/lib/bracket-server";
import { computeFullArchive } from "./tournament-archive";
import { recordEventResults } from "@/app/lib/event-results";
import { ACCOLADE_PRIZE_COLUMNS, SEASON_ACCOLADES } from "@/app/lib/accolades";
import { normalizeTeamSize, resolveTeamSize } from "@/app/lib/team-size";
import { tournamentRoleIdsToStrip, syncSoloTeamIdentity } from "@/app/lib/solo-team";
import { clearSeasonPool, enterSeasonPool, isInSeasonPool, leaveSeasonPool, restoreSeasonPool, tournamentIsActive } from "@/app/lib/season-pool";

const TEAM_ROLE_COLOR = 0x3498db; // blue
import { supabaseAdmin } from "@/app/lib/supabase";
import { combinedPrizes } from "@/app/lib/career-points";

const NAMES_A = ["Arctic", "Blazing", "Chrome", "Dark", "Eclipse", "Frost", "Ghost", "Hyper", "Iron", "Jade", "Kinetic", "Lunar", "Mystic", "Neon", "Orbital"];
const NAMES_B = ["Ace", "Blaze", "Claw", "Dragon", "Falcon", "Gear", "Hawk", "Ion", "Jaguar", "Lance", "Mach", "Nova", "Orbit", "Pulse", "Viper"];

function rand(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// A test user is a real account in all three tiers, not just a Tier 3 row:
// admin/players/wagers surfaces are built from `accounts` now, so a players-only
// insert produces someone the app can't see. `players.id` is set to the account
// id to match the 1:1 relationship the tiered-accounts migration established.
async function createTestAccounts(
  count: number,
  opts: { draftEntered: boolean; subWilling?: boolean }
): Promise<{ ids: string[]; usernames: string[]; error?: string }> {
  const now = Date.now();
  const specs = Array.from({ length: count }, (_, i) => {
    const name = NAMES_A[rand(0, NAMES_A.length - 1)] + NAMES_B[rand(0, NAMES_B.length - 1)];
    const suffix = Math.random().toString(36).slice(2, 6);
    const peak3v3 = rand(800, 1500);
    const peak2v2 = rand(800, 1500);
    return {
      discord_id: `test_${now}_${i}_${suffix}`,
      username: `${name}_${suffix}`,
      peak_3v3: String(peak3v3),
      current_3v3: String(peak3v3 - rand(0, 150)),
      peak_2v2: String(peak2v2),
      current_2v2: String(peak2v2 - rand(0, 150)),
    };
  });
  const timestamp = new Date().toISOString();

  const { data: accounts, error: accountError } = await supabaseAdmin
    .from("accounts")
    .insert(specs.map(s => ({
      discord_id: s.discord_id,
      username: s.username,
      avatar: null,
      status: "approved",
      updated_at: timestamp,
    })))
    .select("id, discord_id");
  if (accountError || !accounts) return { ids: [], usernames: [], error: accountError?.message ?? "Failed to create accounts." };

  const accountIdByDiscordId = new Map(accounts.map((a: { id: string; discord_id: string }) => [a.discord_id, a.id]));

  const { error: pendingError } = await supabaseAdmin.from("pending_players").insert(
    specs.map(s => ({
      account_id: accountIdByDiscordId.get(s.discord_id)!,
      tracker_url: "https://rocketleague.tracker.network",
      peak_3v3: s.peak_3v3,
      current_3v3: s.current_3v3,
      peak_2v2: s.peak_2v2,
      current_2v2: s.current_2v2,
      college_image_url: "",
      sub_willing: opts.subWilling ?? false,
      updated_at: timestamp,
    }))
  );
  if (pendingError) return { ids: [], usernames: [], error: pendingError.message };

  const { data: players, error: playerError } = await supabaseAdmin
    .from("players")
    .insert(specs.map(s => {
      const accountId = accountIdByDiscordId.get(s.discord_id)!;
      return {
        id: accountId,
        account_id: accountId,
        discord_id: s.discord_id,
        username: s.username,
        avatar: null,
        status: "approved",
        sub_willing: opts.subWilling ?? false,
        tracker_url: "https://rocketleague.tracker.network",
        peak_3v3: s.peak_3v3,
        current_3v3: s.current_3v3,
        peak_2v2: s.peak_2v2,
        current_2v2: s.current_2v2,
        updated_at: timestamp,
      };
    }))
    .select("id");
  if (playerError || !players) return { ids: [], usernames: [], error: playerError?.message ?? "Failed to create players." };

  if (opts.draftEntered) {
    const entered = await enterSeasonPool(players.map((p: { id: string }) => p.id));
    if (entered.error) return { ids: [], usernames: [], error: entered.error };
  }

  return { ids: players.map((p: { id: string }) => p.id), usernames: specs.map(s => s.username) };
}

export async function addTestUser() {
  await verifyAdmin();

  const { usernames, error } = await createTestAccounts(1, { draftEntered: true, subWilling: true });
  if (error) return { error: `Failed: ${error}` };

  revalidatePath("/dashboard/players");
  return { ok: true, message: `Added test player: ${usernames[0]}` };
}

export async function addBulkTestUsers(count = 32) {
  await verifyAdmin();

  const { error } = await createTestAccounts(count, { draftEntered: true, subWilling: true });
  if (error) return { error: `Failed: ${error}` };

  revalidatePath("/dashboard/players");
  return { ok: true, message: `Added ${count} test players.` };
}

export async function generateTestTeams() {
  await verifyAdmin();

  const { data: players } = await supabaseAdmin
    .from("players")
    .select("id")
    .eq("status", "approved")
    .eq("draft_entered", true)
    .order("created_at");

  if (!players?.length) return { error: "No players in the draft pool." };

  // Fetch every team, sort by slot_number (nulls last) then id for stability,
  // and assign a canonical number — this handles teams renamed before the
  // slot_number column was backfilled.
  const { data: allTeams } = await supabaseAdmin
    .from("teams")
    .select("id, name, discord_role_id, slot_number");

  if (!allTeams?.length) return { error: "No team slots configured. Add them in the Team Slots panel first." };

  const sortedTeams = [...allTeams]
    .sort((a, b) => {
      if (a.slot_number !== null && b.slot_number !== null) return a.slot_number - b.slot_number;
      if (a.slot_number !== null) return -1;
      if (b.slot_number !== null) return 1;
      return a.id.localeCompare(b.id);
    })
    .map((t, i) => ({ ...t, num: t.slot_number ?? (i + 1) }));

  // Honor the admin's configured team count. Only fall back to the physical max
  // (slots / players) when the admin hasn't set a value yet.
  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("num_teams, team_size").single();
  const configured = (settings?.num_teams as number) ?? 0;
  const teamSize = normalizeTeamSize(settings?.team_size);
  const maxFeasible = Math.min(sortedTeams.length, Math.floor(players.length / teamSize));

  let numTeams: number;
  if (configured > 0) {
    if (configured > sortedTeams.length)
      return { error: `Configured for ${configured} teams but only ${sortedTeams.length} team slot${sortedTeams.length === 1 ? "" : "s"} exist. Add more slots or lower the team count.` };
    if (configured * teamSize > players.length)
      return { error: `${configured} teams requires ${configured * teamSize} players in the draft pool (currently ${players.length}).` };
    numTeams = configured;
  } else {
    numTeams = maxFeasible;
  }
  if (numTeams < 1) return { error: `Need at least ${teamSize} player${teamSize === 1 ? "" : "s"} in the draft pool.` };

  const teamsToUse = sortedTeams.slice(0, numTeams);

  // Wipe matches (FK references teams) and reset all player assignments
  await supabaseAdmin.from("matches").delete().gte("id", "00000000-0000-0000-0000-000000000000");
  await supabaseAdmin
    .from("players")
    .update({ team_id: null, is_captain: false })
    .gte("id", "00000000-0000-0000-0000-000000000000");

  // Reset names, logos, and win/loss for every slot being used.
  // Also writes slot_number if it was missing, so future runs don't need this fallback.
  await Promise.all(teamsToUse.map(team =>
    supabaseAdmin.from("teams").update({
      wins: 0,
      losses: 0,
      name: `Team ${team.num}`,
      logo_url: null,
      logo_offset_x: 50,
      logo_offset_y: 50,
      ...(team.slot_number === null ? { slot_number: team.num } : {}),
    }).eq("id", team.id)
  ));

  // Rename Discord roles in parallel (editRole self-throttles on rate limits).
  // 1v1 doesn't use the slot roles — everyone shares one tournament role instead.
  if (teamSize > 1) {
    await Promise.all(
      teamsToUse
        .filter(t => t.discord_role_id)
        .map(t => editRole(t.discord_role_id!, { name: `Team ${t.num}` }))
    );
  }

  // Strip all team / Drafted / Captain roles from every real (non-test) approved player
  // so no one ends up with roles from a previous draft after reassignment.
  const { data: allApprovedPlayers } = await supabaseAdmin
    .from("players")
    .select("discord_id")
    .eq("status", "approved")
    .not("discord_id", "is", null);

  // Test users have fake IDs like "test_..." — skip them to avoid wasted Discord API calls
  const realDiscordIds = (allApprovedPlayers ?? [])
    .map(p => p.discord_id as string)
    .filter(id => id && !id.startsWith("test_"));

  if (realDiscordIds.length > 0) {
    const guildRoles = await getGuildRoles();
    const roleIdsToStrip = [...new Set([
      ...guildRoles
        .filter(r => r.name === "Drafted" || r.name === "Captain")
        .map(r => r.id),
      ...(await tournamentRoleIdsToStrip(guildRoles)),
      ...(allTeams ?? [])
        .map(t => t.discord_role_id)
        .filter((id): id is string => !!id),
    ])];
    if (roleIdsToStrip.length > 0) {
      // Process 5 users at a time; all roles for each user are parallel within the batch
      const BATCH = 5;
      for (let i = 0; i < realDiscordIds.length; i += BATCH) {
        await Promise.all(
          realDiscordIds.slice(i, i + BATCH).flatMap(uid =>
            roleIdsToStrip.map(rid => removeRoleById(uid, rid))
          )
        );
      }
    }
  }

  // Assign exactly numTeams * teamSize players round-robin so every team fills up
  const toAssign = players.slice(0, numTeams * teamSize);
  const byTeam = teamsToUse.map((team, i) => ({
    teamId: team.id,
    ids: toAssign.filter((_, j) => j % numTeams === i).map(p => p.id),
  }));

  await Promise.all(byTeam.map(({ teamId, ids }) =>
    supabaseAdmin.from("players").update({ team_id: teamId }).in("id", ids)
  ));
  await Promise.all(
    byTeam.filter(({ ids }) => ids.length > 0).map(({ ids }) =>
      supabaseAdmin.from("players").update({ is_captain: true }).eq("id", ids[0])
    )
  );

  await supabaseAdmin.from("league_settings").update({
    // Preserve the admin's configured count; only write when we auto-computed it.
    ...(configured > 0 ? {} : { num_teams: numTeams }),
    draft_active: false,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  await Promise.all(teamsToUse.map(t => syncSoloTeamIdentity(t.id, teamSize)));

  revalidatePath("/dashboard/teams");
  revalidatePath("/dashboard/players");

  // Assign Discord roles using stored role IDs
  await execSyncRoles();

  const assigned = numTeams * teamSize;
  const skipped = players.length - assigned;
  const missingRoleIds = teamSize === 1 ? 0 : teamsToUse.filter(t => !t.discord_role_id).length;
  const roleWarning = missingRoleIds > 0 ? ` ⚠ ${missingRoleIds} team${missingRoleIds > 1 ? "s" : ""} missing role ID — Discord roles not assigned for those.` : "";
  return { ok: true, message: `Generated ${numTeams} teams (${assigned} players assigned${skipped > 0 ? `, ${skipped} unassigned` : ""}).${roleWarning}` };
}

export async function removePlayerFromDraft(playerId: string): Promise<{ ok?: boolean; error?: string }> {
  await verifyAdmin();

  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("draft_active, season_active, active_tournament_id").single();
  if (!settings?.active_tournament_id && (settings?.draft_active || settings?.season_active)) {
    return { error: "Cannot remove players from the pool once the draft or season has started." };
  }

  if (!(await isInSeasonPool(playerId))) return { error: "Player is not in the draft pool." };
  await leaveSeasonPool([playerId]);

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function addBulkTournamentTestUsers(tournamentId: string, count = 32) {
  await verifyAdmin();

  const { data: t } = await supabaseAdmin
    .from("tournaments")
    .select("join_mode")
    .eq("id", tournamentId)
    .single();
  if (!t) return { error: "Tournament not found." };
  if (t.join_mode !== "players") return { error: "Only player-signup tournaments support test users." };

  const { ids, error } = await createTestAccounts(count, { draftEntered: false });
  if (error) return { error };

  const entries = ids.map((id: string) => ({
    tournament_id: tournamentId,
    player_id: id,
  }));
  const { error: entryError } = await supabaseAdmin.from("tournament_entries").insert(entries);
  if (entryError) return { error: entryError.message };

  revalidatePath("/dashboard/admin");
  return { ok: true, message: `Added ${count} test players to this tournament.` };
}

export async function removeTestUsers() {
  await verifyAdmin();

  // Tier 3 first: players.account_id references accounts(id) with no cascade,
  // so the accounts delete would be rejected while a players row still points
  // at it. Deleting the account then cascades pending_players. The two deletes
  // are matched on discord_id independently so accounts orphaned by the old
  // players-only cleanup get swept up too.
  const { error: playerError } = await supabaseAdmin
    .from("players")
    .delete()
    .like("discord_id", "test_%");
  if (playerError) return { error: "Failed to remove test users." };

  const { data, error } = await supabaseAdmin
    .from("accounts")
    .delete()
    .like("discord_id", "test_%")
    .select("id");

  if (error) return { error: "Failed to remove test users." };
  revalidatePath("/dashboard/players");
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/wagers");
  return { ok: true, message: `Removed ${data?.length ?? 0} test user(s).` };
}

async function verifyAdmin() {
  const cookieStore = await cookies();
  const session = await decrypt(cookieStore.get("session")?.value);
  if (!session?.userId || !(await isDirectorVerified(session.userId))) redirect("/dashboard");
  return session;
}

// Blank → "max" (build as many teams as the pool/slots allow). A positive integer
// caps the team count. Anything else is rejected.
function parseMaxTeams(raw?: string): number | "max" | "invalid" {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return "max";
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1) return "invalid";
  return n;
}

export async function adminStartDraft(code: string, maxTeamsRaw?: string) {
  await verifyAdmin();
  if (code !== "CONFIRM DRAFT") return { error: 'Type exactly: CONFIRM DRAFT' };
  const maxTeams = parseMaxTeams(maxTeamsRaw);
  if (maxTeams === "invalid")
    return { error: "Enter a whole number ≥ 1 for max teams, or leave it blank for the maximum." };
  const result = await execStartDraft(maxTeams);
  if (result.ok) {
    revalidatePath("/dashboard/teams");
    revalidatePath("/dashboard/draft");
    const notified = await pushToEnteredDraft({
      title: "Draft Starting!",
      body: `The ${APP_NAME} draft is now live. Head to the draft page to watch your team get picked.`,
      url: "/dashboard/draft",
      tag: "draft-start",
      category: "draft",
    }).catch((): string[] => []);
    pushToAdmins({
      title: "Draft Starting!",
      body: "The draft is now live.",
      url: "/dashboard/draft",
      tag: "draft-start-admin",
      testTournament: await isActiveTournamentTest(),
    }, undefined, { skipDiscordIds: notified }).catch(() => {});
  }
  return result;
}

export async function adminAutoBalance(code: string, maxTeamsRaw?: string) {
  await verifyAdmin();
  if (code !== "AUTO DRAFT") return { error: "Type exactly: AUTO DRAFT" };
  const maxTeams = parseMaxTeams(maxTeamsRaw);
  if (maxTeams === "invalid")
    return { error: "Enter a whole number ≥ 1 for max teams, or leave it blank for the maximum." };
  const result = await execAutoBalanceTeams(maxTeams);
  if (result.ok) {
    revalidatePath("/dashboard/teams");
    revalidatePath("/dashboard/players");
    revalidatePath("/dashboard/draft");
    // Same message the cron sends when it auto-balances, so a hand-run formation
    // isn't the one path that notifies nobody.
    const notified = await pushToRosteredPlayers({
      title: "Teams Generated!",
      body: "Teams are set. Head to the My Team tab to see who you're teamed up with.",
      url: "/dashboard/my-team",
      tag: "teams-generated",
      category: "draft",
    }).catch((): string[] => []);
    pushToAdmins({
      title: "Teams Generated!",
      body: "Teams have been auto-balanced.",
      url: "/dashboard/teams",
      tag: "teams-generated-admin",
      testTournament: await isActiveTournamentTest(),
    }, undefined, { skipDiscordIds: notified }).catch(() => {});
  }
  return result;
}

export async function adminEndDraft(code: string) {
  await verifyAdmin();
  if (code !== "END DRAFT") return { error: 'Type exactly: END DRAFT' };
  const result = await execEndDraft();
  if (result.ok) {
    revalidatePath("/dashboard/teams");
    const notified = await pushToEnteredDraft({
      title: "Draft Complete",
      body: "Teams have been finalized. Check your team on the My Team page.",
      url: "/dashboard/my-team",
      tag: "draft-end",
      category: "draft",
    }).catch((): string[] => []);
    pushToAdmins({
      title: "Draft Complete",
      body: "Teams have been finalized.",
      url: "/dashboard/teams",
      tag: "draft-end-admin",
      testTournament: await isActiveTournamentTest(),
    }, undefined, { skipDiscordIds: notified }).catch(() => {});
  }
  return result;
}

export async function adminStartSeason(code: string) {
  await verifyAdmin();
  if (code !== "START SEASON") return { error: 'Type exactly: START SEASON' };
  // The season-start push fires inside execStartSeason, so every start path sends it.
  return execStartSeason();
}

export async function openDraftSignups() {
  await verifyAdmin();

  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("draft_active, season_active, active_tournament_id")
    .single();

  // A tournament's draft or season doesn't block the season's sign-ups, which
  // keep their own list in season_entries.
  const seasonHoldsRuntime = !settings?.active_tournament_id;
  if (seasonHoldsRuntime && settings?.draft_active) {
    return { error: "Signups cannot be reopened while the draft is in progress." };
  }
  if (seasonHoldsRuntime && settings?.season_active) {
    return { error: "Signups cannot be reopened while a season is active." };
  }

  await supabaseAdmin.from("league_settings").update({
    draft_open: true,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  pushToAllApproved({
    title: "Season Signups Open",
    body: `${APP_NAME} season signups are now open. Head to the dashboard to enter the pool.`,
    url: "/dashboard",
    tag: "signups-open",
    category: "tournament",
  }).catch(() => {});

  return { ok: true, message: "Draft signups are now open. Players can enter the draft pool." };
}

export async function closeDraftSignups() {
  await verifyAdmin();
  await supabaseAdmin.from("league_settings").update({
    draft_open: false,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  // The season's own entrants: while a tournament holds the live pool,
  // draft_entered is the tournament's.
  const { data: seasonEntrants } = await supabaseAdmin.from("season_entries").select("player_id");
  const notified = await pushToPlayerIds((seasonEntrants ?? []).map((e) => e.player_id as string), {
    title: "Season Signups Closed",
    body: "Season signups have closed. The draft will begin soon.",
    url: "/dashboard",
    tag: "signups-closed",
    category: "tournament",
  }).catch((): string[] => []);
  pushToAdmins({
    title: "Season Signups Closed",
    body: "Season signups have closed.",
    url: "/dashboard/admin",
    tag: "signups-closed-admin",
  }, undefined, { skipDiscordIds: notified }).catch(() => {});

  return { ok: true, message: "Draft signups closed." };
}

/**
 * Force every player who joined the active event (rostered players, the draft
 * pool, and any requested subs) to re-verify their tracker before their next
 * replay submission. The flag is cleared when a player re-confirms/updates their
 * tracker, or automatically when the event ends (resetSeason).
 */
export async function forceTrackerUpdate(): Promise<{ ok?: boolean; error?: string; message?: string }> {
  await verifyAdmin();

  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("season_active, active_tournament_id").single();
  const eventActive = (settings?.season_active ?? false) || !!settings?.active_tournament_id;
  if (!eventActive) return { error: "No active tournament or season — nothing to do." };

  const [{ data: rostered }, { data: subReqs }] = await Promise.all([
    supabaseAdmin.from("players").select("id").eq("status", "approved").or("team_id.not.is.null,draft_entered.eq.true"),
    supabaseAdmin.from("sub_requests").select("sub_player_id, sub_player_ids").neq("status", "rejected"),
  ]);

  const ids = new Set<string>();
  for (const p of rostered ?? []) ids.add(p.id);
  for (const r of subReqs ?? []) {
    if (r.sub_player_id) ids.add(r.sub_player_id as string);
    for (const sid of ((r.sub_player_ids as string[] | null) ?? [])) ids.add(sid);
  }

  if (ids.size === 0) return { error: "No active players found to flag." };

  const { error } = await supabaseAdmin
    .from("players")
    .update({ must_update_tracker: true, updated_at: new Date().toISOString() })
    .in("id", [...ids]);
  if (error) return { error: error.message };

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/my-team");
  return { ok: true, message: `Flagged ${ids.size} player${ids.size === 1 ? "" : "s"} to re-verify their tracker.` };
}

export async function resetSeason() {
  await verifyAdmin();

  // Delete Discord match channels before wiping the DB
  await deleteMatchChannels();

  // Refund any bets still pending — the matches they reference are about
  // to be deleted, so nothing will ever settle them otherwise.
  await voidAllPendingWagers();

  // Clear all bet history (pending/won/lost/push/void alike) — matches are about
  // to be deleted so every wager/parlay would be left referencing a dead match_id,
  // and "My Bets" has no season boundary of its own to hide stale entries behind.
  await supabaseAdmin.from("parlay_legs").delete().not("id", "is", null);
  await supabaseAdmin.from("parlays").delete().not("id", "is", null);
  await supabaseAdmin.from("wagers").delete().not("id", "is", null);

  // Delete matches and reset team stats — team slots (name, discord_role_id) are preserved.
  // season_rating/initial_rating are cleared too: rosters are about to be fully
  // unassigned and redrafted, so a rating (and its form-retention anchor) carried
  // over from the old roster would be meaningless for the new one — the next
  // match lazy-inits both fresh from initialTeamRating() (see rating.ts).
  // Fold this event's per-game stats into the all-time table, immediately before
  // the delete that would destroy them (player_game_stats.match_id cascades).
  // rollUpCareerStats consumes the rows it folds in, so the window where a game
  // is counted in both the career table and the still-live rows is this narrow.
  //
  // A test event skips the fold, and that same cascade is what discards it:
  // player_career_stats is permanent and has no event column, so once a test's
  // games are summed in and the source rows deleted there is nothing left to
  // subtract. The check lives here rather than in completeTournament because
  // every way an event ends comes through this function — Complete Tournament,
  // Cancel Tournament, completeSeason's is_test_season branch, and the manual
  // Reset Season button — and each of the others would otherwise make a test's
  // stats permanent while reporting "No records saved."
  if (!(await isTestEventActive())) await rollUpCareerStats();
  // Keyed on the fantasy season's own test_run flag rather than the event, so
  // a test run is undone even if the event's test flag is already gone.
  await rollbackFantasyTestRun();
  // A completion has already moved its fantasy season to `ended`, so whatever
  // is still running here belongs to an event ending with no archive.
  if (!(await isTestEventActive())) await cancelRunningFantasySeason();

  await supabaseAdmin.from("sub_requests").delete().not("id", "is", null);
  await supabaseAdmin.from("matches").delete().not("id", "is", null);
  await supabaseAdmin.from("teams")
    .update({ wins: 0, losses: 0, is_locked: false, season_rating: null, initial_rating: null })
    .not("id", "is", null);

  // Reset all player assignments and draft entries. A tournament ending hands the
  // live pool back to the season's sign-ups, which outlive it; a season ending
  // takes its sign-up list with it.
  await supabaseAdmin
    .from("players")
    .update({ team_id: null, is_captain: false, draft_entered: false, draft_entered_at: null, in_active_draft: false, must_update_tracker: false })
    .not("id", "is", null);
  const tournamentEnding = await tournamentIsActive();
  if (tournamentEnding) await restoreSeasonPool();
  else await clearSeasonPool();

  // Pending coin grants live on accounts (Tier 1) — clear for everyone, not just
  // roster players, since unregistered/pending guests can accrue them too.
  await supabaseAdmin
    .from("accounts")
    .update({ coin_grant_pending_start: false, coin_grant_pending_weekly: false })
    .not("id", "is", null);

  // Strip all team-related Discord roles from every real player so nobody keeps
  // a team role after the reset. (Only removes roles each member actually has.)
  await stripTeamRolesFromPlayers();

  // Reset ALL draft/season state so nothing looks active or in-progress
  await supabaseAdmin.from("league_settings").update({
    ...(tournamentEnding ? {} : { draft_open: false, draft_signups_closed: false }),
    draft_active: false,
    season_active: false,
    is_test_season: false,
    num_teams: 0,
    current_pick: 0,
    draft_phase: null,
    nominated_player_id: null,
    current_bid: null,
    current_bid_team_id: null,
    current_bid_time: null,
    pick_deadline: null,
    pending_start_coin_amount: 0,
    start_grant_expires_at: null,
    weekly_grant_expires_at: null,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  // The channel overwrite outlives the roles stripped above — leaving it open
  // would show the draft channel to whoever holds the event role next.
  await setDraftChannelVisibility(false);

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/teams");
  revalidatePath("/dashboard/players");
  return { ok: true, message: "Season reset. Players unassigned, draft cleared." };
}

/**
 * End a manual season: snapshot final standings into the `seasons` archive
 * (mirrors completeTournament's summary), then reset the league. The archive
 * row is the permanent record once the live data is wiped. The report and the
 * JSON are downloaded afterwards, from the archived season's Export button.
 */
export async function completeSeason(): Promise<{ ok?: boolean; error?: string; message?: string }> {
  await verifyAdmin();

  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("season_active, season_format, is_test_season, season_prize_1st, season_prize_2nd, season_prize_3rd4th, season_sponsor_prize_1st, season_sponsor_prize_2nd, season_sponsor_prize_3rd4th, accolade_prize_mvp, accolade_prize_offensive, accolade_prize_defensive, accolade_prize_rookie")
    .single();
  if (!settings?.season_active) return { error: "No active season to complete." };

  // Snapshot standings, logos, rosters, and stat leaders BEFORE resetSeason wipes matches/teams.
  const [allTeams, completedMatches, topStats, decided] = await Promise.all([
    fetchAllRows((from, to) =>
      supabaseAdmin.from("teams").select("id, name, logo_url").order("id").range(from, to)
    ),
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from("matches")
        .select("home_team_id, away_team_id, home_score, away_score")
        .eq("status", "completed")
        .not("home_score", "is", null)
        .not("away_score", "is", null)
        .not("home_team_id", "is", null)
        .not("away_team_id", "is", null)
        .order("id")
        .range(from, to)
    ),
    computeTopStats(),
    fetchEventWinner(),
  ]);

  const records: Record<string, { wins: number; losses: number }> = {};
  for (const m of completedMatches) {
    if (!m.home_team_id || !m.away_team_id) continue;
    records[m.home_team_id] ??= { wins: 0, losses: 0 };
    records[m.away_team_id] ??= { wins: 0, losses: 0 };
    if ((m.home_score ?? 0) > (m.away_score ?? 0)) {
      records[m.home_team_id].wins++;
      records[m.away_team_id].losses++;
    } else {
      records[m.away_team_id].wins++;
      records[m.home_team_id].losses++;
    }
  }

  const finalStandings = (allTeams ?? [])
    .map((t) => ({ name: t.name, wins: records[t.id]?.wins ?? 0, losses: records[t.id]?.losses ?? 0 }))
    .filter((t) => t.wins + t.losses > 0)
    .sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));

  // The deciding match outranks the standings — see computeSummary in
  // tournament-actions.ts for why a record can't name the champion.
  const byId = (id: string | null | undefined) => (allTeams ?? []).find((t) => t.id === id) ?? null;
  const championTeam = decided ? byId(decided.championId) : byId((allTeams ?? []).find((t) => t.name === finalStandings[0]?.name)?.id);
  const runnerUpTeam = decided ? byId(decided.runnerUpId) : byId((allTeams ?? []).find((t) => t.name === finalStandings[1]?.name)?.id);
  const topIds = [championTeam?.id, runnerUpTeam?.id].filter((id): id is string => !!id);
  // Carries the id for the same reason computeSummary does — a username is a
  // handle the player can change out from under the snapshot.
  const { data: rosterPlayers } = topIds.length
    ? await supabaseAdmin.from("players").select("id, username, display_name, team_id").in("team_id", topIds)
    : { data: [] as { id: string; username: string; display_name: string | null; team_id: string }[] };

  const byTeam = (id: string | undefined) =>
    (rosterPlayers ?? [])
      .filter((p) => p.team_id === id)
      .map((p) => ({ id: p.id, username: p.username, displayName: p.display_name ?? null }));

  const year = new Date().getFullYear();
  const name = `${APP_NAME} Season ${year}`;

  if (settings.is_test_season) {
    // Test season: skip archive, just wipe.
    await resetSeason();
    return { ok: true, message: "Test season discarded. No records saved." };
  }

  const endedAt = new Date().toISOString();
  const fantasy = await snapshotFantasySeason();
  const eventArchive = await computeFullArchive({
    kind: "season",
    name,
    formatPreset: null,
    seasonFormat: settings.season_format ?? null,
    joinMode: null,
    teamAssignment: null,
    // The combined pool is what's archived, so sponsor money counts toward career points.
    ...(() => {
      const c = combinedPrizes({
        prize_1st: settings.season_prize_1st, prize_2nd: settings.season_prize_2nd, prize_3rd4th: settings.season_prize_3rd4th,
        sponsor_prize_1st: settings.season_sponsor_prize_1st, sponsor_prize_2nd: settings.season_sponsor_prize_2nd, sponsor_prize_3rd4th: settings.season_sponsor_prize_3rd4th,
      });
      return { prize1st: c.prize_1st, prize2nd: c.prize_2nd, prize3rd4th: c.prize_3rd4th };
    })(),
    startedAt: null,
    endedAt,
  });
  const fullArchive = fantasy ? { ...eventArchive, fantasy: fantasy.archive } : eventArchive;

  const { data: archivedSeason, error: archiveError } = await supabaseAdmin.from("seasons").insert({
    name,
    year,
    season_format: settings.season_format ?? null,
    team_count: finalStandings.length,
    summary: {
      champion: championTeam?.name ?? finalStandings[0]?.name ?? null,
      runnerUp: runnerUpTeam?.name ?? finalStandings[1]?.name ?? null,
      finalStandings,
      championLogoUrl: (championTeam?.logo_url as string | null) ?? null,
      runnerUpLogoUrl: (runnerUpTeam?.logo_url as string | null) ?? null,
      championPlayers: byTeam(championTeam?.id),
      runnerUpPlayers: byTeam(runnerUpTeam?.id),
      topStats,
    },
    full_archive: fullArchive,
    ended_at: endedAt,
  }).select("id").single();
  if (archiveError) return { error: `Failed to archive season: ${archiveError.message}` };

  // Index the archive into per-player rows for profiles. Derived data, so a
  // failure here must not take the completion with it — the archive is already
  // written and rebuildEventResults() can regenerate this later.
  if (archivedSeason?.id) {
    try {
      await recordEventResults(archivedSeason.id as string, fullArchive);
    } catch (e) {
      console.error("[completeSeason] failed to record player event results", e);
    }

    // The prize columns are named the same on league_settings and
    // event_accolade_prizes, so the live season's accolade values carry onto the
    // archive with a plain copy. They stay editable afterwards — see
    // app/dashboard/accolade-actions.ts. Keyed on the archived season's id
    // because that is the event_id every accolade row and profile lookup uses.
    const accoladePrizeColumns = Object.fromEntries(
      ACCOLADE_PRIZE_COLUMNS.map((col) => [col, (settings as unknown as Record<string, unknown>)[col] ?? null]),
    );
    const { error: prizeError } = await supabaseAdmin
      .from("event_accolade_prizes")
      .upsert({ event_id: archivedSeason.id as string, ...accoladePrizeColumns }, { onConflict: "event_id" });
    if (prizeError) console.error("[completeSeason] failed to record accolade prizes", prizeError);
  }

  // Before the reset, which would otherwise cancel it as an event ended unarchived.
  if (fantasy && archivedSeason?.id) await endFantasySeason(fantasy, "season", archivedSeason.id as string);

  // Only wipe once the archive is safely written.
  await resetSeason();

  return { ok: true, message: `Season archived as "${name}".` };
}

export async function addTeamSlot(discordRoleId: string) {
  await verifyAdmin();
  const trimmedRoleId = discordRoleId.trim();
  if (!trimmedRoleId) return { error: "A Discord role ID is required." };
  const { data: duplicate } = await supabaseAdmin.from("teams").select("name").eq("discord_role_id", trimmedRoleId).maybeSingle();
  if (duplicate) return { error: `That role ID is already assigned to ${duplicate.name}.` };
  const { data: existing } = await supabaseAdmin.from("teams").select("slot_number").not("slot_number", "is", null);
  const nums = (existing ?? []).map(t => t.slot_number as number);
  const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
  const { data: newTeam, error } = await supabaseAdmin
    .from("teams")
    .insert({ name: `Team ${next}`, discord_role_id: trimmedRoleId, is_locked: false, slot_number: next })
    .select("id, name, discord_role_id, slot_number")
    .single();
  if (error || !newTeam) return { error: error?.message ?? "Failed to create team." };
  const canonicalName = `Team ${next}`;
  try {
    const guildRoles = await getGuildRoles();
    const currentName = guildRoles.find(r => r.id === trimmedRoleId)?.name;
    const updates: { name?: string; color: number } = { color: TEAM_ROLE_COLOR };
    if (currentName !== canonicalName) updates.name = canonicalName;
    await editRole(trimmedRoleId, updates);
  } catch {
    // Discord role update failed — team is saved; admin should rename the role manually
  }
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/teams");
  return { ok: true, team: newTeam as { id: string; name: string; discord_role_id: string | null; slot_number: number | null } };
}

export async function updateTeamRoleId(teamId: string, discordRoleId: string) {
  await verifyAdmin();
  const trimmedRoleId = discordRoleId.trim();
  if (trimmedRoleId) {
    const { data: duplicate } = await supabaseAdmin
      .from("teams")
      .select("name")
      .eq("discord_role_id", trimmedRoleId)
      .neq("id", teamId)
      .maybeSingle();
    if (duplicate) return { error: `That role ID is already assigned to ${duplicate.name}.` };
  }
  const { data: team } = await supabaseAdmin.from("teams").select("name").eq("id", teamId).single();
  const { error } = await supabaseAdmin
    .from("teams")
    .update({ discord_role_id: trimmedRoleId || null })
    .eq("id", teamId);
  if (error) return { error: error.message };
  if (trimmedRoleId && team) {
    try {
      const guildRoles = await getGuildRoles();
      const currentName = guildRoles.find(r => r.id === trimmedRoleId)?.name;
      const updates: { name?: string; color: number } = { color: TEAM_ROLE_COLOR };
      if (currentName !== team.name) updates.name = team.name;
      await editRole(trimmedRoleId, updates);
    } catch {
      // Discord role update failed — DB is saved; role name/color may be out of sync
    }
  }
  revalidatePath("/dashboard/admin");
  return { ok: true };
}

export async function deleteAllTeamSlots() {
  await verifyAdmin();
  await supabaseAdmin.from("players").update({ team_id: null, is_captain: false }).gte("id", "00000000-0000-0000-0000-000000000000");
  await supabaseAdmin.from("matches").delete().gte("id", "00000000-0000-0000-0000-000000000000");
  const { error } = await supabaseAdmin.from("teams").delete().gte("id", "00000000-0000-0000-0000-000000000000");
  if (error) return { error: error.message };
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/teams");
  return { ok: true, message: "All team slots deleted." };
}

export async function deleteLastTeamSlot() {
  await verifyAdmin();
  const { data: teams } = await supabaseAdmin
    .from("teams").select("id, name, slot_number").not("slot_number", "is", null);
  const numbered = (teams ?? [])
    .filter((t): t is typeof t & { slot_number: number } => typeof t.slot_number === "number")
    .map(t => ({ id: t.id, name: t.name, num: t.slot_number }))
    .sort((a, b) => b.num - a.num);
  if (!numbered.length) return { error: "No numbered teams to delete." };
  const last = numbered[0];
  const { count } = await supabaseAdmin
    .from("players").select("*", { count: "exact", head: true }).eq("team_id", last.id);
  if ((count ?? 0) > 0) return { error: `Team ${last.num} still has players assigned. Remove them first.` };
  const { error } = await supabaseAdmin.from("teams").delete().eq("id", last.id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/teams");
  return { ok: true, message: `Team ${last.num} deleted.` };
}

export async function initLeagueSettings(): Promise<{ ok?: boolean; error?: string }> {
  await verifyAdmin();
  const { data: existing } = await supabaseAdmin
    .from("league_settings").select("id").maybeSingle();
  if (existing) return { ok: true };
  const { error } = await supabaseAdmin.from("league_settings").insert({
    draft_open: false,
    draft_active: false,
    season_active: false,
    num_teams: 0,
    current_pick: 0,
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: error.message };
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function forceResetDraftState(): Promise<{ ok?: boolean; error?: string }> {
  await verifyAdmin();
  const [{ error: settingsErr }, { error: playersErr }] = await Promise.all([
    supabaseAdmin.from("league_settings").update({
      draft_active: false,
      draft_phase: null,
      pick_deadline: null,
      current_pick: 0,
      updated_at: new Date().toISOString(),
    }).not("id", "is", null),
    supabaseAdmin.from("players")
      .update({ in_active_draft: false })
      .eq("status", "approved"),
  ]);
  if (settingsErr) return { error: settingsErr.message };
  if (playersErr) return { error: playersErr.message };
  await setDraftChannelVisibility(false);
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/draft");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function saveMatchSettings(deadlineDay: number, playDay: number, playHour: number) {
  await verifyAdmin();
  if (!Number.isInteger(deadlineDay) || deadlineDay < 0 || deadlineDay > 6)
    return { ok: false, message: "Invalid deadline day — must be 0–6." };
  if (!Number.isInteger(playDay) || playDay < 0 || playDay > 6)
    return { ok: false, message: "Invalid play day — must be 0–6." };
  if (!Number.isInteger(playHour) || playHour < 0 || playHour > 23)
    return { ok: false, message: "Invalid play hour — must be 0–23." };
  await supabaseAdmin.from("league_settings").update({
    match_deadline_day: deadlineDay,
    match_play_day: playDay,
    match_play_hour: playHour,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);
  revalidatePath("/dashboard/admin");
  return { ok: true, message: "Match schedule settings saved." };
}

export async function setAdminNotificationPref(category: string, enabled: boolean) {
  await verifyAdmin();
  if (!(ADMIN_NOTIFICATION_CATEGORIES as readonly string[]).includes(category))
    return { ok: false, message: "Invalid category." };

  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("admin_notification_prefs").maybeSingle();
  const prefs = (settings?.admin_notification_prefs as Record<string, boolean> | null) ?? {};
  prefs[category] = enabled;

  await supabaseAdmin
    .from("league_settings")
    .update({ admin_notification_prefs: prefs, updated_at: new Date().toISOString() })
    .not("id", "is", null);

  revalidatePath("/dashboard/admin");
  return { ok: true };
}

// Sends a real push down the real pushToAdmins path. It exists as a button rather
// than a script because a push sent from a developer machine is signed with that
// machine's VAPID keypair, and every production subscription was created against
// the deployed site's — so those sends fail for a reason that says nothing about
// whether production works. Sent from here, the signature is production's own.
//
// Reports counts rather than "sent": the failure this is meant to catch is silent
// by nature, and five subscriptions failing identically looks exactly like success
// from the caller's side.
export async function sendTestAdminNotification() {
  const session = await verifyAdmin();

  const { data: staff } = await supabaseAdmin.from("staff_roles").select("discord_id");
  const staffIds = [...new Set((staff ?? []).map((s) => s.discord_id as string).filter(Boolean))];

  // A staff member with no subscription row is the quiet half of the problem:
  // nothing fails, they simply never hear anything, so it never gets reported.
  const { data: subs } = staffIds.length
    ? await supabaseAdmin.from("push_subscriptions").select("discord_id").in("discord_id", staffIds)
    : { data: [] };
  const subscribed = new Set((subs ?? []).map((s) => s.discord_id as string));

  const result = await pushToAdmins({
    title: "Test notification",
    body: `Sent by ${session.username} from the admin panel. If this reached you, push notifications are working on this device.`,
    url: "/dashboard/admin",
    category: "announcement",
  });

  return {
    ok: true,
    staffCount: staffIds.length,
    staffWithoutSubscription: staffIds.filter((id) => !subscribed.has(id)).length,
    ...result,
  };
}

// Removes all team-related Discord roles from every real player. Fetches each
// member's current roles first so it only deletes roles they actually have
// (avoids hundreds of no-op calls that trip Discord's rate limiter). Sequential
// + removeRoleById's 429 backoff keeps it under the limit.
async function stripTeamRolesFromPlayers(): Promise<{
  ok: number;
  removed: number;
  byStatus: Map<number, { count: number; message?: string }>;
  players: number;
}> {
  const byStatus = new Map<number, { count: number; message?: string }>();

  const { data: allDbPlayers } = await supabaseAdmin
    .from("players").select("discord_id").not("discord_id", "is", null);
  const realDiscordIds = (allDbPlayers ?? [])
    .map(p => p.discord_id as string)
    .filter(id => id && !id.startsWith("test_"));
  if (realDiscordIds.length === 0) return { ok: 0, removed: 0, byStatus, players: 0 };

  const { data: allTeams } = await supabaseAdmin.from("teams").select("name, discord_role_id");
  const guildRoles = await getGuildRoles();

  // Matching a guild role by team name is the fallback for a team whose role was
  // made by hand and never recorded on the row — not a second way of finding a
  // role we already hold the ID for. This guild carries two different roles both
  // named "Prism": one a team's, one another program's, handed out by that
  // program's own bot. Stripping every role that shared a team's name took the
  // second one off three people who have nothing to do with the league.
  //
  // So a team with a stored ID is resolved by that ID alone, and an unrecorded
  // name matching more than one role is left alone rather than guessed at. The
  // cost is a team role nobody strips, which an admin can see and fix, against
  // silently reaching into a role that was never ours.
  //
  // At 1v1 the fallback is off entirely: a team's name is its player's name,
  // which collides with far more than a team role.
  const soloEvent = (await resolveTeamSize()) === 1;
  const unrecordedNames = new Set(
    soloEvent ? [] : (allTeams ?? [])
      .filter(t => !t.discord_role_id)
      .map(t => (t.name as string | null) ?? "")
      .filter(Boolean)
  );
  const byUnrecordedName: string[] = [];
  for (const name of unrecordedNames) {
    const matches = guildRoles.filter(r => r.name === name);
    if (matches.length === 1) byUnrecordedName.push(matches[0].id);
    else if (matches.length > 1) {
      console.error(`[stripTeamRolesFromPlayers] team "${name}" records no role ID and ${matches.length} guild roles share that name — left alone`);
    }
  }

  const roleIds = new Set<string>([
    ...guildRoles.filter(r =>
      r.name === "Drafted" || r.name === "Captain" || r.name === "EnteredDraft"
    ).map(r => r.id),
    ...(await tournamentRoleIdsToStrip(guildRoles)),
    ...(allTeams ?? []).map(t => t.discord_role_id).filter((id): id is string => !!id),
    ...byUnrecordedName,
    ...guildRoles.filter(r => /^Team \d+$/.test(r.name)).map(r => r.id),
  ]);
  if (roleIds.size === 0) return { ok: 0, removed: 0, byStatus, players: realDiscordIds.length };

  let ok = 0;
  for (const uid of realDiscordIds) {
    const have = await getMemberRoleIds(uid);
    if (!have) continue; // not in the guild / fetch failed — nothing to remove
    for (const rid of have.filter(id => roleIds.has(id))) {
      const r = await removeRoleById(uid, rid);
      if (r.ok) { ok++; continue; }
      const entry = byStatus.get(r.status) ?? { count: 0, message: r.message };
      entry.count++;
      if (!entry.message && r.message) entry.message = r.message;
      byStatus.set(r.status, entry);
    }
  }
  return { ok, removed: ok, byStatus, players: realDiscordIds.length };
}

// Testing helper: strip team roles without touching season/draft state.
export async function stripTeamDiscordRoles(): Promise<{ ok?: boolean; error?: string; message?: string }> {
  await verifyAdmin();
  const { ok, byStatus, players } = await stripTeamRolesFromPlayers();
  const failed = [...byStatus.values()].reduce((s, e) => s + e.count, 0);
  if (failed > 0) {
    const reasons = [...byStatus.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([status, e]) => `${e.count}× ${status}${e.message ? ` ${e.message}` : ""}`)
      .join(", ");
    return { ok: false, message: `${failed} removal(s) failed (${ok} ok). Reasons: ${reasons}` };
  }
  return { ok: true, message: `Removed ${ok} role(s) across ${players} player(s) — all succeeded.` };
}

export async function saveMinMmr(min2v2: number | null, min3v3: number | null) {
  await verifyAdmin();
  // 0 / null / empty → no minimum. Otherwise must be a whole number 1–3000.
  const norm = (v: number | null): number | null | undefined => {
    if (v === null || Number.isNaN(v) || v === 0) return null;
    if (!Number.isInteger(v) || v < 0 || v > 3000) return undefined;
    return v;
  };
  const a = norm(min2v2);
  const b = norm(min3v3);
  if (a === undefined || b === undefined)
    return { ok: false, message: "Minimum MMR must be a whole number between 0 and 3000." };

  await supabaseAdmin.from("league_settings").update({
    min_mmr_2v2: a,
    min_mmr_3v3: b,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  revalidatePath("/dashboard/admin");
  return { ok: true, message: "Minimum MMR saved." };
}

export async function saveSeasonPrizes(
  prize1st: number | null,
  prize2nd: number | null,
  prize3rd4th: number | null,
  accoladePrizes: Record<string, number | null> = {},
  sponsorPrizes: (number | null)[] = [null, null, null],
) {
  await verifyAdmin();
  const norm = (v: number | null): number | null | undefined => {
    if (v === null || Number.isNaN(v) || v === 0) return null;
    if (!Number.isInteger(v) || v < 0) return undefined;
    return v;
  };
  const a = norm(prize1st);
  const b = norm(prize2nd);
  const c = norm(prize3rd4th);
  const [sa, sb, sc] = [0, 1, 2].map((i) => norm(sponsorPrizes[i] ?? null));
  if ([a, b, c, sa, sb, sc].some((v) => v === undefined))
    return { ok: false, message: "Prize amounts must be non-negative whole numbers." };

  const update: Record<string, unknown> = {
    season_prize_1st: a,
    season_prize_2nd: b,
    season_prize_3rd4th: c,
    season_sponsor_prize_1st: sa,
    season_sponsor_prize_2nd: sb,
    season_sponsor_prize_3rd4th: sc,
    updated_at: new Date().toISOString(),
  };
  for (const meta of SEASON_ACCOLADES) {
    const value = norm(accoladePrizes[meta.key] ?? null);
    if (value === undefined)
      return { ok: false, message: "Prize amounts must be non-negative whole numbers." };
    update[meta.prizeColumn] = value;
  }

  await supabaseAdmin.from("league_settings").update(update).not("id", "is", null);

  revalidatePath("/dashboard/admin");
  return { ok: true, message: "Season prize pool saved." };
}

export async function adminSetNumTeams(count: string) {
  await verifyAdmin();

  const { count: enteredCount } = await supabaseAdmin
    .from("players")
    .select("*", { count: "exact", head: true })
    .eq("status", "approved")
    .eq("draft_entered", true);
  const entered = enteredCount ?? 0;
  const teamSize = await resolveTeamSize();

  let numTeams: number;
  if (count.toLowerCase() === "max") {
    numTeams = Math.floor(entered / teamSize);
    if (numTeams < 1)
      return { error: `Need at least ${teamSize} player${teamSize === 1 ? "" : "s"} in the draft pool to create teams (currently ${entered}).` };
  } else {
    numTeams = parseInt(count);
    if (isNaN(numTeams) || numTeams < 1) return { error: "Enter a valid number or 'max'." };
    const required = numTeams * teamSize;
    if (entered < required)
      return { error: `${numTeams} teams requires ${required} players in the draft pool (currently ${entered}).` };
  }

  await supabaseAdmin.from("league_settings")
    .update({ num_teams: numTeams, updated_at: new Date().toISOString() }).not("id", "is", null);

  return { ok: true, message: `Teams set to ${numTeams}.` };
}

export async function setTestingMode(enabled: boolean) {
  await verifyAdmin();
  const cookieStore = await cookies();
  if (enabled) {
    cookieStore.set("testing_mode", "1", { httpOnly: true, path: "/", sameSite: "lax" });
  } else {
    cookieStore.delete("testing_mode");
  }
}

export async function setNotificationsEnabled(enabled: boolean) {
  await verifyAdmin();
  const cookieStore = await cookies();
  if (enabled) {
    cookieStore.delete("notifications_disabled");
  } else {
    cookieStore.set("notifications_disabled", "1", { httpOnly: true, path: "/", sameSite: "lax" });
  }
}

export async function setSubsEnabled(enabled: boolean) {
  await verifyAdmin();
  await supabaseAdmin.from("league_settings")
    .update({ subs_enabled: enabled, updated_at: new Date().toISOString() }).not("id", "is", null);
  return { ok: true, message: enabled ? "Substitute requests enabled." : "Substitute requests disabled." };
}

export async function savePatreonUrl(url: string) {
  await verifyAdmin();
  const trimmed = url.trim();
  if (trimmed && !/^https:\/\/(www\.)?patreon\.com\//i.test(trimmed))
    return { ok: false, message: "Must be a https://patreon.com/... URL." };
  await supabaseAdmin.from("league_settings")
    .update({ patreon_url: trimmed || null, updated_at: new Date().toISOString() }).not("id", "is", null);
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/support");
  return { ok: true, message: trimmed ? "Patreon link saved." : "Patreon link cleared." };
}

export async function setIsTestSeason(value: boolean) {
  await verifyAdmin();
  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("season_active").single();
  if (settings?.season_active && !value) {
    // Prevent turning OFF test mode once a real (non-test) season is active.
    // (Turning it ON while active is also blocked by the UI, but guard here too.)
    return { error: "Cannot change test mode while a season is active." };
  }
  if (settings?.season_active && value) {
    return { error: "Cannot change test mode while a season is active." };
  }
  await supabaseAdmin
    .from("league_settings")
    .update({ is_test_season: value, updated_at: new Date().toISOString() })
    .not("id", "is", null);
  revalidatePath("/dashboard/admin");
  return { ok: true };
}
