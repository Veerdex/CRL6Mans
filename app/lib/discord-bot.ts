import { supabaseAdmin } from "./supabase";
import { creditCoins, creditManyCoins } from "./coins";
import { getTierPrices, getTierRoleIds, numberedPaidTiers } from "./patreon-entitlements";
import { fetchAllRows } from "./paginate";
import { isModerator, isDirector, isCEO, isCurrentlyKicked, getStaffRole, hasMfaEnabled, type StaffRole } from "./players";
import { clearSeasonPool, restoreSeasonPool } from "./season-pool";
import { pushToAllApproved, pushToTeam, pushToAdmins, pushToDiscordIds } from "./push";
import { isActiveTournamentTest, isTestTournament, isTestEventActive } from "./test-tournament";
import { applySeriesResult, fantasyPoints, projectedFantasyPoints, toThreeVsThree, type StatTotals } from "./rv-adjustment";
import { matchupMultiplier, seriesWinChance } from "./fantasy-pool";
import { creditFantasySlots } from "./fantasy-credits";
import { ptDate, ptWallToUtc } from "./pt-time";
import { addRole, removeRole, addRoleById, removeRoleById, ensureRoles, ensureRolesWithList, editRole, sendChannelMessage, editChannelMessage, getGuildRoles, stripRolesFromUsers, stripRoleIdsFromMembers, reconcileManagedRoles, getGuildChannels, createTextChannel, deleteChannel, createCategory, positionCategoryAfter, banMember, timeoutMember, setChannelRoleView, type DiscordEmbed } from "./discord-api";
import {
  nextMatchNumber, nextSlot,
  DE_WINNERS, DE_LOSERS, DE_GF,
  DE_QUALIFIER_WINNERS, DE_QUALIFIER_LOSERS,
  HYBRID_UB, HYBRID_LB, HYBRID_SF, HYBRID_GF,
  HYBRID8_UB, HYBRID8_LB, HYBRID8_SF, HYBRID8_GF,
  wbLoserTarget, lbWinnerTarget, dropMatchNum,
  getRoundName, GROUP_STAGE_PREFIX, parseGroupNum,
  TERMINAL_STAGES,
} from "./bracket";
import { buildAndSaveBracket } from "./bracket-server";
import { initialTeamRating, applyRatingUpdate, applyFormRetention, teamRatingDeltaFromRatingChange, decisionRatingFromRow, rulesRatingFromRow, calculatedRatingFromRow, shownRatingFromRow, formatRating, calculatePlayerRating } from "./rating";
import { getReplayAnalysisMode, matchHasUnmatchedPlayers } from "./replay-analysis-mode";
import { matchHasBegun } from "./match-state";
import { DEFAULT_TEAM_SIZE, normalizeTeamSize, resolveTeamSize } from "./team-size";
import { APP_NAME } from "./constants";
import { getTeamNumberForPick, totalDraftPicks, captainSeatOrder, draftRoundForPick, CAPTAIN_DRAFT_ROUND } from "./draft-order";
import { draftLabel, draftStartPost, onTheClockPost, pickEmbed, draftCompleteEmbed, type CaptainSeat } from "./draft-embeds";
import { resolveTournamentRole, tournamentRoleIdsToStrip, syncSoloTeamIdentity } from "./solo-team";
import { notifyMatchChannel, moderatorPing } from "./match-notifications";
import {
  teamPing,
  tournamentIntroPost,
  seasonIntroPost,
  checkInPost,
  matchResultPost,
  forfeitVotePost,
  replayReviewPost,
  seriesSubmittedPost,
  seriesRejectedPost,
  seriesEscalatedPost,
  type ChannelPost,
} from "./match-embeds";
import { announceClip, clipsChannelId, createClip } from "./clip-submit";
import { profileEmbed, statsEmbed, coinsEmbed, subAckEmbed, reportAckEmbed, reportRejectedEmbed, decisionAckEmbed, disputeAckEmbed, forfeitAckEmbed } from "./command-embeds";
import {
  teamName,
  submitSubRequestCore,
  acceptSubRequestCore,
  rejectSubRequestByOpponentCore,
  escalateSubRequestCore,
  subsUnavailableReason,
} from "./sub-requests";
import {
  openMatchIds,
  seriesAwaitingTeam,
  subRequestsAwaitingTeam,
  seriesReportableByTeam,
  seriesDisputableByTeam,
  subRequestsDisputableByTeam,
  type DecidableMatch,
  type PendingSubRow,
  type DisputableMatch,
  type DisputableSubRow,
} from "./decision-targets";
import { resolveSubmittedGames } from "./replay-identity-certification";
import type { SubmittedGame } from "@/app/dashboard/admin/match-actions";
import { analyzeGameReplay, persistGameAnalysis, checkInGate, type GameAnalysis } from "./replay-analysis";
import { MAX_REPLAY_BYTES, MAX_REPLAY_LABEL, REPLAY_TYPE_MESSAGE, fileExtension, formatBytes } from "./upload-limits";
import {
  parseTypedScore,
  modeMismatch,
  replaySlotProblem,
  seriesShapeProblem,
  seriesScoreFrom,
  toHomeAway,
  submissionBlocked,
} from "./series-report";
import { forfeitVotesRequired, forfeitBlocked, forfeitScore } from "./forfeit-vote";
import { loadPlayerProfile } from "./player-profile";
import { fetchAllTimeTotals, isStatsTrackingEnabled, ZERO_CAREER_TOTALS } from "./career-stats";
import { mvpScore, shootingPct } from "./stats-math";
import { kickAccount, banAccount, findAccountByDiscordId, DEFAULT_KICK_TIMEOUT_MS, type RevokedPatron } from "./moderation";
import { STAGE_ORDER, canonicalStage } from "@/app/dashboard/admin/schedule-utils";
import { resolveBestOf, type RoundBestOfConfig, type BestOf } from "@/app/dashboard/season/format-constants";
import { LEAGUE_SETTINGS_CHANNEL_COLUMNS, readyGating, channelContext, staffRoleIdsFrom, type LeagueSettingsRow } from "./league-settings-view";
import { orFetchList } from "./prefetched";
import type { GuildRole } from "./guild-role-list";

type Option = { name: string; value: string | number | boolean; focused?: boolean };
// Discord nests a subcommand's own options one level deeper, under the subcommand entry
// itself — e.g. for `/admin disconnect confirm:...`, data.options[0] is `{ name: "disconnect",
// options: [{ name: "confirm", value: "..." }] }`.
type SubOption = Option & { options?: Option[] };
type Interaction = {
  channel_id?: string;
  channel?: { id: string; name?: string };
  data: {
    name?: string;
    options?: SubOption[];
    // An attachment option (type 11) carries only the attachment's ID as its
    // value; the filename, size and signed CDN URL arrive here. That URL is
    // fetched outbound, so a /report replay never passes through a request body
    // and is bounded by Discord's upload ceiling, not the platform's.
    resolved?: {
      attachments?: Record<string, { id: string; filename: string; size: number; url: string }>;
    };
    custom_id?: string;
    components?: Array<{ type: number; components: Array<{ custom_id: string; value: string }> }>;
  };
  member?: { user: { id: string } };
  user?: { id: string };
};

const reply = (content: string) => ({ type: 4, data: { content } });
// Visible only to the invoking user — used for every /admin subcommand so staff-only
// output (role IDs, checklist gaps, disconnect/wipe results) never leaks into the channel.
const ephemeralReply = (content: string) => ({ type: 4, data: { content, flags: 64 } });
// For a deferred command whose real output is a message the channel can already
// see, so a private echo of it is just noise. Empty content tells the route to
// delete the "thinking…" placeholder instead of editing it. Deferred commands
// only — returning this from a direct reply would send an empty message, which
// Discord rejects.
const silentReply = () => ({ type: 4, data: { content: "", flags: 64 } });
// Embed-bodied replies are all private: every command that answers with one is a
// lookup whose result is only interesting to whoever asked. There is deliberately
// no public counterpart — a deferred command's reply is ephemeral whatever the
// handler asks for, so a public one would have to answer inside Discord's three
// seconds, and any command that stops being public would silently become a
// 3-second liability. No allowed_mentions: a mention inside an embed notifies
// nobody, and `content` — the only place a ping could live — is left empty.
const ephemeralEmbedReply = (embed: DiscordEmbed) => ({ type: 4, data: { embeds: [embed], flags: 64 } });

// Pace Discord channel/category create & delete operations so bulk work (season
// start, /openround, and especially match simulation) stays under Discord's
// per-guild rate limits instead of firing them all at once.
const DISCORD_PACE_MS = 350;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));


function getUserId(i: Interaction) {
  return i.member?.user.id ?? i.user?.id ?? "";
}

function optFrom(options: SubOption[] | undefined, name: string): string | number | boolean {
  return options?.find((o) => o.name === name)?.value ?? "";
}

function opt(i: Interaction, name: string): string | number | boolean {
  return optFrom(i.data.options, name);
}

// For a top-level `/admin <subcommand>` invocation, resolves which subcommand was
// picked and that subcommand's own options (Discord nests them one level deeper).
function adminSubcommand(i: Interaction): { name: string; opts: SubOption[] } {
  const sub = i.data.options?.[0];
  return { name: sub?.name ?? "", opts: sub?.options ?? [] };
}

async function adminGuard(userId: string) {
  if (!(await isModerator(userId))) return ephemeralReply("❌ You don't have permission to use this command.");
  return null;
}

async function directorGuard(userId: string) {
  if (!(await isDirector(userId))) return ephemeralReply("❌ This command requires Director permissions or higher.");
  return null;
}

async function ceoGuard(userId: string) {
  if (!(await isCEO(userId))) return ephemeralReply("❌ This command requires CEO permissions.");
  return null;
}

// Stores the Discord role ID for a staff tier so the bot can @mention/ping that
// role — e.g. notifying moderators when a sub request is escalated.
const STAFF_ROLE_ID_COLUMN = {
  moderator: "moderator_role_id",
  director: "director_role_id",
  ceo: "ceo_role_id",
} as const;

async function setStaffRoleId(userId: string, roleId: string, tier: "moderator" | "director" | "ceo") {
  // Setting which Discord role represents Director/CEO is CEO-only; the
  // Moderator-role mapping is one notch lower, at Director+.
  const denied = tier === "moderator" ? await directorGuard(userId) : await ceoGuard(userId);
  if (denied) return denied;
  if (!roleId) return ephemeralReply("❌ You must specify a role.");
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ [STAFF_ROLE_ID_COLUMN[tier]]: roleId, updated_at: new Date().toISOString() })
    .not("id", "is", null);
  if (error) return ephemeralReply(`❌ Failed to save: ${error.message}`);
  const title = tier === "ceo" ? "CEO" : tier === "director" ? "Director" : "Moderator";
  return ephemeralReply(`✅ ${title} role set to <@&${roleId}>. The bot will use it for staff pings.`);
}

// Stores the role granted on registration approval (and stripped on ban). Until
// this is set the bot resolves a role named "Registered" by name instead.
async function setRegisteredRoleId(userId: string, roleId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  if (!roleId) return ephemeralReply("❌ You must specify a role.");
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ registered_role_id: roleId, updated_at: new Date().toISOString() })
    .not("id", "is", null);
  if (error) return ephemeralReply(`❌ Failed to save: ${error.message}`);
  return ephemeralReply(
    `✅ Registered role set to <@&${roleId}>. Players will get it when their registration is approved.\n` +
    `Make sure the bot's own role is **above** it in the server's role list, or Discord will reject the assignment.`
  );
}

// Stores the single role every player in the running event holds, whatever the
// team size. Until this is set the bot resolves a role named "Tournament" by
// name, creating it if it's missing.
async function setTournamentRoleId(userId: string, roleId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  if (!roleId) return ephemeralReply("❌ You must specify a role.");
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ tournament_role_id: roleId, updated_at: new Date().toISOString() })
    .not("id", "is", null);
  if (error) return ephemeralReply(`❌ Failed to save: ${error.message}`);
  return ephemeralReply(
    `✅ Tournament role set to <@&${roleId}>. Everyone on a team gets it when teams are formed — 1v1, 2v2 and 3v3 alike — ` +
    `and loses it when the event ends. Rename it whenever you like — it's linked by ID.\n` +
    `Make sure the bot's own role is **above** it in the server's role list, or Discord will reject the assignment.`
  );
}

function tierPickerList(tiers: { number: number; title: string }[]) {
  return tiers.map(t => `• **${t.number}** — ${t.title}`).join("\n");
}

// Connects one Discord role to one supporter tier, which is the whole of the
// "Discord role" tier benefit's configuration. The number is only how the admin
// picks a tier off the Tiers & Benefits panel; what gets stored is the tier's
// title and the role's id, so renaming the role — or renumbering the tiers by
// adding one — leaves the connection intact.
async function setSupporterRoleId(userId: string, roleId: string, tierNumber: number) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  if (!roleId) return ephemeralReply("❌ You must specify a role.");

  const tiers = numberedPaidTiers(await getTierPrices());
  if (!tiers.length) return ephemeralReply(
    "❌ No paid tiers are known yet. Open **Tiers & Benefits** on the dashboard once to pull them from Patreon."
  );

  const tier = tiers.find(t => t.number === tierNumber);
  if (!tier) return ephemeralReply(`❌ There is no tier ${tierNumber}. Pick one of:\n${tierPickerList(tiers)}`);

  const previousId = (await getTierRoleIds()).get(tier.title);

  const { error } = await supabaseAdmin.from("patreon_tier_roles").upsert(
    { tier_title: tier.title, role_id: roleId, updated_at: new Date().toISOString() },
    { onConflict: "tier_title" },
  );
  if (error) return ephemeralReply(`❌ Failed to save: ${error.message}`);

  return ephemeralReply(
    `✅ Tier ${tier.number} (**${tier.title}**) is now <@&${roleId}>.\n` +
    (previousId && previousId !== roleId
      ? `It was <@&${previousId}> — supporters already holding that one keep it, so delete it by hand if it's no longer wanted.\n`
      : "") +
    `Make sure the bot's own role is **above** it in the server's role list, or Discord will reject the assignment.`
  );
}

// Returns a Unix timestamp (seconds) for the next occurrence of targetDay at hour:minute PT.
// Approximates PT as UTC-7 (PDT). Off by 1h during PST but acceptable for scheduling.
function nextWeekdayTimestamp(targetDay: number, hourPT: number, minutePT: number): number {
  return weekdayTimestampFrom(Date.now(), targetDay, hourPT, minutePT);
}

// Same as nextWeekdayTimestamp but anchored from a caller-supplied base time (ms).
// Used when a match has a known scheduled_at so the play/deadline times are always
// computed relative to the intended schedule rather than the current wall clock.
function weekdayTimestampFrom(baseMs: number, targetDay: number, hourPT: number, minutePT: number): number {
  const basePT = ptDate(baseMs);
  const currentDay = basePT.getUTCDay();
  let daysAhead = (targetDay - currentDay + 7) % 7;
  if (daysAhead === 0) {
    const past = basePT.getUTCHours() > hourPT ||
      (basePT.getUTCHours() === hourPT && basePT.getUTCMinutes() >= minutePT);
    if (past) daysAhead = 7;
  }
  const utcMs = ptWallToUtc(basePT.getUTCFullYear(), basePT.getUTCMonth(), basePT.getUTCDate() + daysAhead, hourPT, minutePT);
  return Math.floor(utcMs / 1000);
}

type ChannelResult = { created: true } | { created: false; skipped?: true; error?: string };

export function validateSeriesScore(home: number, away: number, bestOf: number): string | null {
  const winsNeeded = Math.ceil(bestOf / 2);
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0)
    return `Invalid BO${bestOf} score — game wins must be whole numbers.`;
  // Both sides on winsNeeded passed the old max() check but leaves a series with
  // no winner. Unreachable while scores came from uploaded replays; a stats-free
  // event has a captain typing them, so it needs rejecting here.
  if (Math.max(home, away) !== winsNeeded || Math.min(home, away) >= winsNeeded)
    return `Invalid BO${bestOf} score — the winning team must have exactly ${winsNeeded} wins and the other team fewer.`;
  return null;
}

export async function getBestOfForMatch(matchId: string): Promise<number> {
  const [{ data: match }, { data: settings }] = await Promise.all([
    supabaseAdmin.from("matches").select("stage, round").eq("id", matchId).single(),
    supabaseAdmin.from("league_settings").select("season_format").single(),
  ]);
  const format = settings?.season_format as { roundBestOf?: RoundBestOfConfig; best_of?: number } | null;
  const fallbackBestOf = (format?.best_of ?? 3) as BestOf;
  if (!match?.stage) return fallbackBestOf;
  const { data: stageRows } = await supabaseAdmin
    .from("matches").select("round").eq("stage", match.stage);
  const maxRound = Math.max(...(stageRows ?? []).map((m: { round: number }) => m.round), match.round);
  return resolveBestOf(match.stage, match.round, { [match.stage]: maxRound }, format?.roundBestOf, fallbackBestOf);
}

type MatchChannelContext = {
  categoryCache: Map<string, string>; // label → discord_category_id
  deadlineDay: number;
  playDay: number;
  playHour: number;
  rulesChannelId: string | null;
  categoryAnchorId: string | null; // category new match-stage categories get placed right after; null = default to bottom
  existingChannels: Array<{ id: string; name: string; parent_id?: string | null; type?: number; position?: number }>;
  guildRoles: Array<{ id: string; name: string }>;
  roundBestOf: RoundBestOfConfig;
  maxRoundByStage: Record<string, number>;
  staffRoleIds: string[]; // moderator/director/ceo Discord role IDs — can view all match channels
  isTournament: boolean;
};

// Same deterministic 5-char code as match-schedule-panel.tsx — both sides see the same lobby credentials.
function lobbyCode(seed: string): string {
  const CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let out = "";
  for (let i = 0; i < 5; i++) {
    h = Math.imul(h, 16777619) >>> 0;
    out += CHARS[h % CHARS.length];
  }
  return out;
}

// Per-tier lookup (as opposed to staffRoleIdsFrom's flat list) so callers can add/remove
// the Discord role matching a specific staff_roles change.
export async function getStaffRoleIdMap(): Promise<Record<"moderator" | "director" | "ceo", string | null>> {
  const { data } = await supabaseAdmin
    .from("league_settings")
    .select("moderator_role_id, director_role_id, ceo_role_id")
    .single();
  return {
    moderator: (data?.moderator_role_id as string | null) ?? null,
    director: (data?.director_role_id as string | null) ?? null,
    ceo: (data?.ceo_role_id as string | null) ?? null,
  };
}

// ─── Dynamic category management ──────────────────────────────────────────────

// Compute the Discord category label and Swiss bucket string for a match.
function computeCategoryInfo(
  stage: string,
  round: number,
  maxRoundByStage: Record<string, number>,
  swissWins = 0,
  swissLosses = 0,
): { label: string; bucket: string | null; categoryRound: number | null } {
  // Group stage — one category per group per round (created week by week)
  if (stage.startsWith(GROUP_STAGE_PREFIX)) {
    const g = parseGroupNum(stage) ?? stage.replace(GROUP_STAGE_PREFIX, "");
    return { label: `Group ${g} - Round ${round}`, bucket: null, categoryRound: round };
  }

  // Swiss — one category per win-loss bucket per round
  if (stage === "swiss") {
    const bucket = `${swissWins}-${swissLosses}`;
    return { label: `Swiss ${bucket}`, bucket, categoryRound: round };
  }

  // Single elimination
  if (stage === "single_elimination") {
    const totalRounds = maxRoundByStage[stage] ?? round;
    const name = getRoundName(totalRounds, round);
    return { label: name, bucket: null, categoryRound: round };
  }

  // DE Winners
  if (stage === DE_WINNERS) {
    const totalRounds = maxRoundByStage[stage] ?? round;
    const name = getRoundName(totalRounds, round);
    return { label: `Winners ${name}`, bucket: null, categoryRound: round };
  }

  // DE Losers
  if (stage === DE_LOSERS) {
    const totalRounds = maxRoundByStage[stage] ?? round;
    const fromEnd = totalRounds - round;
    let name: string;
    if (fromEnd === 0)      name = "Losers Finals";
    else if (fromEnd === 1) name = "Losers Semifinals";
    else if (fromEnd === 2) name = "Losers Quarterfinals";
    else                    name = `Losers Round ${round}`;
    return { label: name, bucket: null, categoryRound: round };
  }

  // DE Grand Final
  if (stage === DE_GF) {
    return { label: "Grand Final", bucket: null, categoryRound: null };
  }

  // DE Qualifier Winners
  if (stage === DE_QUALIFIER_WINNERS) {
    const totalRounds = maxRoundByStage[stage] ?? round;
    const name = getRoundName(totalRounds, round);
    return { label: `Qualifier Winners ${name}`, bucket: null, categoryRound: round };
  }

  // DE Qualifier Losers
  if (stage === DE_QUALIFIER_LOSERS) {
    const totalRounds = maxRoundByStage[stage] ?? round;
    const fromEnd = totalRounds - round;
    let name: string;
    if (fromEnd === 0)      name = "Qualifier Losers Finals";
    else if (fromEnd === 1) name = "Qualifier Losers Semifinals";
    else                    name = `Qualifier Losers Round ${round}`;
    return { label: name, bucket: null, categoryRound: round };
  }

  // Hybrid upper bracket — always one round
  if (stage === HYBRID_UB || stage === HYBRID8_UB) {
    return { label: "Upper Bracket", bucket: null, categoryRound: round };
  }

  // Hybrid lower bracket — round number determines the label
  if (stage === HYBRID_LB || stage === HYBRID8_LB) {
    return { label: `Lower Bracket R${round}`, bucket: null, categoryRound: round };
  }

  // Hybrid semifinals
  if (stage === HYBRID_SF || stage === HYBRID8_SF) {
    return { label: "Semifinals", bucket: null, categoryRound: null };
  }

  // Hybrid grand final
  if (stage === HYBRID_GF || stage === HYBRID8_GF) {
    return { label: "Grand Final", bucket: null, categoryRound: null };
  }

  // SE Qualifier
  return { label: `SE Qualifier Round ${round}`, bucket: null, categoryRound: round };
}

// Get the Swiss record (wins, losses) for a team in completed Swiss matches before a given round.
async function getSwissRecord(teamId: string, beforeRound: number): Promise<{ wins: number; losses: number }> {
  const { data } = await supabaseAdmin
    .from("matches")
    .select("home_team_id, home_score, away_score")
    .eq("stage", "swiss")
    .eq("status", "completed")
    .lt("round", beforeRound)
    .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`);
  let wins = 0, losses = 0;
  for (const m of data ?? []) {
    const isHome = m.home_team_id === teamId;
    const myScore = isHome ? m.home_score : m.away_score;
    const theirScore = isHome ? m.away_score : m.home_score;
    if ((myScore ?? 0) > (theirScore ?? 0)) wins++; else losses++;
  }
  return { wins, losses };
}

// Look up or create a Discord category, storing it in the DB for lifecycle tracking.
// Uses categoryCache (in MatchChannelContext) to avoid redundant API calls during bulk creation.
async function getOrCreateStageCategory(
  label: string,
  stage: string,
  categoryRound: number | null,
  bucket: string | null,
  categoryCache: Map<string, string>,
  categoryAnchorId: string | null,
  existingChannels: Array<{ id: string; type?: number; position?: number }>,
): Promise<string | null> {
  // Check in-memory cache first
  const cached = categoryCache.get(label);
  if (cached) return cached;

  // Check DB
  let q = supabaseAdmin
    .from("match_discord_categories")
    .select("discord_category_id")
    .eq("stage", stage);
  if (categoryRound !== null) q = q.eq("round", categoryRound); else q = q.is("round", null);
  if (bucket !== null) q = q.eq("bucket", bucket); else q = q.is("bucket", null);
  const { data: existing } = await q.maybeSingle();
  if (existing?.discord_category_id) {
    categoryCache.set(label, existing.discord_category_id);
    return existing.discord_category_id;
  }

  // Create via Discord API
  const result = await createCategory(label);
  if (!result.id) {
    console.error("[getOrCreateStageCategory]", result.error);
    return null;
  }

  // Save to DB
  await supabaseAdmin.from("match_discord_categories").insert({
    discord_category_id: result.id,
    label,
    stage,
    round: categoryRound,
    bucket,
  });

  // If an anchor is configured, place the new category right after it. No anchor → leave
  // Discord's default append-to-bottom placement untouched.
  if (categoryAnchorId) {
    const anchor = existingChannels.find(c => c.id === categoryAnchorId);
    if (anchor?.position !== undefined) {
      await positionCategoryAfter(result.id, anchor.position);
    }
  }

  categoryCache.set(label, result.id);
  return result.id;
}

// After a match completes, check if ALL matches in its stage+round are done.
// If so, delete all channels in every Discord category for that round, then delete the categories.
export async function cleanupStageCategoryIfComplete(stage: string, round: number): Promise<void> {
  const { data: outstanding } = await supabaseAdmin
    .from("matches")
    .select("match_number, home_team_id, away_team_id")
    .eq("stage", stage)
    .eq("round", round)
    .neq("status", "completed");
  if (!outstanding) return;

  // The DE bracket reset is played only if the lower-bracket team wins the grand
  // final. When the winners-bracket team closes it out instead, nothing ever seats
  // match 2 — advanceBracketWinner's reset branch doesn't run — so its row sits at
  // `pending` forever, and counting it left the Grand Final category and its
  // match_discord_categories row orphaned after every DE event decided in one
  // series. A reset the LB team did trigger is seated and `scheduled` by
  // advanceBracketWinner before this runs, so it still counts.
  //
  // Only an untriggered reset is skipped, not every unseated row: a losers-bracket
  // match still waiting on a winners-bracket drop is a real match to come, and
  // dropping its round's category early would delete the channels of the matches
  // sitting beside it.
  const remaining = outstanding.filter(
    m => !(isBracketReset({ stage, match_number: m.match_number as number })
      && m.home_team_id === null && m.away_team_id === null),
  );
  if (remaining.length > 0) return;

  // Some stages (hybrid semifinals/grand final, DE grand final) always have a single
  // round and are stored with categoryRound: null instead of the match round — match
  // that same key here, or the category lookup below never finds anything to delete.
  const { categoryRound } = computeCategoryInfo(stage, round, {});
  let catQuery = supabaseAdmin
    .from("match_discord_categories")
    .select("id, discord_category_id")
    .eq("stage", stage);
  catQuery = categoryRound !== null ? catQuery.eq("round", categoryRound) : catQuery.is("round", null);
  const { data: cats } = await catQuery;
  if (!cats?.length) return;

  const catDiscordIds = new Set(cats.map(c => c.discord_category_id));
  const allChannels = await getGuildChannels();
  const toDelete = allChannels.filter(c => c.parent_id && catDiscordIds.has(c.parent_id));

  // Delete all channels inside these categories, then the categories themselves —
  // sequentially and paced to avoid Discord rate limits during bulk simulation.
  let channelFailures = 0;
  for (const c of toDelete) {
    const ok = await deleteChannel(c.id);
    if (!ok) channelFailures++;
    await sleep(DISCORD_PACE_MS);
  }
  if (channelFailures > 0)
    console.error(`[cleanupStageCategoryIfComplete] stage=${stage} round=${round}: ${channelFailures}/${toDelete.length} channel deletions failed`);
  for (const id of catDiscordIds) {
    await deleteChannel(id);
    await sleep(DISCORD_PACE_MS);
  }

  // Remove from DB
  await supabaseAdmin.from("match_discord_categories").delete().in("id", cats.map(c => c.id));
}

// Deletes ALL dynamically-created match categories and their channels. Used on season reset.
export async function deleteAllMatchCategories(): Promise<number> {
  const { data: cats } = await supabaseAdmin
    .from("match_discord_categories")
    .select("id, discord_category_id");
  if (!cats?.length) return 0;

  const catDiscordIds = new Set(cats.map(c => c.discord_category_id));
  const allChannels = await getGuildChannels();
  const toDelete = allChannels.filter(c => c.parent_id && catDiscordIds.has(c.parent_id));

  await Promise.all(toDelete.map(c => deleteChannel(c.id)));
  await Promise.all([...catDiscordIds].map(id => deleteChannel(id)));
  await supabaseAdmin.from("match_discord_categories").delete().not("id", "is", null);

  return cats.length;
}

// Creates a private Discord channel for a match and posts the welcome message.
// Pass a pre-fetched ctx to avoid redundant API calls when creating multiple channels.
export async function createMatchChannel(
  homeTeamName: string,
  awayTeamName: string,
  weekNum: number,
  ctx?: MatchChannelContext,
  matchInfo?: { round: number; stage: string; matchNumber?: number; homeTeamId?: string; awayTeamId?: string; matchId?: string; scheduledAt?: string | null; adminScheduled?: boolean },
): Promise<ChannelResult> {
  let resolvedCtx: MatchChannelContext;

  if (ctx) {
    resolvedCtx = ctx;
  } else {
    // One league_settings read instead of two — the staff role IDs come off the same
    // row getStaffRoleIds() would have re-selected them from.
    const [settings, existingChannels, guildRoles, allMatches] = await Promise.all([
      supabaseAdmin
        .from("league_settings")
        .select(LEAGUE_SETTINGS_CHANNEL_COLUMNS)
        .single<LeagueSettingsRow<RoundBestOfConfig>>()
        .then(r => r.data),
      getGuildChannels(),
      getGuildRoles(),
      supabaseAdmin.from("matches").select("stage, round").then(r => r.data ?? []),
    ]);
    const maxRoundByStage: Record<string, number> = {};
    allMatches.forEach(m => {
      maxRoundByStage[m.stage] = Math.max(maxRoundByStage[m.stage] ?? 0, m.round);
    });
    resolvedCtx = {
      categoryCache: new Map(),
      ...channelContext<RoundBestOfConfig>(settings),
      existingChannels,
      guildRoles,
      maxRoundByStage,
      staffRoleIds: staffRoleIdsFrom(settings),
    };
  }

  const { categoryCache, deadlineDay, playDay, playHour, rulesChannelId, categoryAnchorId, existingChannels, guildRoles, roundBestOf, maxRoundByStage, staffRoleIds, isTournament } = resolvedCtx;

  // Determine which Discord category this match belongs to
  let categoryId: string | null = null;
  if (matchInfo) {
    let swissWins = 0, swissLosses = 0;
    if (matchInfo.stage === "swiss" && matchInfo.homeTeamId) {
      const rec = await getSwissRecord(matchInfo.homeTeamId, matchInfo.round);
      swissWins = rec.wins;
      swissLosses = rec.losses;
    }
    const { label, bucket, categoryRound } = computeCategoryInfo(
      matchInfo.stage, matchInfo.round, maxRoundByStage, swissWins, swissLosses
    );
    categoryId = await getOrCreateStageCategory(label, matchInfo.stage, categoryRound, bucket, categoryCache, categoryAnchorId, existingChannels);
  }

  // The bracket reset is the same two teams in the same stage and round as the grand
  // final, so it would land on an identical name — and it seats while the grand
  // final's channel is still open (execReportMatchResult deletes that one further
  // down). Without the suffix the dedupe check below reads the reset as already
  // handled and silently opens nothing.
  const resetSuffix = matchInfo && isBracketReset({ stage: matchInfo.stage, match_number: matchInfo.matchNumber ?? 1 })
    ? "-reset"
    : "";
  const channelName = `${homeTeamName}-vs-${awayTeamName}`
    .toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 100 - resetSuffix.length) + resetSuffix;

  if (existingChannels.some(c => c.name === channelName && (categoryId ? c.parent_id === categoryId : true))) {
    return { created: false, skipped: true };
  }

  // Ensure team roles exist (creates them if missing, e.g. when using test teams)
  let homeRole = guildRoles.find(r => r.name === homeTeamName);
  let awayRole = guildRoles.find(r => r.name === awayTeamName);
  if (!homeRole || !awayRole) {
    const needed = [homeTeamName, awayTeamName].filter(n => !guildRoles.find(r => r.name === n));
    // The creates land in the caller's own snapshot, so a later match sharing a team
    // sees the role instead of re-fetching, and the caller can hand the list on.
    const { roles: refreshed } = await ensureRolesWithList(needed);
    for (const r of refreshed) if (!guildRoles.some(g => g.id === r.id)) guildRoles.push(r);
    homeRole = refreshed.find(r => r.name === homeTeamName);
    awayRole = refreshed.find(r => r.name === awayTeamName);
  }
  const allowedRoleIds = [homeRole?.id, awayRole?.id, ...staffRoleIds].filter(Boolean) as string[];

  // The name check above is the caller's snapshot of the guild, taken before its
  // creation loop started, so a second concurrent pass reads it as clear and opens a
  // duplicate. Re-read the row instead. Callers only ever create for a match whose
  // discord_channel_id is null — a path that re-seats a match that already has a
  // channel deletes it and nulls the column first, as the disqualification
  // reinstatement below and channel-debug-actions.ts both do — so a non-null one
  // here means another pass already won. This is the fast path, not the guarantee;
  // the claim below is that.
  if (matchInfo?.matchId) {
    const { data: fresh } = await supabaseAdmin.from("matches")
      .select("discord_channel_id")
      .eq("id", matchInfo.matchId)
      .maybeSingle();
    if (fresh?.discord_channel_id) return { created: false, skipped: true };
  }

  const result = await createTextChannel(channelName, categoryId, allowedRoleIds);
  if (!result.id) return { created: false, error: result.error };

  // Record channel ID on the match for targeted cleanup, and claim the row while
  // doing it: the column holds the result of the work, so there is nothing to claim
  // with until Discord hands back an ID, and a sentinel written beforehand would
  // strand the match with no channel if the create then failed. Two passes that both
  // got past the re-read therefore both create, and `.is(null)` picks the winner —
  // the loser deletes the channel it just made rather than overwriting the ID and
  // orphaning the winner's. Must stay ahead of the intro post below, so only the
  // winner announces the match.
  if (matchInfo?.matchId) {
    const { data: claimed, error: claimError } = await supabaseAdmin.from("matches")
      .update({ discord_channel_id: result.id })
      .eq("id", matchInfo.matchId)
      .is("discord_channel_id", null)
      .select("id");
    // No rows and no error is the one case that means the race was lost. An error
    // could instead be a commit whose response never came back, and deleting then
    // would strand the match pointing at a channel that no longer exists — the ready
    // filter skips a non-null ID, so nothing would ever reopen it. Keeping the
    // channel risks a duplicate, which is only what this used to do anyway.
    if (!claimError && !claimed?.length) {
      await deleteChannel(result.id);
      return { created: false, skipped: true };
    }
  }

  // Use the match's scheduled_at when it's set and in the future so that early
  // completions in prior rounds don't pull next-round timestamps into the same week.
  const scheduledMs = matchInfo?.scheduledAt ? new Date(matchInfo.scheduledAt).getTime() : 0;
  const useScheduled = scheduledMs > Date.now();
  const playTs = useScheduled
    ? Math.floor(scheduledMs / 1000)
    : nextWeekdayTimestamp(playDay, playHour, 0);
  const baseMs = useScheduled ? scheduledMs : Date.now();
  let deadlineTs = weekdayTimestampFrom(baseMs, deadlineDay, 23, 59);
  // If the deadline landed before the play time (weekday wrap-around), push it one week forward.
  if (deadlineTs < playTs) deadlineTs += 7 * 24 * 3600;

  // Home/Away match the match record (home_team_id = the seeded/scheduled home team).
  // Resolved through teamPing rather than from homeRole/awayRole directly so the
  // @everyone guard applies here too; null when the team has no role, since the
  // names are in the embed and there is nothing for the content to fall back to.
  const pingRoles = [homeRole, awayRole].filter((r): r is { id: string; name: string } => !!r);
  const homePing = teamPing(homeTeamName, pingRoles);
  const awayPing = teamPing(awayTeamName, pingRoles);
  const rulesRef = rulesChannelId ? `<#${rulesChannelId}>` : "the rulebook";

  let bestOf = 3;
  if (matchInfo) {
    bestOf = resolveBestOf(matchInfo.stage, matchInfo.round, maxRoundByStage, roundBestOf, 3);
  }

  // For standalone seasons, look up this round's admin schedule so the message matches
  // the schedule type (range/specific) and uses its real deadline.
  let scheduleType: string | null = null;
  let rangeDays: number | null = null;
  let realPlayTs = playTs;
  let realDeadlineTs = deadlineTs;
  if (matchInfo && !isTournament) {
    const cs = matchInfo.stage.startsWith("group_") ? "group" : matchInfo.stage;
    const { data: sched } = await supabaseAdmin
      .from("round_schedules")
      .select("schedule_type, play_at, deadline_at, range_days")
      .is("tournament_id", null)
      .eq("stage", cs)
      .eq("round", matchInfo.round)
      .maybeSingle();
    if (sched) {
      scheduleType = sched.schedule_type as string;
      rangeDays = sched.range_days as number | null;
      realPlayTs = Math.floor(new Date(sched.play_at as string).getTime() / 1000);
      realDeadlineTs = Math.floor(new Date(sched.deadline_at as string).getTime() / 1000);
    }
    // An admin-pinned individual match overrides the round window with its fixed time.
    if (matchInfo.adminScheduled && matchInfo.scheduledAt) {
      scheduleType = "specific";
      realPlayTs = Math.floor(new Date(matchInfo.scheduledAt).getTime() / 1000);
      realDeadlineTs = realPlayTs;
    }
  }

  const introTeams = {
    homeName: homeTeamName,
    awayName: awayTeamName,
    homePing,
    awayPing,
    bestOf,
  };

  let post: ChannelPost;
  if (isTournament && matchInfo?.matchId) {
    post = tournamentIntroPost(
      introTeams,
      {
        name: lobbyCode(`${matchInfo.matchId}:name`),
        password: lobbyCode(`${matchInfo.matchId}:pw`),
      },
      // The bracket reset has no check-in at all and must not be told it does.
      !isBracketReset({ stage: matchInfo.stage, match_number: matchInfo.matchNumber ?? 1 }),
      (await subsUnavailableReason().catch(() => null)) === null,
    );
  } else {
    let scheduleLines: string;
    let coordinateLine: string;
    if (scheduleType === "specific") {
      scheduleLines = `Scheduled for: <t:${realPlayTs}:F>`;
      coordinateLine = `- This is a fixed time set by the admins — please be ready to play then.`;
    } else if (scheduleType === "range" && (rangeDays ?? 1) <= 1) {
      scheduleLines = `Play any time on: <t:${realPlayTs}:D>\nMatch Deadline (end of day): <t:${realDeadlineTs}:F>`;
      coordinateLine = `- This match must be played on this day — coordinate a time that works for both teams.`;
    } else if (scheduleType === "custom") {
      scheduleLines = (rangeDays ?? 1) <= 1
        ? `Window: <t:${realPlayTs}:D>\nMatch Deadline (end of day): <t:${realDeadlineTs}:F>`
        : `Window: between <t:${realPlayTs}:D> and <t:${realDeadlineTs}:D>\nMatch Deadline: <t:${realDeadlineTs}:F>`;
      coordinateLine = `- This match requires admin approval — an admin will confirm your match time individually.`;
    } else if (scheduleType === "weekly") {
      scheduleLines = `Play any time this week: <t:${realPlayTs}:D> to <t:${realDeadlineTs}:D>\nMatch Deadline: <t:${realDeadlineTs}:F>`;
      coordinateLine = `- Coordinate a time that works for both teams sometime this week, before the deadline.`;
    } else {
      // multi-day range / fallback
      scheduleLines = `Play any time between <t:${realPlayTs}:D> and <t:${realDeadlineTs}:D>, before the deadline.\nMatch Deadline: <t:${realDeadlineTs}:F>`;
      coordinateLine = `- Coordinate a time that works for both teams before the match deadline.`;
    }

    post = seasonIntroPost(
      introTeams,
      weekNum,
      { lines: scheduleLines, coordinate: coordinateLine },
      rulesRef,
    );
  }

  await sendChannelMessage(result.id, post.content, post.embeds, post.allowed_mentions);
  return { created: true };
}

// Deletes all dynamic match categories (and their channels) created during the season.
// Also handles channels tracked on individual match rows and the legacy match_category_id.
export async function deleteMatchChannels(): Promise<number> {
  let deleted = 0;

  // Delete all dynamically-created stage categories (primary path)
  deleted += await deleteAllMatchCategories();

  // Fallback: also delete any channels stored directly on match rows — catches anything
  // the category table missed (e.g. if a category DB write failed mid-creation).
  const { data: matchRows } = await supabaseAdmin
    .from("matches")
    .select("discord_channel_id")
    .not("discord_channel_id", "is", null);
  const orphanIds = (matchRows ?? []).map(m => m.discord_channel_id as string).filter(Boolean);
  if (orphanIds.length > 0) {
    await Promise.all(orphanIds.map(id => deleteChannel(id).catch(() => {})));
    await supabaseAdmin.from("matches").update({ discord_channel_id: null }).not("id", "is", null);
    deleted += orphanIds.length;
  }

  // Legacy: also clear any channels from the legacy single match_category_id (backward compat)
  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("match_category_id").single();
  const legacyCategoryId = settings?.match_category_id;
  if (legacyCategoryId) {
    const channels = await getGuildChannels();
    const legacyChannels = channels.filter(c => c.parent_id === legacyCategoryId);
    await Promise.all(legacyChannels.map(c => deleteChannel(c.id)));
    deleted += legacyChannels.length;
  }

  return deleted;
}


// ── Season rating calculator ──────────────────────────────────────────────────
// Model: crl-final-rating-v1. Pure math lives in app/lib/rating.ts (shared
// with the wager predictor); this layer only reads/writes season_rating.

type RatingFields = {
  peak_2v2: string; current_2v2: string;
  peak_3v3: string; current_3v3: string; rv_adjustment?: number | null;
  peak_1v1: string | null; current_1v1: string | null;
};

function playerRating(p: RatingFields): number {
  return decisionRatingFromRow(p);
}

// Lazy-initialises a team's season_rating from its current roster ratings.
// The roster-aggregation power mean is fixed regardless of stage — see rating.ts.
async function initTeamSeasonRating(teamId: string): Promise<number> {
  const { data: players } = await supabaseAdmin
    .from("players")
    .select("peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, peak_1v1, current_1v1")
    .eq("team_id", teamId)
    .eq("status", "approved");
  const ratings = (players ?? []).map((p) => playerRating(p as RatingFields));
  return initialTeamRating(ratings);
}

// Applies the marginal effect of one player's rating change (e.g. an approved
// profile-edit request) to their team's season_rating. No-ops if the team
// hasn't played yet (season_rating still null) — the next match's lazy init
// will pick up the new rating directly. See teamRatingDeltaFromRatingChange in
// rating.ts for why this is exact and safe to call per-edit regardless of
// how many other edits happen before or after it.
export async function applyPlayerRVChangeToTeamRating(
  playerId: string,
  teamId: string,
  oldFields: RatingFields,
  newFields: RatingFields,
): Promise<void> {
  const { data: team } = await supabaseAdmin.from("teams").select("season_rating, initial_rating").eq("id", teamId).single();
  if (!team || team.season_rating == null) return;

  const { data: roster } = await supabaseAdmin
    .from("players")
    .select("id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, peak_1v1, current_1v1")
    .eq("team_id", teamId)
    .eq("status", "approved");

  const ratingFor = (p: { id: string } & RatingFields, fields: RatingFields) =>
    playerRating(p.id === playerId ? fields : p);

  const oldRatings = (roster ?? []).map((p) => ratingFor(p, oldFields));
  const newRatings = (roster ?? []).map((p) => ratingFor(p, newFields));

  const delta = teamRatingDeltaFromRatingChange(oldRatings, newRatings);
  // Shift initial_rating by the same delta so season_rating - initial_rating
  // (the form-retention deviation) is unchanged by a roster correction — a
  // profile-edit-driven move must not get mistaken for match-driven form and
  // decayed away by the next applyFormRetention call.
  await supabaseAdmin
    .from("teams")
    .update({
      season_rating: Number(team.season_rating) + delta,
      ...(team.initial_rating != null ? { initial_rating: Number(team.initial_rating) + delta } : {}),
    })
    .eq("id", teamId);
}

// Applies the zero-sum rating update to both teams after a series result.
// homeScore/awayScore are games won in the series; the update is exactly
// zero-sum, so goal differential no longer feeds the rating. Applied
// identically regardless of stage.
//
// initial_rating is lazy-initialised alongside season_rating on a team's
// first match (both start equal — see rating.ts, priorScale=1 means the raw
// roster rating *is* the initial rating) and this is the only place either
// gets written for a match result. Form retention (Section 10 of the spec)
// pulls the live rating back toward that fixed anchor before the update is
// computed, so a team's accumulated form decays each match instead of
// persisting forever.
async function applySeasonRatingUpdate(
  homeTeamId: string,
  awayTeamId: string,
  homeRatingRaw: number | null,
  homeInitialRaw: number | null,
  awayRatingRaw: number | null,
  awayInitialRaw: number | null,
  homeScore: number,
  awayScore: number,
  bestOf: number,
): Promise<void> {
  const [homeLive, awayLive] = await Promise.all([
    homeRatingRaw != null ? Promise.resolve(Number(homeRatingRaw)) : initTeamSeasonRating(homeTeamId),
    awayRatingRaw != null ? Promise.resolve(Number(awayRatingRaw)) : initTeamSeasonRating(awayTeamId),
  ]);
  const homeInitial = homeInitialRaw != null ? Number(homeInitialRaw) : homeLive;
  const awayInitial = awayInitialRaw != null ? Number(awayInitialRaw) : awayLive;

  const hRating = applyFormRetention(homeLive, homeInitial);
  const aRating = applyFormRetention(awayLive, awayInitial);
  const winsNeeded = Math.ceil(bestOf / 2);

  const { newRatingA: newHome, newRatingB: newAway } = applyRatingUpdate(
    hRating, aRating, homeScore, awayScore, winsNeeded,
  );

  await Promise.all([
    supabaseAdmin.from("teams").update({ season_rating: newHome, initial_rating: homeInitial }).eq("id", homeTeamId),
    supabaseAdmin.from("teams").update({ season_rating: newAway, initial_rating: awayInitial }).eq("id", awayTeamId),
  ]);
}

async function getTeamByPosition(position: number, fields = "id"): Promise<Record<string, unknown> | null> {
  const { data } = await supabaseAdmin.from("teams")
    .select(fields).not("slot_number", "is", null).order("slot_number");
  return ((data as unknown as Record<string, unknown>[]) ?? [])[position - 1] ?? null;
}

// The nickname a player set on the site, read off Tier 1 — the players mirror
// can lag it. Falls back to the Discord username.
async function draftDisplayNames(players: Array<{ id: string; username: string }>): Promise<Map<string, string>> {
  const names = new Map(players.map(p => [p.id, p.username]));
  if (!players.length) return names;
  const { data } = await supabaseAdmin.from("accounts")
    .select("id, display_name").in("id", players.map(p => p.id));
  for (const a of data ?? []) if (a.display_name) names.set(a.id, a.display_name);
  return names;
}

async function draftDisplayName(p: { id: string; username: string }): Promise<string> {
  return (await draftDisplayNames([p])).get(p.id)!;
}

async function getCaptain(teamNum: number): Promise<{ discordId: string | null; name: string } | null> {
  const team = await getTeamByPosition(teamNum, "id");
  if (!team) return null;
  const { data: cap } = await supabaseAdmin.from("players")
    .select("id, discord_id, username").eq("team_id", team.id).eq("is_captain", true).single();
  return cap ? { discordId: cap.discord_id ?? null, name: await draftDisplayName(cap) } : null;
}

// ─── Exported core execution functions (no admin check, used from web admin too) ─

/**
 * Opens or closes the draft channel to the shared event role. @everyone is denied
 * view on that channel, so granting the role view makes participants — and only
 * participants — able to watch the draft while it runs.
 *
 * Every path that ends a draft has to close it again: the overwrite lives in
 * Discord, not in league_settings, so one missed close leaves the channel open to
 * whoever holds the role next, which since the role went league-wide is the entire
 * following roster. Closing is idempotent, so over-calling it is free.
 *
 * Returns a reason on failure instead of only logging — the permission change *is*
 * the feature here, and a silent 403 means a draft nobody can see.
 */
export async function setDraftChannelVisibility(
  open: boolean,
): Promise<{ ok: boolean; reason?: string }> {
  // A stale pick-message ID is the one failure the edit fallback can't catch:
  // the PATCH succeeds and rewrites a message in the previous draft's history.
  // Closing the channel is the one thing every ending path already does, so the
  // ID is dropped here rather than at seven separate call sites.
  if (!open) await rememberPickMessage(null);

  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("draft_channel_id").single();
  const channelId = settings?.draft_channel_id as string | null;
  if (!channelId) return { ok: false, reason: "No draft channel is set (`/admin setdraftchannel`)." };

  if (open) {
    const role = await resolveTournamentRole({ create: true });
    if (!role)
      return { ok: false, reason: "Couldn't resolve the event role — check `/admin settournamentid`." };
    const res = await setChannelRoleView(channelId, role.id, true);
    return res.ok ? { ok: true } : { ok: false, reason: res.message };
  }

  // Close over every ID that counts as the event role, not just the one resolving
  // right now: relinking with /admin settournamentid mid-draft would otherwise
  // leave the role the channel was actually opened to open forever.
  const roleIds = await tournamentRoleIdsToStrip();
  if (!roleIds.length)
    return { ok: false, reason: "Couldn't resolve the event role — check `/admin settournamentid`." };
  const results = await Promise.all(roleIds.map(id => setChannelRoleView(channelId, id, false)));
  const failed = results.find(r => !r.ok);
  return failed ? { ok: false, reason: failed.message } : { ok: true };
}

// Both formation paths cut the pool to the first numTeams × teamSize by sign-up
// time; without this the cut player is simply never told. The explanation is
// baked into text at write time rather than rendered on read, because by the
// time they next open the dashboard league_settings has reset team_size and
// num_teams to the league defaults and the numbers no longer reconstruct.
//
// draft_not_selected_reason gets its own statements and is never folded into the
// blanket roster updates: pre-migration, PostgREST rejects a whole statement
// that names an unknown column, which would stop team_id from being cleared.
async function notifyPoolCutoff(
  enteredAll: Array<{ id: string; discord_id: string | null }>,
  enteredIds: string[],
  teamSize: number,
  numTeams: number,
  isTournament: boolean,
) {
  await supabaseAdmin.from("players").update({ draft_not_selected_reason: null }).in("id", enteredIds);

  const spots = numTeams * teamSize;
  const cut = enteredAll.slice(spots);
  if (!cut.length) return;

  const event = isTournament ? "tournament" : "season";
  const tail = "Spots go to the earliest sign-ups, not the highest ranks, and yours came in after the last one was taken.";
  const reason = numTeams < Math.floor(enteredAll.length / teamSize)
    ? `${enteredAll.length} players entered the pool, but this ${event} was capped at ${numTeams} teams of ${teamSize} — ${spots} spots. ${tail}`
    : `${enteredAll.length} players entered the pool, which fills ${numTeams} teams of ${teamSize} (${spots} spots) with ${cut.length} left over. ${tail}`;

  await supabaseAdmin
    .from("players")
    .update({ draft_not_selected_reason: reason })
    .in("id", cut.map(p => p.id));

  // No testTournament flag: these are the event's own sign-ups, so a test event's
  // cut list is made of its own participants and goes to them.
  await pushToDiscordIds(cut.map(p => p.discord_id).filter((id): id is string => !!id), {
    title: "Not Selected",
    body: reason,
    url: "/dashboard",
    tag: "draft-not-selected",
  });
}

export async function execStartDraft(maxTeams?: number | "max" | null): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin.from("league_settings").select("*").single();
  if (!settings?.draft_channel_id)
    return { ok: false, message: "Set a draft channel first with `/admin setdraftchannel`." };
  if (settings.draft_active)
    return { ok: false, message: "❌ A draft is already in progress. End it from League Controls on the admin dashboard first." };
  if (settings.season_active)
    return { ok: false, message: "❌ A season is currently active. End the season before starting a new draft." };

  const teamSize = normalizeTeamSize(settings.team_size);
  // A 1v1 team is its own captain, so there is nothing to pick. The form blocks
  // this, but a cron tick or a direct /admin call can still land here.
  if (teamSize === 1)
    return { ok: false, message: "❌ 1v1 has no draft — use auto-balance to form teams." };

  const enteredAll = await fetchAllRows((from, to) =>
    supabaseAdmin
      .from("players")
      .select("id, username, discord_id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, peak_1v1, current_1v1, draft_entered_at")
      .eq("status", "approved")
      .eq("draft_entered", true)
      .order("draft_entered_at", { ascending: true, nullsFirst: false })
      .order("id")
      .range(from, to)
  );

  if (!enteredAll.length) return { ok: false, message: "No players have entered the draft." };

  // Validate pre-created team slots (identified by slot_number, not current name)
  const { data: allPreTeams } = await supabaseAdmin
    .from("teams").select("id, name, discord_role_id, slot_number").not("slot_number", "is", null).order("slot_number");
  const numberedTeams = (allPreTeams ?? [])
    .filter((t): t is typeof t & { slot_number: number } => typeof t.slot_number === "number")
    .map(t => ({ ...t, num: t.slot_number }))
    .sort((a, b) => a.num - b.num);

  // numTeams resolution — always based on the player pool, never the pre-created
  // slot count: slots are validated separately below and surface an explicit
  // "add more slots" error instead of silently shrinking the team count.
  //  • a positive number caps the team count (admin-specified max),
  //  • "max" builds as many teams as the pool supports (teamSize players per team),
  //  • null/undefined (cron/tournament) respects the configured num_teams, else max.
  const feasibleByPlayers = Math.floor(enteredAll.length / teamSize);
  const storedNum = (settings?.num_teams as number | null) ?? 0;
  const numTeams: number =
    typeof maxTeams === "number" && maxTeams > 0 ? Math.min(maxTeams, feasibleByPlayers)
    : maxTeams === "max"                         ? feasibleByPlayers
    : storedNum > 0                              ? Math.min(storedNum, feasibleByPlayers)
    :                                              feasibleByPlayers;
  if (numTeams < 2)
    return { ok: false, message: `Not enough players to form teams (need at least ${teamSize * 2} in the pool).` };

  if (numberedTeams.length < numTeams)
    return { ok: false, message: `Need ${numTeams} team slots but only ${numberedTeams.length} exist. Add them in the admin panel first.` };

  // Apply cutoff: first numTeams × teamSize by sign-up time
  const entered = enteredAll.slice(0, numTeams * teamSize);
  if (entered.length < numTeams)
    return { ok: false, message: `Need at least ${numTeams} players in the draft pool (have ${entered.length} after cutoff, need ${numTeams}).` };

  // Mark only cutoff players as active; clear any previous active flags first
  await supabaseAdmin.from("players").update({ in_active_draft: false }).eq("status", "approved");
  await supabaseAdmin.from("players").update({ in_active_draft: true }).in("id", entered.map(p => p.id));

  const teamsToUse = numberedTeams.slice(0, numTeams);
  const missingRoleIds = teamsToUse.filter(t => !t.discord_role_id).map(t => `Team ${t.num}`);
  if (missingRoleIds.length > 0)
    return { ok: false, message: `Missing Discord role IDs for: ${missingRoleIds.join(", ")}. Set them in the Team Slots section of the admin panel.` };

  const sorted = [...entered].sort((a, b) => rulesRatingFromRow(b) - rulesRatingFromRow(a));
  const drafted = numTeams * teamSize;
  // Against the whole pool, not `entered`: that is already cut to `drafted`.
  const undrafted = enteredAll.length - drafted;
  const pickRounds = teamSize - 1;

  // ── Phase 1: all database writes ─────────────────────────────────────────
  // Do this before any Discord calls so a slow/rate-limited Discord API
  // can't prevent draft_active from being set.

  // Pick order is set here, by which team number a captain lands on —
  // getTeamNumberForPick is pure snake math and never changes. See draft-order.ts.
  const captainTeams = captainSeatOrder(teamsToUse, pickRounds);

  // Build captain assignments before any awaits
  const captainNames = await draftDisplayNames(sorted.slice(0, numTeams));
  const captainSeats: CaptainSeat[] = [];
  const captains: Array<{ discordId: string | null; teamRoleId?: string }> = [];
  for (let i = 0; i < numTeams; i++) {
    captainSeats.push({ teamNum: captainTeams[i].num, name: captainNames.get(sorted[i].id)!, roleId: captainTeams[i].discord_role_id });
    captains.push({ discordId: sorted[i].discord_id ?? null, teamRoleId: captainTeams[i].discord_role_id ?? undefined });
  }

  // The roster wipe must land before captains are seated. Batched with them, it
  // raced their writes and un-seated whichever captains it landed after, which
  // put them back in the pool to be drafted by another team.
  const { error: wipeError } = await supabaseAdmin.from("players")
    .update({ team_id: null, is_captain: false }).eq("status", "approved");
  if (wipeError) return { ok: false, message: `❌ DB error clearing rosters: ${wipeError.message}` };

  await Promise.all([
    supabaseAdmin.from("matches").delete().not("id", "is", null),
    // credits column kept in DB but unused in snake draft
    ...teamsToUse.map(t =>
      supabaseAdmin.from("teams").update({ wins: 0, losses: 0, name: `Team ${t.num}`, logo_url: null, is_disqualified: false, disqualified_at: null }).eq("id", t.id)
    ),
    ...sorted.slice(0, numTeams).map((captain, i) =>
      supabaseAdmin.from("players")
        .update({ team_id: captainTeams[i].id, is_captain: true, updated_at: new Date().toISOString() })
        .eq("id", captain.id)
    ),
  ]);
  await resetDraftRounds(sorted.slice(0, numTeams).map(c => c.id));

  const { data: activateRows, error: activateError } = await supabaseAdmin
    .from("league_settings").update({
      draft_active: true, current_pick: 0,
      // draft_open is the season's sign-up switch, which a tournament's draft leaves alone.
      ...(settings.active_tournament_id ? {} : { draft_open: false }),
      draft_phase: "picking", num_teams: numTeams,
      // First pick gets an extra 2 minutes on top of the usual 45s so everyone
      // has time to get to the draft channel before the clock is really live.
      pick_deadline: new Date(Date.now() + (45 + 120) * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    }).not("id", "is", null).select("id, draft_active");

  if (activateError)
    return { ok: false, message: `❌ DB error activating draft: ${activateError.message}` };
  if (!activateRows?.length)
    return { ok: false, message: "❌ draft_active write matched 0 rows — check league_settings table (may be empty or id is null)." };

  // Past the point of no return, and before the Discord phase: the two early
  // returns above mean an admin can reach the cutoff, fail, fix it and retry,
  // and a notice sent any earlier would go out twice for one draft.
  await notifyPoolCutoff(enteredAll, entered.map(p => p.id), teamSize, numTeams, !!settings.active_tournament_id);

  // ── Phase 2: Discord (best-effort, won't block draft if slow) ────────────

  await deleteMatchChannels();

  // Strip old roles from all real players
  const { data: allPlayers } = await supabaseAdmin
    .from("players").select("discord_id").eq("status", "approved").not("discord_id", "is", null);
  const realDiscordIds = (allPlayers ?? [])
    .map(p => p.discord_id as string)
    .filter(id => id && !id.startsWith("test_"));

  const guildRoles = await getGuildRoles();
  const roleIdsToStrip = [
    ...guildRoles.filter(r => r.name === "Drafted" || r.name === "Captain").map(r => r.id),
    ...teamsToUse.map(t => t.discord_role_id).filter(Boolean) as string[],
  ];
  await stripRoleIdsFromMembers(realDiscordIds, roleIdsToStrip);

  // Rename team roles and assign captain roles in parallel
  const roleMap = await ensureRoles(["Drafted", "Captain"]);
  // Captains are seated here rather than by execSyncRoles, so the shared role
  // has to be granted here too or they'd go without it until the next sync.
  const tournamentRole = await resolveTournamentRole({ create: true });
  await Promise.all([
    ...teamsToUse.filter(t => t.discord_role_id).map(t =>
      editRole(t.discord_role_id!, { name: `Team ${t.num}` })
    ),
    ...captains.map(({ discordId, teamRoleId }) => {
      if (!discordId) return Promise.resolve();
      return Promise.all([
        roleMap["Drafted"] ? addRoleById(discordId, roleMap["Drafted"]) : Promise.resolve(),
        teamRoleId        ? addRoleById(discordId, teamRoleId)          : Promise.resolve(),
        roleMap["Captain"] ? addRoleById(discordId, roleMap["Captain"]) : Promise.resolve(),
        tournamentRole    ? addRoleById(discordId, tournamentRole.id)   : Promise.resolve(),
        removeRole(discordId, "EnteredDraft"),
      ]);
    }),
  ]);

  const draftName = draftLabel(teamSize);
  const firstTeamNum = getTeamNumberForPick(0, numTeams);
  const firstCaptain = await getCaptain(firstTeamNum);

  // Before the messages, not after: Discord drops the notification for a mention
  // in a channel the member can't see yet, and the second of these carries the
  // first captain's on-the-clock ping.
  const opened = await setDraftChannelVisibility(true);

  const startPost = draftStartPost(
    { teamSize, numTeams, entered: enteredAll.length, undrafted, captains: captainSeats },
    tournamentRole?.id ?? null,
  );
  await sendChannelMessage(settings.draft_channel_id, startPost.content, startPost.embeds, startPost.allowed_mentions);
  const clock = onTheClockPost(firstTeamNum, firstCaptain);
  const firstMessage = await sendChannelMessage(settings.draft_channel_id, clock.content, clock.embeds, clock.allowed_mentions);
  await rememberPickMessage(firstMessage);

  return {
    ok: true,
    message: `${draftName} started! Check <#${settings.draft_channel_id}>.`
      + (opened.ok ? "" : `\n⚠️ Couldn't open the draft channel to participants — ${opened.reason}`),
  };
}

/**
 * Auto-balance the draft pool into even teams by Rank Value (snake distribution),
 * with no live draft. Mirrors execStartDraft's DB-then-Discord ordering.
 */
export async function execAutoBalanceTeams(maxTeams?: number | "max" | null): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin.from("league_settings").select("*").single();
  if (settings.draft_active)
    return { ok: false, message: "❌ A draft is in progress. End it before auto-balancing." };
  if (settings.season_active)
    return { ok: false, message: "❌ A season is active. End it before forming new teams." };

  const teamSize = normalizeTeamSize(settings.team_size);

  const enteredAll = await fetchAllRows((from, to) =>
    supabaseAdmin
      .from("players")
      .select("id, username, discord_id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, peak_1v1, current_1v1, draft_entered_at")
      .eq("status", "approved")
      .eq("draft_entered", true)
      .order("draft_entered_at", { ascending: true, nullsFirst: false })
      .order("id")
      .range(from, to)
  );

  if (!enteredAll.length) return { ok: false, message: "No players have entered the pool." };

  // Validate pre-created team slots + role IDs (same checks as the snake draft)
  const { data: allPreTeams } = await supabaseAdmin
    .from("teams").select("id, name, discord_role_id, slot_number").not("slot_number", "is", null).order("slot_number");
  const numberedTeams = (allPreTeams ?? [])
    .filter((t): t is typeof t & { slot_number: number } => typeof t.slot_number === "number")
    .map(t => ({ ...t, num: t.slot_number }))
    .sort((a, b) => a.num - b.num);

  // numTeams resolution — always based on the player pool, never the pre-created
  // slot count: slots are validated separately below and surface an explicit
  // "add more slots" error instead of silently shrinking the team count.
  //  • a positive number caps the team count (admin-specified max),
  //  • "max" builds as many teams as the pool supports (teamSize players per team),
  //  • null/undefined (cron/tournament) respects the configured num_teams, else max.
  const feasibleByPlayers = Math.floor(enteredAll.length / teamSize);
  const storedNum = (settings?.num_teams as number | null) ?? 0;
  const numTeams: number =
    typeof maxTeams === "number" && maxTeams > 0 ? Math.min(maxTeams, feasibleByPlayers)
    : maxTeams === "max"                         ? feasibleByPlayers
    : storedNum > 0                              ? Math.min(storedNum, feasibleByPlayers)
    :                                              feasibleByPlayers;
  if (numTeams < 2)
    return { ok: false, message: `Not enough players to form teams (need at least ${teamSize * 2} in the pool).` };

  if (numberedTeams.length < numTeams)
    return { ok: false, message: `Need ${numTeams} team slots but only ${numberedTeams.length} exist.` };

  const entered = enteredAll.slice(0, numTeams * teamSize);
  if (entered.length < numTeams * teamSize)
    return { ok: false, message: `Need ${numTeams * teamSize} players to fill ${numTeams} teams (have ${entered.length}).` };

  const teamsToUse = numberedTeams.slice(0, numTeams);
  // 1v1 doesn't use the per-slot roles at all — everyone shares one role.
  const missingRoleIds = teamSize === 1 ? [] : teamsToUse.filter(t => !t.discord_role_id).map(t => `Team ${t.num}`);
  if (missingRoleIds.length > 0)
    return { ok: false, message: `Missing Discord role IDs for: ${missingRoleIds.join(", ")}.` };

  const rvById = new Map<string, number>(entered.map(p => [p.id, playerRating(p)]));

  // Random shuffle into groups, then 10000 greedy single-swap iterations.
  // Each iteration proposes swapping one player between two random teams and
  // keeps it only if it lowers the variance of team ratings — using
  // initialTeamRating (the same power-mean + carry-gap formula the predictor
  // scores matches with) rather than a raw average, so teams come out equal
  // in the eyes of the win-probability model, not just in average player rating.
  //
  // At teamSize 1 a swap only permutes which player sits in which slot, so the
  // spread of team ratings is fixed and the loop has nothing to find.
  const shuffled = [...entered].sort(() => Math.random() - 0.5);
  const teamPlayerIds: string[][] = Array.from({ length: numTeams }, (_, i) =>
    shuffled.slice(i * teamSize, (i + 1) * teamSize).map(p => p.id)
  );
  const teamRatingOf = (ids: string[]) => initialTeamRating(ids.map(id => rvById.get(id)!));
  const teamRatings = teamPlayerIds.map(teamRatingOf);
  let sumRatings = teamRatings.reduce((s, r) => s + r, 0);
  let sumSqRatings = teamRatings.reduce((s, r) => s + r * r, 0);

  for (let iter = 0; teamSize > 1 && iter < 10000; iter++) {
    const gi = Math.floor(Math.random() * numTeams);
    let gj = Math.floor(Math.random() * numTeams);
    while (gj === gi) gj = Math.floor(Math.random() * numTeams);

    const pi = Math.floor(Math.random() * teamSize);
    const pj = Math.floor(Math.random() * teamSize);

    const idA = teamPlayerIds[gi][pi];
    const idB = teamPlayerIds[gj][pj];

    const candidateI = [...teamPlayerIds[gi]];
    const candidateJ = [...teamPlayerIds[gj]];
    candidateI[pi] = idB;
    candidateJ[pj] = idA;
    const newRatingI = teamRatingOf(candidateI);
    const newRatingJ = teamRatingOf(candidateJ);

    // initialTeamRating is nonlinear, so the grand total isn't invariant across
    // a swap the way a raw sum would be — track sum/sumSq across all teams
    // directly instead of assuming the total stays constant.
    const newSumRatings = sumRatings - teamRatings[gi] - teamRatings[gj] + newRatingI + newRatingJ;
    const newSumSqRatings = sumSqRatings - teamRatings[gi] ** 2 - teamRatings[gj] ** 2 + newRatingI ** 2 + newRatingJ ** 2;

    if (newSumSqRatings - newSumRatings ** 2 / numTeams < sumSqRatings - sumRatings ** 2 / numTeams) {
      teamPlayerIds[gi][pi] = idB;
      teamPlayerIds[gj][pj] = idA;
      teamRatings[gi] = newRatingI;
      teamRatings[gj] = newRatingJ;
      sumRatings = newSumRatings;
      sumSqRatings = newSumSqRatings;
    }
  }

  // Captain = highest-RV player per team (recomputed after swaps may have
  // changed the ordering within each team's list).
  const captainRvById = new Map<string, number>(entered.map(p => [p.id, rulesRatingFromRow(p)]));
  const captainIds = teamPlayerIds
    .filter(ids => ids.length >= teamSize)
    .map(ids => ids.reduce((best, id) => (captainRvById.get(id) ?? 0) > (captainRvById.get(best) ?? 0) ? id : best))
    .filter(Boolean);

  // ── Phase 1: DB writes ───────────────────────────────────────────────────
  await supabaseAdmin.from("players").update({ in_active_draft: false }).eq("status", "approved");
  await supabaseAdmin.from("players").update({ team_id: null, is_captain: false }).eq("status", "approved");
  await supabaseAdmin.from("matches").delete().not("id", "is", null);

  await Promise.all([
    ...teamsToUse.map(t =>
      supabaseAdmin.from("teams").update({ wins: 0, losses: 0, name: `Team ${t.num}`, logo_url: null, is_disqualified: false, disqualified_at: null }).eq("id", t.id)
    ),
    ...teamsToUse.map((t, i) =>
      teamPlayerIds[i].length
        ? supabaseAdmin.from("players")
            .update({ team_id: t.id, in_active_draft: true, updated_at: new Date().toISOString() })
            .in("id", teamPlayerIds[i])
        : Promise.resolve()
    ),
  ]);
  if (captainIds.length)
    await supabaseAdmin.from("players").update({ is_captain: true }).in("id", captainIds);
  // Auto-balance has no pick rounds, so only its captains get one.
  await resetDraftRounds(captainIds);

  await Promise.all(teamsToUse.map(t => syncSoloTeamIdentity(t.id, teamSize)));

  await supabaseAdmin.from("league_settings").update({
    ...(settings.active_tournament_id ? {} : { draft_open: false }),
    draft_active: false, draft_phase: null,
    num_teams: numTeams, updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  await notifyPoolCutoff(enteredAll, entered.map(p => p.id), teamSize, numTeams, !!settings.active_tournament_id);

  // ── Phase 2: Discord roles (best-effort) ─────────────────────────────────
  await deleteMatchChannels();
  await execSyncRoles();

  return { ok: true, message: `Auto-balanced ${entered.length} players into ${numTeams} teams.` };
}

/**
 * Finalize team sign-ups: drop pending invites, disband teams under the minimum,
 * keep the earliest-formed teams up to the limit, and map them onto the team-slot pool.
 */
export async function execFinalizeTeamSignups(): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("active_tournament_id, num_teams, team_size, season_active, season_format")
    .single();
  if (settings?.season_active) return { ok: false, message: "❌ Season already active." };
  const tid = settings?.active_tournament_id as string | null | undefined;
  if (!tid) return { ok: false, message: "❌ No active tournament." };
  const testTournament = await isTestTournament(tid);
  const teamLimit: number = settings?.num_teams ?? 0;
  const teamSize = normalizeTeamSize(settings?.team_size);
  const format = settings?.season_format as { preset?: string } | null;
  const minTeams = PRESET_MIN_TEAMS[format?.preset ?? ""] ?? 4;

  const { data: signups } = await supabaseAdmin
    .from("team_signups")
    .select("id, name, creator_player_id, formed_at, created_at, team_signup_members(player_id, status)")
    .eq("tournament_id", tid);

  const signupIds = (signups ?? []).map((s) => s.id);
  if (signupIds.length)
    await supabaseAdmin.from("team_signup_members").delete().in("team_signup_id", signupIds).eq("status", "invited");

  const signupTeams = (signups ?? []).map((s) => {
    const accepted = (s.team_signup_members as { player_id: string; status: string }[])
      .filter((m) => m.status === "accepted");
    return {
      name: s.name,
      creator: s.creator_player_id as string,
      formed_at: s.formed_at as string | null,
      created_at: s.created_at as string,
      memberIds: accepted.map((m) => m.player_id),
    };
  });

  // Valid = a full roster accepted; ordered by when they first reached the minimum (then creation).
  const valid = signupTeams
    .filter((t) => t.memberIds.length >= teamSize)
    .sort((a, b) => {
      const fa = a.formed_at ? new Date(a.formed_at).getTime() : Infinity;
      const fb = b.formed_at ? new Date(b.formed_at).getTime() : Infinity;
      if (fa !== fb) return fa - fb;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

  // Teams that never reached the roster minimum — never entered, regardless of
  // whether the tournament as a whole proceeds or gets cancelled below.
  const tooFew = signupTeams.filter((t) => t.memberIds.length > 0 && t.memberIds.length < teamSize);
  if (tooFew.length) {
    const tooFewPlayerIds = tooFew.flatMap((t) => t.memberIds);
    await supabaseAdmin.from("players").update({ team_signup_too_few_players: true }).in("id", tooFewPlayerIds);
    const { data: tooFewPlayers } = await supabaseAdmin
      .from("players").select("discord_id").in("id", tooFewPlayerIds);
    pushToDiscordIds((tooFewPlayers ?? []).map((p) => p.discord_id as string).filter(Boolean), {
      title: "Team Incomplete",
      body: `Your team didn't reach the ${teamSize}-player minimum by the sign-up deadline, so it wasn't entered.`,
      url: "/dashboard",
      tag: "team-signup-too-few",
      testTournament,
    }).catch(() => {});
  }

  const { data: allPreTeams } = await supabaseAdmin
    .from("teams").select("id, discord_role_id, slot_number").not("slot_number", "is", null).order("slot_number");
  const numberedTeams = (allPreTeams ?? [])
    .filter((t): t is typeof t & { slot_number: number } => typeof t.slot_number === "number")
    .sort((a, b) => a.slot_number - b.slot_number);

  const capacity = teamLimit > 0 ? Math.min(teamLimit, numberedTeams.length) : numberedTeams.length;
  const kept = valid.slice(0, capacity);

  // Not enough valid teams to actually run the format: cancel outright instead of
  // leaving the tournament to sit here forever (season start would just keep
  // silently failing the numTeams < min check every cron tick otherwise).
  if (kept.length < minTeams) {
    const allAcceptedPlayerIds = Array.from(new Set(signupTeams.flatMap((t) => t.memberIds)));

    await supabaseAdmin.from("tournaments").update({
      status: "cancelled",
      summary: { cancellationReason: `Not enough teams signed up (${kept.length} of ${minTeams} required).` },
      updated_at: new Date().toISOString(),
    }).eq("id", tid);
    await supabaseAdmin.from("team_signups").delete().eq("tournament_id", tid);
    await restoreSeasonPool();
    await supabaseAdmin.from("league_settings")
      .update({ active_tournament_id: null, team_size: DEFAULT_TEAM_SIZE, updated_at: new Date().toISOString() })
      .not("id", "is", null);

    const message = `Only ${kept.length} valid team(s) signed up (need ${minTeams}+). Tournament cancelled.`;
    pushToAdmins({
      title: "Tournament Cancelled — Not Enough Teams",
      body: message,
      url: "/dashboard/admin",
      tag: "tournament-cancelled-admin",
      testTournament,
    }).catch(() => {});

    if (allAcceptedPlayerIds.length) {
      const { data: notifyPlayers } = await supabaseAdmin
        .from("players").select("discord_id").in("id", allAcceptedPlayerIds);
      pushToDiscordIds((notifyPlayers ?? []).map((p) => p.discord_id as string).filter(Boolean), {
        title: "Tournament Cancelled",
        body: "Not enough teams signed up in time, so the tournament has been cancelled.",
        url: "/dashboard",
        tag: "tournament-cancelled",
        testTournament,
      }).catch(() => {});
    }

    return { ok: true, message: `⚠️ ${message}` };
  }

  const teamsToUse = numberedTeams.slice(0, kept.length);

  // Valid teams that reached 3+ members but missed the capacity cutoff — tell them
  // now (push) and leave a one-time notice for next dashboard load (in case they
  // miss the push).
  const cut = valid.slice(capacity);
  if (cut.length) {
    const cutPlayerIds = cut.flatMap((t) => t.memberIds);
    await supabaseAdmin.from("players").update({ team_signup_not_selected: true }).in("id", cutPlayerIds);
    const { data: cutPlayers } = await supabaseAdmin
      .from("players").select("discord_id").in("id", cutPlayerIds);
    pushToDiscordIds((cutPlayers ?? []).map((p) => p.discord_id as string).filter(Boolean), {
      title: "Not Selected",
      body: "Your team signed up in time but didn't make the cutoff for this tournament.",
      url: "/dashboard",
      tag: "team-signup-cut",
      testTournament,
    }).catch(() => {});
  }

  // ── DB writes ──
  await supabaseAdmin.from("players").update({ team_id: null, is_captain: false, in_active_draft: false }).eq("status", "approved");
  await supabaseAdmin.from("matches").delete().not("id", "is", null);
  await Promise.all([
    ...teamsToUse.map((t, i) =>
      // logo_url is cleared like the other two formation paths do: a sign-up
      // carries no logo, so anything on the slot belongs to a previous event's
      // roster — after a 1v1 that's some player's Discord avatar.
      supabaseAdmin.from("teams").update({ wins: 0, losses: 0, name: kept[i].name, logo_url: null, is_disqualified: false, disqualified_at: null }).eq("id", t.id)
    ),
    ...teamsToUse.map((t, i) =>
      supabaseAdmin.from("players")
        .update({ team_id: t.id, in_active_draft: true, updated_at: new Date().toISOString() })
        .in("id", kept[i].memberIds)
    ),
  ]);
  await Promise.all(
    teamsToUse.map((t, i) =>
      supabaseAdmin.from("players").update({ is_captain: true }).eq("id", kept[i].creator)
    )
  );

  await Promise.all(teamsToUse.map(t => syncSoloTeamIdentity(t.id, teamSize)));

  await supabaseAdmin.from("league_settings")
    .update({ num_teams: kept.length, updated_at: new Date().toISOString() })
    .not("id", "is", null);

  // Sign-up records are no longer needed once rosters are committed.
  await supabaseAdmin.from("team_signups").delete().eq("tournament_id", tid);

  // ── Discord ──
  await deleteMatchChannels();
  await execSyncRoles();
  // At 1v1 the slot roles go unused and the team names are player names — there
  // is nothing to rename them after.
  if (teamSize > 1) {
    const { data: renameTeams } = await supabaseAdmin
      .from("teams").select("name, discord_role_id").not("discord_role_id", "is", null);
    for (const t of renameTeams ?? []) await editRole(t.discord_role_id!, { name: t.name });
  }

  return { ok: true, message: `Finalized ${kept.length} team(s) from sign-ups.` };
}

export async function execEndDraft(): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("draft_active").single();
  if (!settings?.draft_active)
    return { ok: false, message: "❌ No draft is currently active." };
  await Promise.all([
    supabaseAdmin.from("league_settings").update({
      draft_active: false, draft_phase: null,
      pick_deadline: null, updated_at: new Date().toISOString(),
    }).not("id", "is", null),
    supabaseAdmin.from("players").update({ in_active_draft: false }).eq("status", "approved"),
  ]);
  const closed = await setDraftChannelVisibility(false);
  return {
    ok: true,
    message: "🔒 **Draft has ended.** Rosters are now locked."
      + (closed.ok ? "" : `\n⚠️ Couldn't hide the draft channel again — ${closed.reason}`),
  };
}

type PickSettings = {
  num_teams: number;
  team_size: number;
  current_pick: number;
  draft_channel_id: string | null;
  // `undefined` means the column isn't there yet, which is how this degrades to
  // posting a separate message per pick until the migration is run.
  draft_pick_message_id?: string | null;
};

/**
 * Points league_settings at the message the current pick is being announced in,
 * so the next pick can edit it instead of posting under it.
 *
 * Best-effort on purpose: the column arrives in a hand-run migration, so until
 * that lands every write here 400s and the draft has to carry on regardless.
 */
async function rememberPickMessage(messageId: string | null): Promise<void> {
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ draft_pick_message_id: messageId }).not("id", "is", null);
  if (error) console.error("[rememberPickMessage]", error.message);
}

// players.draft_round is what fantasy tiers read (docs/fantasy-rl.md §3). Its
// writes are separate updates whose errors are ignored, so a deploy that lands
// before scripts/draft-round-migration.sql can't lose a pick or a draft start.
// Every player is cleared, not just the entered ones, or a free agent drafted
// last season would keep that season's round.
async function resetDraftRounds(captainIds: string[]): Promise<void> {
  const { error } = await supabaseAdmin.from("players").update({ draft_round: null }).not("draft_round", "is", null);
  if (error) return;
  if (captainIds.length)
    await supabaseAdmin.from("players").update({ draft_round: CAPTAIN_DRAFT_ROUND }).in("id", captainIds);
}

async function recordDraftRound(playerId: string, round: number): Promise<void> {
  await supabaseAdmin.from("players").update({ draft_round: round }).eq("id", playerId);
}

async function completePick(s: PickSettings, teamId: string, playerId: string, viaAutoPick = false): Promise<{ ok: boolean; message: string }> {
  const teamSize = normalizeTeamSize(s.team_size);
  const totalPicks = totalDraftPicks(s.num_teams, teamSize);

  const [{ data: player }, { data: team }, { data: captain }] = await Promise.all([
    supabaseAdmin.from("players").select("id, username, discord_id").eq("id", playerId).single(),
    supabaseAdmin.from("teams").select("id, name, discord_role_id").eq("id", teamId).single(),
    supabaseAdmin.from("players").select("id, username").eq("team_id", teamId).eq("is_captain", true).maybeSingle(),
  ]);
  if (!player || !team) return { ok: false, message: "❌ Could not find player or team." };
  const names = await draftDisplayNames(captain ? [player, captain] : [player]);
  const playerName = names.get(player.id)!;

  await supabaseAdmin.from("players").update({ team_id: team.id, updated_at: new Date().toISOString() }).eq("id", player.id);
  await recordDraftRound(player.id, draftRoundForPick(s.current_pick, s.num_teams));

  if (player.discord_id) {
    const roleMap = await ensureRoles(["Drafted"]);
    if (roleMap["Drafted"]) await addRoleById(player.discord_id, roleMap["Drafted"]);
    if (team.discord_role_id) await addRoleById(player.discord_id, team.discord_role_id);
    else await addRole(player.discord_id, team.name);
    // Picked players join the event here, not via execSyncRoles.
    const tournamentRole = await resolveTournamentRole({ create: true });
    if (tournamentRole) await addRoleById(player.discord_id, tournamentRole.id);
    await removeRole(player.discord_id, "EnteredDraft");
  }

  const newPick = s.current_pick + 1;
  const isDone = newPick >= totalPicks;

  // Present-but-null means the column exists and nothing is stored yet; absent
  // means the migration hasn't run.
  const tracksPickMessage = s.draft_pick_message_id !== undefined;

  await supabaseAdmin.from("league_settings").update({
    draft_phase: isDone ? null : "picking",
    current_pick: newPick,
    pick_deadline: isDone ? null : new Date(Date.now() + 45 * 1000).toISOString(),
    // Released in the same write that advances the pick, so a racing autopick
    // that reads afterwards finds no message to edit and posts its own instead
    // of overwriting this one's announcement.
    ...(tracksPickMessage ? { draft_pick_message_id: null } : {}),
    ...(isDone ? { draft_active: false } : {}),
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  if (s.draft_channel_id) {
    const result = pickEmbed({
      teamName: team.name, captainName: captain ? names.get(captain.id) : null, playerName,
      pickNumber: newPick, totalPicks, auto: viaAutoPick,
    });

    // The on-the-clock message becomes the result. If it's gone — deleted by
    // hand, or never recorded — post the result instead, so the channel is never
    // left without an announcement.
    const edited = s.draft_pick_message_id
      ? await editChannelMessage(s.draft_channel_id, s.draft_pick_message_id, "", [result])
      : false;
    if (!edited) await sendChannelMessage(s.draft_channel_id, "", [result]);

    if (isDone) {
      await sendChannelMessage(s.draft_channel_id, "", [
        draftCompleteEmbed({ teamSize, numTeams: s.num_teams, totalPicks }),
      ]);
      await setDraftChannelVisibility(false);
    } else {
      const nextTeamNum = getTeamNumberForPick(newPick, s.num_teams);
      const clock = onTheClockPost(nextTeamNum, await getCaptain(nextTeamNum));
      const posted = await sendChannelMessage(s.draft_channel_id, clock.content, clock.embeds, clock.allowed_mentions);
      await rememberPickMessage(posted);
    }
  }

  return { ok: true, message: isDone ? "🏁 Draft complete!" : `✅ **${playerName}** → **${team.name}**` };
}

export async function execAutoPick(): Promise<{ done: boolean }> {
  const { data: settings, error: settingsErr } = await supabaseAdmin.from("league_settings").select("*").single();
  if (settingsErr) { console.error("[execAutoPick] settings read failed:", settingsErr.message); return { done: true }; }
  if (!settings?.draft_active || settings.draft_phase !== "picking") return { done: true };

  const deadline: Date | null = settings.pick_deadline ? new Date(settings.pick_deadline) : null;
  if (!deadline || new Date() < deadline) return { done: true };

  // Atomically claim this autopick by clearing the deadline only if it still matches.
  // If two callers race here (cron + client timer), only one will update a row; the
  // other gets 0 rows back and exits early, preventing duplicate messages.
  const { data: claimed } = await supabaseAdmin
    .from("league_settings")
    .update({ pick_deadline: null, updated_at: new Date().toISOString() })
    .eq("pick_deadline", settings.pick_deadline)
    .select("id");
  if (!claimed?.length) return { done: true };

  const numTeams: number = settings.num_teams;
  const teamSize = normalizeTeamSize(settings.team_size);
  const currentPick: number = settings.current_pick ?? 0;
  const channelId: string | null = settings.draft_channel_id ?? null;
  const totalPicks = totalDraftPicks(numTeams, teamSize);

  if (currentPick >= totalPicks) {
    await supabaseAdmin.from("league_settings").update({
      draft_active: false, draft_phase: null, pick_deadline: null, updated_at: new Date().toISOString(),
    }).not("id", "is", null);
    await setDraftChannelVisibility(false);
    return { done: true };
  }

  const currentTeamNum = getTeamNumberForPick(currentPick, numTeams);
  const teamRow = await getTeamByPosition(currentTeamNum, "id, name") as { id: string; name: string } | null;
  if (!teamRow) {
    console.error(`[execAutoPick] No team at position ${currentTeamNum}`);
    return { done: true };
  }

  const { data: available, error: avErr } = await supabaseAdmin.from("players")
    .select("id, username, discord_id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, peak_1v1, current_1v1")
    .eq("status", "approved").eq("in_active_draft", true).is("team_id", null);
  if (avErr) { console.error("[execAutoPick] available players query failed:", avErr.message); return { done: true }; }

  if (!available?.length) {
    await supabaseAdmin.from("league_settings").update({
      draft_active: false, draft_phase: null, pick_deadline: null, updated_at: new Date().toISOString(),
    }).not("id", "is", null);
    await setDraftChannelVisibility(false);
    return { done: true };
  }

  // No separate "ran out of time" post any more — completePick folds the reason
  // into the result it writes over the on-the-clock message. A pick that then
  // fails therefore leaves that message reading as still on the clock.
  const best = [...available].sort((a, b) => rulesRatingFromRow(b) - rulesRatingFromRow(a))[0];
  const result = await completePick(
    {
      num_teams: numTeams, team_size: teamSize, current_pick: currentPick,
      draft_channel_id: channelId,
      draft_pick_message_id: settings.draft_pick_message_id as string | null | undefined,
    },
    teamRow.id, best.id, true,
  );
  console.log("[execAutoPick] auto-pick:", result.message);
  return { done: false };
}

const PRESET_MIN_TEAMS: Record<string, number> = {
  single_elimination: 4,
  double_elimination: 4,
  group_single_elimination: 8,
  group_swiss_single_elimination: 32,
  group_swiss_double_elimination: 24,
  se_swiss_single_elimination: 32,
  de_swiss_single_elimination: 32,
};
const GROUP_PRESETS = new Set(["group_single_elimination", "group_swiss_single_elimination", "group_swiss_double_elimination"]);

/**
 * Default-schedule all scheduled matches off the active tournament's season start.
 * "Gap between rounds": every match in round R starts at season_start + (R-1) × gap,
 * replaced by the admin Scheduling panel (round_schedules table).
 */

// How far ahead of a tournament's first matches the bracket is built. Lives here
// rather than in the scheduler route because the manual regenerate path has to
// honour the same window.
export const BRACKET_PREGEN_LEAD_MS = 30 * 60 * 1000;

/**
 * Builds the bracket ahead of the start time without starting the event.
 *
 * Deliberately does none of what execStartSeason does besides the build: it does
 * not set season_active, rename team roles, lock team info, or open a single
 * channel or check-in window. That is the point — the seeding is settled and
 * visible early, while nothing reaches Discord until the event actually starts.
 *
 * Reads its own state rather than trusting a caller's: the scheduler's locals are
 * sampled before team formation runs on that same tick, so a draft that started
 * seconds ago would still look inactive and the bracket would be built from
 * captain-only rosters.
 */
export async function execPregenerateBracket(round1PlayAt?: string): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("season_format, num_teams, team_size, draft_active, season_active")
    .single();

  if (settings?.season_active) return { ok: false, message: "A season is already active." };
  if (settings?.draft_active) return { ok: false, message: "A draft is still in progress." };

  const format = settings?.season_format as { preset?: string } | null;
  if (!format?.preset) return { ok: false, message: "No season format selected." };

  const min = PRESET_MIN_TEAMS[format.preset] ?? 4;
  const numTeams: number = settings?.num_teams ?? 0;
  if (numTeams < min)
    return { ok: false, message: `${format.preset.replace(/_/g, " ")} requires at least ${min} teams (current: ${numTeams}).` };
  if (GROUP_PRESETS.has(format.preset) && numTeams > 64)
    return { ok: false, message: `Group stage formats support a maximum of 64 teams (current: ${numTeams}).` };

  // buildAndSaveBracket seeds from teams that have a rostered player, not from
  // num_teams, so an empty or half-filled pool produces a bracket of two or three
  // teams rather than failing. Counting the real rosters is what catches a window
  // that opened before teams were formed.
  const { data: rosters } = await supabaseAdmin.from("players").select("team_id").not("team_id", "is", null);
  const perTeam = new Map<string, number>();
  (rosters ?? []).forEach((r) => {
    const id = r.team_id as string;
    perTeam.set(id, (perTeam.get(id) ?? 0) + 1);
  });
  const rosteredTeams = perTeam.size;
  if (rosteredTeams < min)
    return { ok: false, message: `Only ${rosteredTeams} team${rosteredTeams === 1 ? "" : "s"} have a roster; ${min} are needed.` };

  // Every team holding exactly one player is the signature of a draft that has
  // seated its captains but not yet set draft_active — execStartDraft writes them
  // in that order, so an overlapping tick would otherwise read the pool as formed
  // and seed a bracket of captains. A real roster has someone else on it, except
  // in 1v1 where one player is the whole team.
  const teamSize = normalizeTeamSize(settings?.team_size);
  if (teamSize > 1 && Math.max(...perTeam.values()) < 2)
    return { ok: false, message: "Teams are still being formed — every team has only its captain." };

  // Moved here from execStartSeason, which now skips it on the pre-generated path:
  // it clears a previous season's past-deadline entries so the channel gate can't
  // open everything at once, and doing it now leaves the window free for the admin
  // to set this event's round times.
  await supabaseAdmin.from("round_schedules").delete().not("id", "is", null);

  // The build opens by deleting every stage match, and a deleted match can never
  // settle the bets against it — the stake is already debited. A bracket an admin
  // generated by hand before this window can carry action, because a tournament
  // match is bettable the moment its matchup seats. Refunded for the same reason
  // resetSeason does it.
  await voidAllPendingWagers();

  const bracketResult = await buildAndSaveBracket();
  if (!bracketResult.ok)
    return { ok: false, message: `Bracket generation error — ${bracketResult.error}` };

  if (round1PlayAt) await stampOpeningRoundTime(round1PlayAt);

  return { ok: true, message: `Bracket generated for ${rosteredTeams} teams.` };
}

// Gives the opening round the event's own start time, which is the only time a
// tournament match gets unless an admin schedules its rounds by hand: the round
// pin, the match pin and a captain's proposal are all driven from panels nobody
// opens for a tournament. Without it the first matches of an event show no time
// anywhere a player looks — My Team, the Schedule page, the match embed. It no
// longer has anything to do with betting: a tournament match is bettable from the
// moment its matchup seats.
//
// Deliberately writes no round_schedules row: roundPlayAt reads that table, not
// matches, so round 1's check-in window still opens at the start exactly as it
// does today. A row would instead hold the opening round's check-in until the
// stamped time, which for the first stage is the start anyway, and would show up
// in the Scheduling panel as a round an admin never set.
export async function stampOpeningRoundTime(playAt: string): Promise<void> {
  const { data: built } = await supabaseAdmin
    .from("matches").select("id, stage, round, status").not("stage", "is", null)
    .eq("status", "scheduled");
  if (!built?.length) return;

  // Scheduled rows only, which is also why the stage search runs over them: the
  // qualifier formats scaffold their downstream stages at build time, and a
  // placeholder stage that sorted ahead of the real opener would otherwise be
  // picked as the first stage and leave nothing to stamp.
  const presentStages = new Set(built.map((m) => canonicalStage(m.stage as string)));
  const firstStage = STAGE_ORDER.find((s) => presentStages.has(s));
  if (!firstStage) return;

  const ids = built
    .filter((m) => canonicalStage(m.stage as string) === firstStage && m.round === 1)
    .map((m) => m.id as string);
  if (!ids.length) return;

  await supabaseAdmin.from("matches").update({
    scheduled_at: playAt,
    admin_scheduled: true,
    schedule_accepted: true,
    schedule_admin_required: false,
    schedule_proposed_by_team_id: null,
  }).in("id", ids);
}

export async function execStartSeason(): Promise<{ ok: boolean; message: string }> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("season_format, num_teams, team_size, draft_active, season_active, active_tournament_id, is_test_season")
    .single();

  const format = settings?.season_format as { preset?: string } | null;
  const numTeams: number = settings?.num_teams ?? 0;
  const teamSize = normalizeTeamSize(settings?.team_size);

  if (!format?.preset) {
    return { ok: false, message: "❌ No season format selected. Set one in the admin panel first." };
  }

  if (settings?.draft_active)
    return { ok: false, message: "❌ A draft is still in progress. End it before starting the season." };
  if (settings?.season_active)
    return { ok: false, message: "❌ A season is already active." };

  // Fantasy drafts run between the season draft and Round 1, off a pool frozen
  // at their start, so the season waits for them. An error (no fantasy tables
  // yet) reads as no draft running.
  const { count: fantasyDrafting, error: fantasyError } = await supabaseAdmin
    .from("fantasy_leagues")
    .select("id", { count: "exact", head: true })
    .eq("status", "drafting");
  if (!fantasyError && fantasyDrafting)
    return { ok: false, message: "❌ A fantasy draft is still running. The season can start once every fantasy draft finishes." };

  const min = PRESET_MIN_TEAMS[format.preset] ?? 4;
  if (numTeams < min) {
    return { ok: false, message: `❌ **${format.preset.replace(/_/g, " ")}** requires at least **${min} teams** (current: ${numTeams}).` };
  }

  if (GROUP_PRESETS.has(format.preset) && numTeams > 64) {
    return { ok: false, message: `❌ Group stage formats support a maximum of **64 teams** (current: ${numTeams}).` };
  }

  // A bracket built ahead of the start time must not be rebuilt over:
  // buildAndSaveBracket opens by deleting every stage match, which would discard
  // any reseeding or swapping the admin did during that window. Both conditions
  // are required — the stamp alone would skip the build for an event whose
  // matches were since wiped, leaving a live season with no bracket at all.
  // Counts "scheduled" only: a pre-created downstream slot sits at "pending" and a
  // bye is inserted "completed", so neither alone proves a bracket was built.
  const preGeneratedId = settings?.active_tournament_id as string | null;
  let preGenerated = false;
  if (preGeneratedId) {
    const [{ data: tRow }, { count: existingBracketMatches }] = await Promise.all([
      supabaseAdmin.from("tournaments").select("bracket_generated_at").eq("id", preGeneratedId).maybeSingle(),
      supabaseAdmin.from("matches").select("*", { count: "exact", head: true }).not("stage", "is", null)
        .eq("status", "scheduled"),
    ]);
    preGenerated = !!tRow?.bracket_generated_at && !!existingBracketMatches;
  }

  // Clearing stale round schedules belongs with the build, not with the start:
  // it exists so the channel gate can't see a previous season's past-deadline
  // entries, and on the pre-generated path execPregenerateBracket already did it
  // 30 minutes ago. Repeating it here would delete the times the admin set during
  // that window.
  // The build below deletes every stage match, and a bet whose match row is gone
  // can never settle — the stake was debited when it was placed. Reachable with
  // real action on it: a director who generated the bracket by hand from the Season
  // tab seats its matchups, which is all betting needs, without ever stamping
  // bracket_generated_at, so the start rebuilds over it. Refunded before
  // season_active is written, so a failure here aborts outside the window where a
  // live season has no bracket.
  if (!preGenerated) {
    await supabaseAdmin.from("round_schedules").delete().not("id", "is", null);
    await voidAllPendingWagers();
  }

  await supabaseAdmin.from("league_settings")
    .update({ season_active: true, round1_manual_start_pending: true, updated_at: new Date().toISOString() })
    .not("id", "is", null);

  // Teams a format's size limit left out. The build reports them; a pre-generated
  // bracket reports them by omission, so count the teams it actually seeded
  // (completed rows included — a bye is inserted completed and still seats a team) —
  // which keeps `playing` below equal to the field either way.
  let cutTeams = 0;
  if (preGenerated) {
    const { data: seeded } = await supabaseAdmin
      .from("matches").select("home_team_id, away_team_id").not("stage", "is", null);
    const seededIds = new Set<string>();
    (seeded ?? []).forEach((m) => {
      if (m.home_team_id) seededIds.add(m.home_team_id as string);
      if (m.away_team_id) seededIds.add(m.away_team_id as string);
    });
    cutTeams = Math.max(0, numTeams - seededIds.size);
  } else {
    const bracketResult = await buildAndSaveBracket();
    if (!bracketResult.ok) {
      // Roll back season_active so the admin knows something went wrong
      await supabaseAdmin.from("league_settings")
        .update({ season_active: false, updated_at: new Date().toISOString() })
        .not("id", "is", null);
      return { ok: false, message: `❌ Season start failed: bracket generation error — ${bracketResult.error}` };
    }
    cutTeams = bracketResult.cutTeams ?? 0;
  }

  // Rename each Discord role to match the team's current name (set by captains pre-season).
  // At 1v1 the slot roles are unused and the names are players', so leave them be.
  if (teamSize > 1) {
    const { data: teamsToRename } = await supabaseAdmin
      .from("teams").select("name, discord_role_id").not("discord_role_id", "is", null);
    for (const team of teamsToRename ?? []) {
      await editRole(team.discord_role_id!, { name: team.name });
    }
  }

  // Lock all team info now that the season is live; admins can unlock individual teams later.
  await supabaseAdmin.from("teams").update({ is_locked: true }).not("id", "is", null);

  // Open channels for the opening round. openReadyMatchChannels only opens matches
  // whose teams have no earlier unplayed round, so at season start that's round 1;
  // later rounds open automatically as matches are reported (no /openround needed).
  await openReadyMatchChannels();

  // One-time start-grant (100 coins × participants) applies to every season start —
  // tournament-driven or manual — on top of the separate weekly recurring bonus that
  // manual seasons also get. Fires here so it's identical regardless of whether the
  // season was started by the cron's auto-trigger, the admin dashboard button, or the
  // Discord /confirm command, since all three call this same function.
  const activeTournamentId = settings?.active_tournament_id as string | null;
  let isTestRun = !!settings?.is_test_season;
  let adminMinTeams = 0;
  let scheduledStartAt: string | null = null;
  let tournamentName: string | null = null;
  if (activeTournamentId) {
    const { data: t } = await supabaseAdmin
      .from("tournaments").select("name, is_test, min_teams, season_start_at").eq("id", activeTournamentId).single();
    isTestRun = !!t?.is_test;
    adminMinTeams = (t?.min_teams as number | null) ?? 0;
    scheduledStartAt = (t?.season_start_at as string | null) ?? null;
    tournamentName = (t?.name as string | null) ?? null;
  }

  // An under-filled event gets no start grant. The preset minimum above already
  // blocks the season outright, but the admin's own tournaments.min_teams is only
  // enforced by the Activate button (activateTournament) — the cron activates via
  // activateTournamentRuntime and skips that check — so a short tournament can
  // reach here and must not pay out.
  const grantMinTeams = Math.max(min, adminMinTeams);
  if (!isTestRun && numTeams >= grantMinTeams) {
    try {
      const { count: participantCount } = await supabaseAdmin
        .from("players")
        .select("*", { count: "exact", head: true })
        .eq("status", "approved")
        .not("team_id", "is", null);
      const grant = (participantCount ?? 0) * 100;
      // Claim window: a week from 24h before the event starts, so players have a
      // day of lead time before the first matches. Unclaimed by then and it's
      // dropped — the point is to make people open the site during the event, not
      // to bank coins. Completing the event also clears the flag (resetSeason).
      // Never anchor in the past: a manual start has no scheduled time at all, and a
      // cron-started event can be days late, which would issue a grant that expires
      // before anyone can claim it.
      const scheduled = scheduledStartAt ? new Date(scheduledStartAt).getTime() : 0;
      const anchor = Math.max(scheduled, Date.now());
      const expiresAt = new Date(anchor - 24 * 60 * 60 * 1000 + 7 * 24 * 60 * 60 * 1000).toISOString();
      await Promise.all([
        // Flagged on accounts (Tier 1), not players, so unregistered/pending guests
        // get the start grant too — only "rejected" is excluded, matching the
        // wagering gate (accounts.status !== "rejected").
        supabaseAdmin.from("accounts").update({ coin_grant_pending_start: true }).in("status", ["unregistered", "pending", "approved"]),
        supabaseAdmin.from("league_settings")
          .update({
            pending_start_coin_amount: grant,
            start_grant_expires_at: expiresAt,
            last_coin_grant_at: new Date().toISOString(),
          })
          .not("id", "is", null),
      ]);
    } catch { /* best-effort */ }
  }

  // Lives here rather than in the callers so it fires identically however the season
  // was started — the cron's auto-trigger, the admin dashboard button, or /confirm
  // START SEASON in Discord, which previously sent no season-start push at all.
  // Same reasoning as the start-grant above.
  // Named like the completion push in execReportMatchResult: the event name carries in
  // the body, with a fallback for a tournament row that somehow has no name.
  pushToAllApproved(
    activeTournamentId
      ? {
          title: "Tournament Started!",
          body: `${tournamentName ?? "The tournament"} is now live. Check the schedule for your upcoming matches.`,
          url: "/dashboard/season",
          tag: "tournament-start",
          category: "tournament",
          testTournament: isTestRun,
        }
      : {
          title: "Season Started!",
          body: `The ${APP_NAME} season is now live. Check the schedule for your upcoming matches.`,
          url: "/dashboard/season",
          tag: "season-start",
          category: "season",
        },
  ).catch(() => {});

  const cut = cutTeams;
  const playing = numTeams - cut;
  const base = `🏆 **Season has officially started!** ${playing} teams · ${format.preset.replace(/_/g, " ")} · Bracket generated.`;
  const cutoffNote = cut > 0
    ? ` ⚠ ${cut} team${cut === 1 ? "" : "s"} exceeded this format's team limit and were left out (lowest Rank Value) — those players won't participate this season.`
    : "";
  return { ok: true, message: base + cutoffNote };
}

// ─── Handlers ────────────────────────────────────────────────────────────────

function site() {
  return ephemeralReply("🔗 https://www.crlw6m.fyi/");
}

const RATING_MMR_MIN = 0;
const RATING_MMR_MAX = 3000;

// /rating — what RV a set of MMRs produces, without having to register or edit a
// profile to find out. Pure math on the numbers typed in: it reads nothing and
// writes nothing, which is why it answers directly instead of deferring.
//
// The bounds are checked here as well as declared on the registered options.
// register-commands.mjs is deployed by hand and separately from this file, so
// the constraints Discord is enforcing may not be the ones written above.
function ratingCmd(inputs: Array<[string, number]>) {
  const invalid = inputs.filter(
    ([, v]) => !Number.isInteger(v) || v < RATING_MMR_MIN || v > RATING_MMR_MAX
  );
  if (invalid.length > 0) {
    const labels = invalid.map(([label]) => label).join(", ");
    const subject = invalid.length > 1 ? "must each be a whole number" : "must be a whole number";
    return ephemeralReply(`❌ ${labels} ${subject} between ${RATING_MMR_MIN} and ${RATING_MMR_MAX}.`);
  }

  const [peak2v2, current2v2, peak3v3, current3v3] = inputs.map(([, v]) => v);
  const rv = Math.round(
    calculatePlayerRating({
      at_2v2: peak2v2,
      season_2v2: current2v2,
      at_3v3: peak3v3,
      season_3v3: current3v3,
    })
  );

  return ephemeralReply(
    `## ${rv} RV\n` +
      `2v2 — peak \`${peak2v2}\` · current \`${current2v2}\`\n` +
      `3v3 — peak \`${peak3v3}\` · current \`${current3v3}\`\n` +
      `-# Rank Value weights 2v2 above 3v3, and within each mode the higher of your two numbers counts for more than a plain average would. Only you can see this.`
  );
}

// /postclip — the Discord entry point to the same submission the Media tab
// uses, posting the same message through announceClip. Everything that can
// reject the clip runs before the insert, so an invalid link leaves no row and
// posts no message. The missing-channel check stays ahead of createClip here
// and not on the Media tab side: there the clip still has a home without
// Discord, but this command's only confirmation is the post itself.
//
// The 60-second and conduct confirmations are a Media tab feature only — here
// they are a line in the command's description, since a tick-box a player
// always ticks to proceed was a step rather than a check.
async function postClip(userId: string, url: string, title: string) {
  const { data: player } = await supabaseAdmin
    .from("players")
    .select("id, status")
    .eq("discord_id", userId)
    .single();
  if (!player || player.status !== "approved") {
    return ephemeralReply("❌ Only approved players can post clips.");
  }

  const channelId = await clipsChannelId();
  if (!channelId) {
    return ephemeralReply("❌ No clips channel is set. An admin has to run `/admin setclipschannel` in the clips channel first.");
  }

  const result = await createClip(player.id as string, title, url);
  if (!result.clip) return ephemeralReply(`❌ ${result.error}`);
  const clip = result.clip;

  if (!(await announceClip(channelId, clip, userId))) {
    return ephemeralReply(`⚠️ Added **${clip.title}** to the Media tab, but the message in <#${channelId}> failed to send.`);
  }
  // The post in the clips channel is the confirmation, so nothing is said back.
  // Failures above still reply, since those leave nothing visible to see.
  return silentReply();
}

async function totalPlayers() {
  const { count } = await supabaseAdmin
    .from("players").select("*", { count: "exact", head: true }).eq("status", "approved");
  return reply(`✅ **Total approved players:** ${count ?? 0}`);
}

async function totalUsers() {
  const { count } = await supabaseAdmin
    .from("players").select("*", { count: "exact", head: true });
  return reply(`👥 **Total registered users:** ${count ?? 0} (all statuses)`);
}

async function playerInfo(username: string) {
  const { data } = await supabaseAdmin
    .from("players")
    .select("username, status, peak_3v3, current_3v3, rv_adjustment, peak_2v2, current_2v2, peak_1v1, current_1v1, tracker_url, team_id")
    .ilike("username", username).single();

  if (!data) return reply(`❌ No player found: "${username}"`);
  const rv = formatRating(shownRatingFromRow(data));
  return reply(
    `**${data.username}**\nStatus: ${data.status}\n` +
    `Peak 3v3: ${data.peak_3v3} | Current: ${data.current_3v3}\n` +
    `Peak 2v2: ${data.peak_2v2} | Current: ${data.current_2v2}\n` +
    `Rank Value: ${rv}\nTracker: ${data.tracker_url}`
  );
}

// The read-only lookups. Each takes an optional target, and Discord sends an
// omitted USER option as nothing at all — `opt` turns that into "", which reads
// as "me". Every subject is resolved through `accounts` (Tier 1), so a player
// who has signed in but never registered still has a profile to show.
const noAccount = (isSelf: boolean) =>
  ephemeralReply(
    isSelf
      ? `❌ You don't have a ${APP_NAME} account yet — sign in on the site first.`
      : "❌ That player has never signed in to the site, so there's nothing to show.",
  );

async function profileCmd(userId: string, targetId: string) {
  const subject = targetId || userId;
  const profile = await loadPlayerProfile({ discordId: subject });
  if (!profile) return noAccount(subject === userId);
  return ephemeralEmbedReply(
    profileEmbed({
      username: profile.identity.username,
      displayName: profile.identity.displayName,
      discordId: profile.identity.discordId,
      avatar: profile.identity.avatar,
      teamName: profile.teamName,
      isCaptain: profile.isCaptain,
      careerPoints: profile.careerPoints,
      rankValue: profile.rankValue,
      ...profile.ranks,
    }),
  );
}

async function statsCmd(userId: string, targetId: string) {
  const subject = targetId || userId;
  const { data: account } = await supabaseAdmin
    .from("accounts").select("id, username, display_name, avatar")
    .eq("discord_id", subject).maybeSingle();
  if (!account) return noAccount(subject === userId);

  // fetchAllTimeTotals is the same merge the Stats tab reads — career rollups,
  // seeded rows and the live event's games — so /stats can't disagree with the
  // website about a player's career. It scans all three tables, which is why
  // this command is deferred.
  const [totals, { data: tierThree }] = await Promise.all([
    fetchAllTimeTotals(),
    supabaseAdmin.from("players").select("team_id").eq("id", account.id).maybeSingle(),
  ]);
  const { data: team } = tierThree?.team_id
    ? await supabaseAdmin.from("teams").select("name").eq("id", tierThree.team_id).maybeSingle()
    : { data: null };

  const t = totals.get(account.id) ?? ZERO_CAREER_TOTALS;
  return ephemeralEmbedReply(
    statsEmbed({
      username: account.username,
      displayName: account.display_name,
      discordId: subject,
      avatar: account.avatar,
      teamName: team?.name ?? null,
      ...t,
      mvp: mvpScore(t),
      shootingPct: shootingPct({ totalGoals: t.goals, totalShots: t.shots }),
    }),
  );
}

// Public, unlike the other two: a balance is already on the site's Westside
// Wages leaderboard for everyone to see. The standings list repeats that page's
// eligibility exactly — every non-rejected account, seeded test accounts
// excluded — and the rank is derived from it rather than from a count query so
// tied balances share a rank here the way they do there.
async function coinsCmd(userId: string, targetId: string) {
  const subject = targetId || userId;
  const [{ data: account }, { data: standings }] = await Promise.all([
    supabaseAdmin.from("accounts")
      .select("username, display_name, avatar, crl_coins")
      .eq("discord_id", subject).maybeSingle(),
    supabaseAdmin.from("accounts")
      .select("discord_id, crl_coins")
      .in("status", ["unregistered", "pending", "approved"])
      .not("discord_id", "like", "test_%"),
  ]);
  if (!account) return noAccount(subject === userId);

  const rows = (standings ?? []) as { discord_id: string | null; crl_coins: number | null }[];
  const ranked = rows.some((r) => r.discord_id === subject);
  const coins = account.crl_coins ?? 0;
  return ephemeralEmbedReply(
    coinsEmbed({
      username: account.username,
      displayName: account.display_name,
      discordId: subject,
      avatar: account.avatar,
      coins,
      rank: ranked ? rows.filter((r) => (r.crl_coins ?? 0) > coins).length + 1 : null,
      totalRanked: ranked ? rows.length : null,
    }),
  );
}

// ─── /sub, /approve, /reject ────────────────────────────────────────────────────
//
// The three write commands a player can run from a match channel. Every rule
// they enforce lives in a core shared with the website — sub-requests.ts for the
// substitutions, this file for the series decisions — so a request made here and
// one made on My Team are validated identically. Each passes staffOverride:
// false: the website's bypass is isModeratorVerified(), which is gated on Discord
// 2FA, and typing a slash command proves nothing of the sort.

// `players.discord_id` → `players.id`, which is what sub_requests stores. A
// Discord account with no players row is someone who never got approved, and
// saying so is clearer than letting them hit the core's "was not found".
async function subjectPlayer(discordId: string) {
  const { data } = await supabaseAdmin
    .from("players").select("id, username, team_id").eq("discord_id", discordId).maybeSingle();
  return data as { id: string; username: string | null; team_id: string | null } | null;
}

async function subCmd(userId: string, channelId: string, outId: string, inId: string, reason: string) {
  const [me, playerOut, subIn] = await Promise.all([
    subjectPlayer(userId), subjectPlayer(outId), subjectPlayer(inId),
  ]);
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");
  // Scoped the same way as every other match command, even though the core picks
  // the team's next match rather than this one: without it /sub is the one way
  // back into the lobby once the commands are open to every channel.
  const scope = await decidableMatches(me.team_id, channelId);
  if ("error" in scope) return ephemeralReply(`❌ ${scope.error}`);
  if (!playerOut) return ephemeralReply("❌ The player you're subbing out isn't a registered player.");
  if (!subIn) return ephemeralReply("❌ The player you're subbing in isn't a registered player.");

  const result = await submitSubRequestCore({
    actorDiscordId: userId,
    teamId: me.team_id,
    playerOutId: playerOut.id,
    subPlayerId: subIn.id,
    reason,
    staffOverride: false,
  });
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  // The core has already posted the public request, with its pings, into the
  // match channel. This is the private receipt for the person who ran it.
  const [myName, oppName] = await Promise.all([
    teamName(me.team_id),
    (async () => {
      const { data: m } = await supabaseAdmin
        .from("matches")
        .select("home_team_id, away_team_id")
        .or(`home_team_id.eq.${me.team_id},away_team_id.eq.${me.team_id}`)
        .is("home_score", null)
        .not("home_team_id", "is", null).not("away_team_id", "is", null)
        .order("round").order("match_number").limit(1).maybeSingle();
      if (!m) return null;
      return teamName(m.home_team_id === me.team_id ? m.away_team_id : m.home_team_id);
    })(),
  ]);

  return ephemeralEmbedReply(subAckEmbed({
    teamName: myName ?? "your team",
    playerOut: playerOut.username ?? "a player",
    subIn: subIn.username ?? "a player",
    oppName,
    reason: reason || null,
  }));
}

const DECIDABLE_COLUMNS =
  "id, home_team_id, away_team_id, home_score, score_confirmed, pending_home_score, pending_away_score, score_submitted_by_team_id";

const NOT_A_MATCH_CHANNEL = "Run this in your match's own channel — this isn't one.";

// Channel **only**: the channel names the match, and anywhere else is refused
// rather than resolved from the team's open matches. This is the whole of the
// channel scoping — Discord's per-command channel allowlist used to be what kept
// these out of the lobby, and maintaining it by hand as match channels come and
// go is what this replaces. Resolving from the team would reopen that door, since
// a team with one match left would succeed from anywhere.
//
// The cost is deliberate: a match whose channel failed to open, or was deleted,
// can't be decided from Discord at all. My Team is the surface for that.
async function decidableMatches(
  teamId: string, channelId: string,
): Promise<{ matches: DecidableMatch[] } | { error: string }> {
  if (!channelId) return { error: NOT_A_MATCH_CHANNEL };
  const { data: here } = await supabaseAdmin
    .from("matches").select(DECIDABLE_COLUMNS)
    .eq("discord_channel_id", channelId).maybeSingle();
  if (!here) return { error: NOT_A_MATCH_CHANNEL };
  const m = here as DecidableMatch;
  if (m.home_team_id !== teamId && m.away_team_id !== teamId)
    return { error: "This isn't your match." };
  return { matches: [m] };
}

async function subsAwaitingMe(matches: DecidableMatch[], teamId: string) {
  const ids = openMatchIds(matches);
  if (ids.length === 0) return [];
  const { data } = await supabaseAdmin
    .from("sub_requests").select("id, team_id, match_id").eq("status", "pending").in("match_id", ids);
  return subRequestsAwaitingTeam((data ?? []) as PendingSubRow[], teamId);
}

async function decisionCmd(userId: string, channelId: string, target: string, approve: boolean) {
  const me = await subjectPlayer(userId);
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");
  const teamId = me.team_id;
  const verb = approve ? "approve" : "reject";
  const other = approve ? "/approve" : "/reject";

  const scope = await decidableMatches(teamId, channelId);
  if ("error" in scope) return ephemeralReply(`❌ ${scope.error}`);

  // Both are resolved up front so a "nothing to approve" answer can point at the
  // other kind if that one is in fact waiting — the likeliest reason someone ran
  // the command with the wrong choice.
  const subs = await subsAwaitingMe(scope.matches, teamId);
  const series = seriesAwaitingTeam(scope.matches, teamId);

  const nothing = (what: string, hint: string, hintTarget: string) =>
    ephemeralReply(
      `ℹ️ Nothing to ${verb} — ${what}.` + (hint ? ` A ${hint} is, though: \`${other} target:${hintTarget}\`.` : ""),
    );

  if (target === "sub") {
    if (subs.length === 0)
      return nothing(
        "no sub request is waiting on your team",
        series.length ? "series result" : "", "series",
      );
    const req = subs[0];
    const result = approve
      ? await acceptSubRequestCore({ requestId: req.id, actorDiscordId: userId, staffOverride: false })
      : await rejectSubRequestByOpponentCore({ requestId: req.id, actorDiscordId: userId, staffOverride: false });
    if (result.error) return ephemeralReply(`❌ ${result.error}`);

    const them = (await teamName(req.team_id)) ?? "the other team";
    return ephemeralEmbedReply(decisionAckEmbed({
      target: "sub", approved: approve,
      detail: approve
        ? `You accepted **${them}**'s substitute. It's confirmed in the match channel.`
        : `You rejected **${them}**'s substitute. They can request a different one, or stand by it with \`/dispute target:sub\`.`,
    }));
  }

  if (series.length === 0)
    return nothing(
      "no series result is waiting on your approval",
      subs.length ? "sub request" : "", "sub",
    );
  const match = series[0];
  const result = approve
    ? await confirmSeriesResultCore({ matchId: match.id, actorDiscordId: userId })
    : await cancelSeriesSubmissionCore({ matchId: match.id, actorDiscordId: userId });
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  const [homeName, awayName] = await Promise.all([
    teamName(match.home_team_id), teamName(match.away_team_id),
  ]);
  const line =
    `**${homeName ?? "Home"} ${match.pending_home_score}–${match.pending_away_score} ${awayName ?? "Away"}**`;

  // A confirm either finalises the match outright or hands it to staff for replay
  // review, and only finalizeAcceptedSeries knows which — so the wording comes
  // from its answer rather than assuming the happy path. Note that a finalised
  // match deletes its channel, so if this was run there, this receipt lands on a
  // channel that no longer exists; Discord drops it and nothing breaks.
  const detail = !approve
    ? `You rejected the submitted result, ${line}. The pending score is cleared — either team can submit again, or they can stand by it with \`/dispute target:series\`.`
    : result.outcome === "pending_admin"
      ? `You confirmed ${line}. Its replays contain unrecognised players, so staff will review the series before it counts.`
      : `You confirmed ${line}. The match is final.`;

  return ephemeralEmbedReply(decisionAckEmbed({ target: "series", approved: approve, detail }));
}

// ─── /report ────────────────────────────────────────────────────────────────────
//
// The Discord half of the My Team reporting panel, and which half it is depends
// on the event. With stats off there is nothing to read but the score, so the
// team types it. With stats on the score is whatever the replays say, so typing
// it as well would only produce a second answer that could disagree.
//
// Every option is optional. Discord cannot make one conditionally required, and
// required options must come before optional ones — so a `won` that is required
// for a stats-off event would be required for every event. The handler decides
// instead, and modeMismatch tells a team which half they are in when they guess
// wrong. That is also why presence is checked rather than read: optFrom returns
// "" for an absent option, so `Number(opt(i, "lost"))` is a confident 0 and
// `/report won:3` with `lost` forgotten would otherwise be a valid 3–0.

// Highest BestOf is 7, so seven slots covers every series the league can run.
const REPORT_SLOTS = 7;

async function reportCmd(i: Interaction, userId: string, channelId: string) {
  const me = await subjectPlayer(userId);
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");
  const teamId = me.team_id;

  const scope = await decidableMatches(teamId, channelId);
  if ("error" in scope) return ephemeralReply(`❌ ${scope.error}`);

  const reportable = seriesReportableByTeam(scope.matches);
  if (reportable.length === 0) {
    // The channel names exactly one match, so submissionBlocked can say *why*
    // instead of "nothing to report" — the difference between "the other team got
    // there first" and a command that looks broken.
    const open = scope.matches.filter((m) => m.home_score === null);
    return ephemeralReply(
      `❌ ${open.length === 1
        ? submissionBlocked(open[0], teamId) ?? "There's nothing to report on that match."
        : "This match has already been reported."}`,
    );
  }

  const match = reportable[0];
  const reporterIsHome = match.home_team_id === teamId;

  // submitSeriesResultCore runs both of these too, but it runs them *after*
  // persistGameAnalysis — and it has to, because resolveSubmittedGames reads the
  // certification rows that persist writes. A refusal down there would therefore
  // leave this series' rows behind, and the match-wide getUnmatchedByGame would
  // hand the next clean report's confirm to admin review as "unrecognised
  // players". seriesReportableByTeam only looks at the score columns, so both
  // cases genuinely reach here: a match whose check-in hasn't finished, and one
  // already with staff on a dispute. Gating first also saves seven downloads.
  const { data: gateRow } = await supabaseAdmin
    .from("matches")
    .select("checkin_deadline, home_checked_in, away_checked_in")
    .eq("id", match.id)
    .maybeSingle();
  if (gateRow) {
    const checkIn = checkInGate(gateRow);
    if (checkIn) return ephemeralEmbedReply(reportRejectedEmbed({ problem: checkIn }));
  }
  if (await isScoreDisputed(match.id))
    return ephemeralEmbedReply(reportRejectedEmbed({
      problem: "This match is disputed — staff will record the result",
    }));

  const wonOpt = opt(i, "won");
  const lostOpt = opt(i, "lost");
  const typedScoreGiven = wonOpt !== "" || lostOpt !== "";

  const attachments = i.data.resolved?.attachments ?? {};
  const slots: Array<{ gameNumber: number; url: string; filename: string; size: number }> = [];
  for (let n = 1; n <= REPORT_SLOTS; n++) {
    const id = String(opt(i, `game${n}`) || "");
    const att = id ? attachments[id] : undefined;
    if (att) slots.push({ gameNumber: n, url: att.url, filename: att.filename, size: att.size });
  }

  const statsEnabled = await isStatsTrackingEnabled();
  const mismatch = modeMismatch({ statsEnabled, typedScoreGiven, replayCount: slots.length });
  if (mismatch) return ephemeralEmbedReply(reportRejectedEmbed({ problem: mismatch }));

  const bestOf = await getBestOfForMatch(match.id);

  if (!statsEnabled) {
    const typed = parseTypedScore(wonOpt, lostOpt);
    if ("error" in typed) return ephemeralEmbedReply(reportRejectedEmbed({ problem: typed.error }));
    return finishReport(match.id, userId, toHomeAway(typed, reporterIsHome), []);
  }

  const slotProblem = replaySlotProblem(slots.map((s) => s.gameNumber), bestOf);
  if (slotProblem) return ephemeralEmbedReply(reportRejectedEmbed({ problem: slotProblem }));

  // Parse the whole series before committing any of it. analyzeGameReplay only
  // reads, so a series that fails one of the checks below leaves no certification
  // rows behind — the thing that would otherwise make the next clean report look
  // like it had unmatched players.
  const analyses: Array<{ gameNumber: number; bytes: Buffer; analysis: GameAnalysis }> = [];
  for (const slot of slots) {
    const named = `Game ${slot.gameNumber}`;
    if (fileExtension(slot.filename) !== "replay")
      return ephemeralEmbedReply(reportRejectedEmbed({
        problem: `${named} isn't a .replay file. ${REPLAY_TYPE_MESSAGE}`,
      }));
    // The same ceiling the website applies, for parity rather than platform: a
    // Discord attachment never passes through a request body, so nothing here
    // forces it, but a file one surface takes and the other refuses would be
    // the more confusing answer.
    if (slot.size > MAX_REPLAY_BYTES)
      return ephemeralEmbedReply(reportRejectedEmbed({
        problem: `${named} is ${formatBytes(slot.size)}. A replay must be ${MAX_REPLAY_LABEL} or smaller.`,
      }));

    let bytes: Buffer;
    try {
      const res = await fetch(slot.url);
      if (!res.ok) throw new Error(String(res.status));
      bytes = Buffer.from(await res.arrayBuffer());
    } catch {
      return ephemeralEmbedReply(reportRejectedEmbed({
        problem: `${named} couldn't be downloaded from Discord. Try running \`/report\` again.`,
      }));
    }

    const analysis = await analyzeGameReplay({ teamId, matchId: match.id, gameNumber: slot.gameNumber, bytes });
    if ("error" in analysis)
      return ephemeralEmbedReply(reportRejectedEmbed({ problem: `${named}: ${analysis.error}` }));

    // Within the series, which analyzeGameReplay can't see: it checks a replay
    // against other *matches*, so the same file attached to game1 and game2
    // would pass twice and count a win it never earned.
    const twin = analyses.find((a) => a.analysis.replayId && a.analysis.replayId === analysis.replayId);
    if (twin)
      return ephemeralEmbedReply(reportRejectedEmbed({
        problem: `${named} is the same replay as game ${twin.gameNumber}. Attach each game of the series once.`,
      }));

    analyses.push({ gameNumber: slot.gameNumber, bytes, analysis });
  }

  const wonByReporter = analyses.map((a) => a.analysis.homeTeamWon === reporterIsHome);
  const shapeProblem = seriesShapeProblem(wonByReporter, bestOf);
  if (shapeProblem) return ephemeralEmbedReply(reportRejectedEmbed({ problem: shapeProblem }));

  const unmatched = analyses.flatMap((a) => a.analysis.unmatchedNames);
  // Strict means an unrecognised player stops the series, so it stops here —
  // before anything is written — rather than at the admin review the website
  // routes it to after both teams have accepted. On Discord the reporter is
  // still at the keyboard and can fix a tracker; by review time nobody is.
  if (unmatched.length && (await getReplayAnalysisMode()) === "strict")
    return ephemeralEmbedReply(reportRejectedEmbed({
      problem: "Replay analysis is set to strict, so every player in a replay has to be matched to a roster.",
      unmatchedNames: unmatched,
    }));

  for (const a of analyses)
    await persistGameAnalysis({ matchId: match.id, gameNumber: a.gameNumber, bytes: a.bytes, analysis: a.analysis });

  const games: SubmittedGame[] = analyses.map((a) => ({
    gameNumber: a.gameNumber,
    replayId: a.analysis.replayId,
    stats: a.analysis.stats,
  }));
  return finishReport(
    match.id, userId,
    toHomeAway(seriesScoreFrom(wonByReporter), reporterIsHome),
    games,
  );
}

// The tail both halves share: the core does the writing and the real validating,
// and the reply is the reporter's own receipt — the channel already has the
// public embed, naming the unmatched players for the other team to check.
async function finishReport(
  matchId: string,
  userId: string,
  score: { homeWins: number; awayWins: number },
  games: SubmittedGame[],
) {
  const result = await submitSeriesResultCore({
    matchId, actorDiscordId: userId, homeWins: score.homeWins, awayWins: score.awayWins, games,
  });
  if (result.error) return ephemeralEmbedReply(reportRejectedEmbed({ problem: result.error }));

  return ephemeralEmbedReply(reportAckEmbed({
    homeName: result.homeName ?? "Home",
    awayName: result.awayName ?? "Away",
    homeWins: score.homeWins, awayWins: score.awayWins,
    oppName: result.oppName ?? "The other team",
    unmatchedNames: result.unmatchedNames,
  }));
}

// One literal rather than a concatenation: the client infers the row type from
// the string, and `"a" + "b"` widens to plain string, which makes the cast below
// an error instead of a narrowing.
const DISPUTABLE_COLUMNS =
  "id, home_team_id, away_team_id, home_score, pending_home_score, score_rejected_by_team_id, score_rejected_home, score_rejected_away, score_disputed_at";

// Its own statement, scoped to the matches decidableMatches already narrowed to.
// The dispute columns cannot join DECIDABLE_COLUMNS: an unknown column makes
// PostgREST reject the whole select, so folding them in would take /approve and
// /reject down with them on a database where score-dispute-migration.sql hasn't
// run. Isolated here, that same failure leaves `data` null, which reads as
// "nothing is disputable" — the truth on such a database.
//
// Returns the rows unfiltered so the caller can tell "nothing was rejected" from
// "it's already with staff"; the narrowing itself lives in decision-targets.ts.
async function rejectedSeriesRows(matches: DecidableMatch[]): Promise<DisputableMatch[]> {
  const ids = openMatchIds(matches);
  if (ids.length === 0) return [];
  const { data } = await supabaseAdmin
    .from("matches").select(DISPUTABLE_COLUMNS)
    .in("id", ids)
    .not("score_rejected_by_team_id", "is", null);
  return (data ?? []) as DisputableMatch[];
}

// "escalated" comes back too, for the same reason: it is the difference between
// having nothing to dispute and having already disputed it.
async function rejectedSubRows(matches: DecidableMatch[]): Promise<DisputableSubRow[]> {
  const ids = openMatchIds(matches);
  if (ids.length === 0) return [];
  const { data } = await supabaseAdmin
    .from("sub_requests").select("id, team_id, match_id, status")
    .in("status", ["rejected", "escalated"]).in("match_id", ids);
  return (data ?? []) as DisputableSubRow[];
}

// The third sibling of /approve and /reject, and the inverse of both: those
// answer the other team's claim, this one insists on your own after they threw
// it out. Same shape throughout — channel-first scoping, both kinds resolved up
// front so a miss can point at the other, and the cores do the real validating.
async function disputeCmd(userId: string, channelId: string, target: string) {
  const me = await subjectPlayer(userId);
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");
  const teamId = me.team_id;

  const scope = await decidableMatches(teamId, channelId);
  if ("error" in scope) return ephemeralReply(`❌ ${scope.error}`);

  const [seriesRows, subRows] = await Promise.all([
    rejectedSeriesRows(scope.matches), rejectedSubRows(scope.matches),
  ]);
  const series = seriesDisputableByTeam(seriesRows, teamId);
  const subs = subRequestsDisputableByTeam(subRows, teamId);

  const mineAlreadyWithStaff = (kind: "sub" | "series") =>
    kind === "sub"
      ? subRows.some((r) => r.team_id === teamId && r.status === "escalated")
      : seriesRows.some(
          (m) => m.score_disputed_at !== null && m.score_rejected_by_team_id !== teamId && m.home_score === null,
        );

  const nothing = (what: string, hint: string, hintTarget: string) =>
    ephemeralReply(
      `ℹ️ Nothing to dispute — ${what}.` +
      (hint ? ` A rejected ${hint} is, though: \`/dispute target:${hintTarget}\`.` : ""),
    );

  if (target === "sub") {
    if (subs.length === 0) {
      if (mineAlreadyWithStaff("sub"))
        return ephemeralReply("ℹ️ Your sub request is already with staff — they'll rule on it.");
      return nothing(
        "none of your team's sub requests have been rejected",
        series.length ? "series result" : "", "series",
      );
    }
    const result = await escalateSubRequestCore({
      requestId: subs[0].id, actorDiscordId: userId, staffOverride: false,
    });
    if (result.error) return ephemeralReply(`❌ ${result.error}`);

    return ephemeralEmbedReply(disputeAckEmbed({
      target: "sub",
      detail:
        "Staff have been told your opponent rejected your substitute. " +
        "They can approve it over that objection, and the match channel has been notified.",
    }));
  }

  if (series.length === 0) {
    if (mineAlreadyWithStaff("series"))
      return ephemeralReply("ℹ️ That result is already disputed — staff will record it.");
    return nothing(
      "none of your team's submitted results have been rejected",
      subs.length ? "sub request" : "", "sub",
    );
  }
  const match = series[0];
  const result = await disputeSeriesResultCore({ matchId: match.id, actorDiscordId: userId });
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  const [homeName, awayName] = await Promise.all([
    teamName(match.home_team_id), teamName(match.away_team_id),
  ]);
  const line = `**${homeName ?? "Home"} ${result.homeScore}–${result.awayScore} ${awayName ?? "Away"}**`;

  return ephemeralEmbedReply(disputeAckEmbed({
    target: "series",
    detail:
      `You're standing by ${line} after it was rejected. Staff have been notified and ` +
      "will record the result — neither team can report this match until they do.",
  }));
}

async function forfeitCmd(userId: string, channelId: string, withdraw: boolean) {
  const me = await subjectPlayer(userId);
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");

  const scope = await decidableMatches(me.team_id, channelId);
  if ("error" in scope) return ephemeralReply(`❌ ${scope.error}`);

  const open = scope.matches.filter((m) => m.home_score === null);
  if (open.length === 0) return ephemeralReply("ℹ️ This match has already been reported.");

  const result = await castForfeitVoteCore({
    matchId: open[0].id, actorDiscordId: userId, withdraw,
  });
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  return ephemeralEmbedReply(forfeitAckEmbed({
    state: result.state!,
    teamName: result.teamName!,
    oppName: result.oppName!,
    votes: result.votes!,
    required: result.required!,
  }));
}

async function setDraftChannel(userId: string, channelId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  if (!channelId) return ephemeralReply("❌ Provide a channel ID.");

  await supabaseAdmin.from("league_settings")
    .update({ draft_channel_id: channelId, updated_at: new Date().toISOString() }).not("id", "is", null);

  return ephemeralReply(`✅ Draft channel set to <#${channelId}>. The draft will post there.`);
}

async function pickPlayer(userId: string, playerUsername: string) {
  const { data: settings } = await supabaseAdmin.from("league_settings").select("*").single();
  if (!settings?.draft_active) return reply("❌ No draft is currently active.");
  if (settings.draft_phase !== "picking") return reply("❌ Not in picking phase.");

  const numTeams: number = settings.num_teams;
  const teamSize = normalizeTeamSize(settings.team_size);
  const currentPick: number = settings.current_pick ?? 0;
  if (currentPick >= totalDraftPicks(numTeams, teamSize)) return reply("✅ Draft is already complete.");

  const currentTeamNum = getTeamNumberForPick(currentPick, numTeams);

  if (!(await isModerator(userId))) {
    const { data: caller } = await supabaseAdmin.from("players").select("is_captain, team_id").eq("discord_id", userId).single();
    if (!caller?.is_captain) return reply("❌ Only captains can pick.");
    const { data: callerTeam } = await supabaseAdmin.from("teams").select("slot_number").eq("id", caller.team_id).single();
    if (!callerTeam || callerTeam.slot_number !== currentTeamNum)
      return reply(`❌ It's **Team ${currentTeamNum}**'s turn to pick.`);
  }

  const currentTeam = await getTeamByPosition(currentTeamNum, "id, name") as { id: string; name: string } | null;
  if (!currentTeam) return reply(`❌ Team lookup failed for position ${currentTeamNum}.`);

  const { data: target } = await supabaseAdmin.from("players")
    .select("id, username, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment")
    .ilike("username", playerUsername).eq("status", "approved").eq("in_active_draft", true).is("team_id", null).single();
  if (!target) return reply(`❌ "${playerUsername}" is not in the draft pool.`);

  const result = await completePick(
    {
      num_teams: numTeams, team_size: teamSize, current_pick: currentPick,
      draft_channel_id: settings.draft_channel_id as string | null,
      draft_pick_message_id: settings.draft_pick_message_id as string | null | undefined,
    },
    currentTeam.id, target.id,
  );
  // With a draft channel, completePick's embed is the announcement, so a public
  // reply would print the pick twice.
  return settings.draft_channel_id ? ephemeralReply(result.message) : reply(result.message);
}

async function setRulesChannel(userId: string, channelId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ rules_channel_id: channelId, updated_at: new Date().toISOString() }).not("id", "is", null);
  if (error) return ephemeralReply(`❌ DB error: ${error.message}`);
  return ephemeralReply(`✅ Rules channel set to <#${channelId}>.`);
}

// Omit `categoryId` to clear the anchor — new match categories then default back to the bottom.
async function setMatchCategoryAnchor(userId: string, categoryId?: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ match_category_anchor_id: categoryId ?? null, updated_at: new Date().toISOString() }).not("id", "is", null);
  if (error) return ephemeralReply(`❌ DB error: ${error.message}`);
  return ephemeralReply(categoryId
    ? `✅ New match categories will now be placed right after <#${categoryId}>.`
    : "✅ Match category anchor cleared — new categories will default to the bottom.");
}

async function setAnnouncementChannel(userId: string, channelId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ announcement_channel_id: channelId, updated_at: new Date().toISOString() }).not("id", "is", null);
  if (error) return ephemeralReply(`❌ DB error: ${error.message}`);
  return ephemeralReply(`✅ Announcement channel set to <#${channelId}>.`);
}

async function setClipsChannel(userId: string, channelId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;
  const { error } = await supabaseAdmin.from("league_settings")
    .update({ clips_channel_id: channelId, updated_at: new Date().toISOString() }).not("id", "is", null);
  if (error) return ephemeralReply(`❌ DB error: ${error.message}`);
  return ephemeralReply(`✅ Clips channel set to <#${channelId}>.`);
}

// Reports what's still missing before the Discord server is fully wired up for the
// website — run after /admin disconnect, or on a brand-new server, to see what's left.
async function adminChecklist(userId: string) {
  const denied = await directorGuard(userId);
  if (denied) return denied;

  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("rules_channel_id, announcement_channel_id, draft_channel_id, clips_channel_id, moderator_role_id, director_role_id, ceo_role_id, registered_role_id")
    .single();

  const { count: teamCount } = await supabaseAdmin
    .from("teams").select("id", { count: "exact", head: true });

  const paidTiers = numberedPaidTiers(await getTierPrices());
  const tierRoleIds = await getTierRoleIds();
  const guildRoleIds = paidTiers.length
    ? new Set((await getGuildRoles()).map(r => r.id))
    : new Set<string>();
  const unconnectedTiers = paidTiers
    .map(t => ({ ...t, roleId: tierRoleIds.get(t.title) }))
    .filter(t => !t.roleId || !guildRoleIds.has(t.roleId));

  const missing: string[] = [];
  if (!settings) missing.push("`league_settings` row is missing entirely (should always have exactly one row)");
  if (!settings?.rules_channel_id) missing.push("Rules channel — run `/admin setruleschannel` in the target channel");
  if (!settings?.announcement_channel_id) missing.push("Announcement channel — run `/admin setannouncement` in the target channel");
  if (!settings?.draft_channel_id) missing.push("Draft channel — run `/admin setdraftchannel` in the target channel");
  if (!settings?.clips_channel_id) missing.push("Clips channel — run `/admin setclipschannel` in the target channel");
  if (!settings?.moderator_role_id) missing.push("Moderator role — run `/admin setmoderatorid`");
  if (!settings?.director_role_id) missing.push("Director role — run `/admin setdirectorid`");
  if (!settings?.ceo_role_id) missing.push("CEO role — run `/admin setceoid`");
  if (!settings?.registered_role_id) missing.push("Registered role — run `/admin setregisteredrole`");
  if (unconnectedTiers.length) missing.push(
    `Supporter tier role(s) — ${paidTiers.length - unconnectedTiers.length} of ${paidTiers.length} connected. ` +
    "Run `/admin setsupporterrole` with the role and tier number for:\n" +
    unconnectedTiers.map(t =>
      `  • **${t.number}** — ${t.title}${t.roleId ? " (its role was deleted)" : ""}`
    ).join("\n")
  );
  if (!teamCount) missing.push("No team slots exist yet — add them from the dashboard admin panel");

  if (!missing.length) return ephemeralReply("✅ Nothing missing — the server looks fully configured.");
  return ephemeralReply(`⚠️ **Setup checklist — ${missing.length} item(s) remaining:**\n${missing.map(m => `• ${m}`).join("\n")}`);
}

// DB-only: clears every guild-scoped Discord ID reference so a stale server's channel/role
// IDs don't linger after switching which Discord server the bot is invited to. Makes no
// Discord API calls itself and never touches staff_roles or player Discord IDs, since those
// are global user IDs, not scoped to any one guild. Team slots are deleted here (not in
// /admin wipe) because a slot's discord_role_id is only meaningful for the guild it was
// created in — switching servers invalidates every slot, so they get recreated from scratch.
// Supporter tier->role connections go for the same reason: the stored role id belongs to the
// old guild, and left behind it would have the sync granting a role that no longer exists.
async function adminDisconnect(userId: string, confirm: string) {
  const denied = await ceoGuard(userId);
  if (denied) return denied;
  if (confirm !== "CONFIRM DISCONNECT") return ephemeralReply('❌ Type exactly: "CONFIRM DISCONNECT"');

  const [settingsRes, teamsRes, matchesRes, categoriesRes, tierRolesRes] = await Promise.all([
    supabaseAdmin.from("league_settings").update({
      rules_channel_id: null, announcement_channel_id: null, match_category_anchor_id: null,
      match_category_id: null, draft_channel_id: null, clips_channel_id: null,
      moderator_role_id: null, director_role_id: null, ceo_role_id: null,
      registered_role_id: null, supporter_role_id: null, tournament_role_id: null,
      updated_at: new Date().toISOString(),
    }).not("id", "is", null),
    supabaseAdmin.from("teams").delete().not("id", "is", null),
    supabaseAdmin.from("matches").update({ discord_channel_id: null }).not("id", "is", null),
    supabaseAdmin.from("match_discord_categories").delete().not("id", "is", null),
    supabaseAdmin.from("patreon_tier_roles").delete().not("tier_title", "is", null),
  ]);

  // supabase-js resolves rather than throws on a failed write, so without this the command
  // would report success while stale guild IDs silently survived the switch.
  const failed = ([
    ["Channel/role settings", settingsRes],
    ["Team slots", teamsRes],
    ["Match channels", matchesRes],
    ["Match categories", categoriesRes],
    ["Supporter tier roles", tierRolesRes],
  ] as const).filter(([, res]) => res.error);

  if (failed.length) {
    return ephemeralReply(
      `⚠️ **Disconnect incomplete — ${failed.length} of 5 step(s) failed.** Stale Discord IDs may remain; fix the errors below and re-run.\n` +
      failed.map(([label, res]) => `• ${label}: ${res.error!.message}`).join("\n")
    );
  }

  return ephemeralReply("✅ Disconnected. All Discord channel/role/category references cleared and team slots removed — no changes were made in the Discord server itself. Run `/admin checklist` to see what to reconfigure.");
}

// Clears live game/season data so the website starts fresh, without touching staff roles,
// player registration, or any of the Discord-connection config /admin disconnect owns.
// Team slots (name, discord_role_id, logo) are preserved — only their season record resets —
// matching the website's own resetSeason(); deleting slots is /admin disconnect's job, not this one's.
// player_game_stats rows cascade-delete automatically with their parent match (DB constraint),
// regardless of clearHistory — clearHistory only additionally clears the completed-seasons archive.
async function adminWipe(userId: string, confirm: string, clearHistory: boolean) {
  const denied = await ceoGuard(userId);
  if (denied) return denied;
  if (confirm !== "CONFIRM WIPE") return ephemeralReply('❌ Type exactly: "CONFIRM WIPE"');

  await deleteMatchChannels();
  await voidAllPendingWagers();

  const { data: allPlayers } = await supabaseAdmin
    .from("players").select("discord_id").not("discord_id", "is", null);
  const realDiscordIds = (allPlayers ?? [])
    .map(p => p.discord_id as string)
    .filter(id => id && !id.startsWith("test_"));
  const { data: allTeams } = await supabaseAdmin.from("teams").select("discord_role_id");
  const guildRoles = await getGuildRoles();
  const roleIdsToStrip = [...new Set([
    ...guildRoles.filter(r =>
      r.name === "Drafted" || r.name === "Captain" || r.name === "EnteredDraft"
    ).map(r => r.id),
    ...(await tournamentRoleIdsToStrip(guildRoles)),
    ...(allTeams ?? []).map(t => t.discord_role_id).filter((id): id is string => !!id),
  ])];
  await stripRoleIdsFromMembers(realDiscordIds, roleIdsToStrip);

  await Promise.all([
    supabaseAdmin.from("sub_requests").delete().not("id", "is", null),
    supabaseAdmin.from("matches").delete().not("id", "is", null),
    supabaseAdmin.from("teams").update({ wins: 0, losses: 0, is_locked: false }).not("id", "is", null),
  ]);
  await supabaseAdmin.from("players").update({
    team_id: null, is_captain: false, draft_entered: false, draft_entered_at: null,
    in_active_draft: false, must_update_tracker: false,
  }).not("id", "is", null);
  await clearSeasonPool();
  await supabaseAdmin.from("accounts").update({
    coin_grant_pending_start: false, coin_grant_pending_weekly: false,
  }).not("id", "is", null);
  await supabaseAdmin.from("league_settings").update({
    draft_open: false, draft_signups_closed: false, draft_active: false, season_active: false,
    is_test_season: false, num_teams: 0, current_pick: 0, draft_phase: null,
    nominated_player_id: null, current_bid: null, current_bid_team_id: null, current_bid_time: null,
    pick_deadline: null, pending_start_coin_amount: 0,
    start_grant_expires_at: null, weekly_grant_expires_at: null,
    updated_at: new Date().toISOString(),
  }).not("id", "is", null);

  await setDraftChannelVisibility(false);

  if (clearHistory) await supabaseAdmin.from("seasons").delete().not("id", "is", null);

  return ephemeralReply(`✅ Wiped. Matches and season/draft state cleared, team slots reset (kept, not deleted) — the website is a clean slate.${clearHistory ? " Completed-season history was also cleared." : " Completed-season history was preserved (pass clear_history:true to also clear it)."}`);
}

async function openRound(userId: string, roundOverride?: number) {
  const denied = await adminGuard(userId);
  if (denied) return denied;

  // Only consider matches that don't have a channel yet
  const { data: pending } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, round, match_number, stage, scheduled_at")
    .eq("status", "scheduled")
    .is("discord_channel_id", null)
    .not("home_team_id", "is", null)
    .not("away_team_id", "is", null);

  if (!pending?.length) return ephemeralReply("❌ No upcoming matches without channels found.");

  // Use provided round or auto-detect: lowest round number that has no channels yet
  const targetRound = roundOverride ?? Math.min(...pending.map(m => m.round));
  const matches = pending.filter(m => m.round === targetRound);

  if (!matches.length) return ephemeralReply(`❌ No matches found for round ${targetRound}.`);

  const teamIds = [...new Set(matches.flatMap(m => [m.home_team_id!, m.away_team_id!]))];
  const { data: teamsData } = await supabaseAdmin.from("teams").select("id, name").in("id", teamIds);
  const teamNameById: Record<string, string> = {};
  teamsData?.forEach(t => { teamNameById[t.id] = t.name; });

  const allTeamNames = [...new Set(
    matches.flatMap(m => [teamNameById[m.home_team_id!], teamNameById[m.away_team_id!]]).filter(Boolean)
  )];

  // One league_settings read feeds both the channel context and the staff role IDs,
  // and ensureRolesWithList' own role fetch doubles as ctx.guildRoles.
  const [settings, { roles: guildRoles }, existingChannels, allMatchRows] = await Promise.all([
    supabaseAdmin
      .from("league_settings")
      .select(LEAGUE_SETTINGS_CHANNEL_COLUMNS)
      .single<LeagueSettingsRow<RoundBestOfConfig>>()
      .then(r => r.data),
    ensureRolesWithList(allTeamNames),
    getGuildChannels(),
    supabaseAdmin.from("matches").select("stage, round").then(r => r.data ?? []),
  ]);
  const maxRoundByStage: Record<string, number> = {};
  allMatchRows.forEach((m: { stage: string; round: number }) => {
    maxRoundByStage[m.stage] = Math.max(maxRoundByStage[m.stage] ?? 0, m.round);
  });
  const ctx: MatchChannelContext = {
    categoryCache:  new Map(),
    ...channelContext<RoundBestOfConfig>(settings),
    existingChannels,
    guildRoles,
    maxRoundByStage,
    staffRoleIds: staffRoleIdsFrom(settings),
  };

  let created = 0;
  let skipped = 0;
  let firstError: string | undefined;
  for (const m of matches) {
    const h = teamNameById[m.home_team_id!];
    const a = teamNameById[m.away_team_id!];
    if (!h || !a) continue;
    const result = await createMatchChannel(h, a, targetRound, ctx, {
      round: m.round, stage: m.stage, matchNumber: m.match_number,
      homeTeamId: m.home_team_id!, awayTeamId: m.away_team_id!, matchId: m.id,
      scheduledAt: (m as { scheduled_at?: string | null }).scheduled_at ?? null,
    });
    if (result.created) {
      created++;
    } else if (result.skipped) {
      skipped++;
    } else if (result.error && !firstError) {
      firstError = result.error;
    }
  }

  if (firstError && created === 0 && skipped === 0) return ephemeralReply(`❌ ${firstError}`);
  const parts: string[] = [];
  if (created > 0) parts.push(`✅ Created **${created}** channel${created === 1 ? "" : "s"} for Round ${targetRound}`);
  if (skipped > 0) parts.push(`ℹ️ **${skipped}** already exist`);
  if (firstError) parts.push(`⚠️ ${firstError}`);
  return ephemeralReply(parts.join(" · ") || "ℹ️ Nothing to do.");
}

// Format-agnostic auto channel creation. Opens a Discord channel for every
// scheduled match that is "ready": both teams are assigned AND neither team has
// an unplayed (scheduled) match in an EARLIER round of the same stage — i.e.
// both teams have finished the round that gates this one. This covers group /
// round-robin (a round-N+1 match opens once both its teams finish round N),
// Swiss, and bracket first-rounds after a stage transition. Idempotent: matches
// that already have a channel are skipped, and createMatchChannel creates the
// match's category lazily only if one doesn't already exist. Called after every
// match report and every round/stage generation, replacing the need for /openround.
export async function openReadyMatchChannels(opts?: { ignoreScheduleDeadline?: boolean }): Promise<GuildRole[] | null> {
  const ignoreScheduleDeadline = opts?.ignoreScheduleDeadline ?? false;

  // Nothing opens before the event actually starts. The bracket is built up to 30
  // minutes early, and this is reached from execReportMatchResult — so without
  // this a team disqualified during that window would open a 10-minute check-in
  // window for the whole opening round, which expires before the start time and
  // has processExpiredCheckIns disqualify everyone on the first live tick.
  // execStartSeason sets season_active before its own call below, so a real start
  // is unaffected, as is a manual season, which is always active by this point.
  if (!(await isSeasonActive())) return null;

  const { data: allMatches } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, round, match_number, stage, status, discord_channel_id, scheduled_at, admin_scheduled, home_checked_in, away_checked_in, checkin_deadline");
  if (!allMatches?.length) return null;

  // Load round schedules. Always gate channels on schedule + previous deadline.
  // Works for both tournament-based seasons (keyed by tournament_id) and standalone
  // seasons (tournament_id IS NULL).
  // One read for all three consumers — the gating flags here, the channel context
  // below, and the staff role IDs that getStaffRoleIds() would have fetched again.
  const { data: ls } = await supabaseAdmin
    .from("league_settings")
    .select(LEAGUE_SETTINGS_CHANNEL_COLUMNS)
    .single<LeagueSettingsRow<RoundBestOfConfig>>();
  const { activeTournamentId, round1ManualStartPending } = readyGating(ls);

  // The season's opening stage — round 1 of this stage waits for an explicit admin
  // "Start Round" click instead of opening the instant its schedule is set, so a
  // scheduling mistake on round 1 can still be corrected before anything goes live.
  const presentStages = new Set(allMatches.map((m) => canonicalStage(m.stage as string)));
  const firstStage = STAGE_ORDER.find((s) => presentStages.has(s));

  const scheduleMap = new Map<string, { play_at: string; deadline_at: string }>();
  {
    const schedQuery = activeTournamentId
      ? supabaseAdmin.from("round_schedules").select("stage, round, play_at, deadline_at").eq("tournament_id", activeTournamentId)
      : supabaseAdmin.from("round_schedules").select("stage, round, play_at, deadline_at").is("tournament_id", null);
    const { data: schedules } = await schedQuery;
    for (const s of schedules ?? []) {
      scheduleMap.set(`${s.stage}:${s.round}`, {
        play_at: s.play_at as string,
        deadline_at: s.deadline_at as string,
      });
    }
  }

  const now = Date.now();
  const isTournamentMode = !!activeTournamentId;

  const blockedByEarlierRound = (m: (typeof allMatches)[number]) => {
    const check = (teamId: string) =>
      allMatches.some((x) =>
        x.stage === m.stage && x.round < m.round && x.status === "scheduled" &&
        (x.home_team_id === teamId || x.away_team_id === teamId),
      );
    return check(m.home_team_id!) || check(m.away_team_id!);
  };

  // Tournament check-in: open a 10-minute window for each newly-ready match.
  // Channels are then created (below) only once both teams have checked in.
  if (isTournamentMode) {
    for (const m of allMatches) {
      if (m.status !== "scheduled" || m.discord_channel_id || !m.home_team_id || !m.away_team_id) continue;
      if (m.checkin_deadline) continue;
      if (blockedByEarlierRound(m)) continue;
      if (isBracketReset(m)) continue;
      // Written back onto the in-memory row: the ready filter below reads this same
      // array, which was fetched before this loop, so without it a match whose window
      // opens right now would wait a whole pinger tick for its channel.
      const deadline = await openCheckInForMatch(m.id, m.stage, m.round);
      if (deadline) m.checkin_deadline = deadline;
    }
  }

  const ready = allMatches.filter((m) => {
    if (m.status !== "scheduled" || m.discord_channel_id || !m.home_team_id || !m.away_team_id) return false;
    if (blockedByEarlierRound(m)) return false;

    // Tournaments: the channel opens with the check-in window, not once both teams
    // have checked in — a team with nowhere to talk to its opponent can't arrange the
    // series it is being asked to check in for. A round an admin gave a future time
    // opens at that time, because that is when its window opens too. The bracket
    // reset has no window and opens the instant it seats.
    if (isTournamentMode) return checkInWindowOpen(m);

    const cs = (m.stage as string).startsWith("group_") ? "group" : (m.stage as string);
    if (round1ManualStartPending && (m.round as number) === 1 && cs === firstStage) return false;
    if (!scheduleMap.has(`${cs}:${m.round}`)) return false;
    if (!ignoreScheduleDeadline && (m.round as number) > 1) {
      const prev = scheduleMap.get(`${cs}:${(m.round as number) - 1}`);
      if (prev && new Date(prev.deadline_at).getTime() > now) return false;
    }
    return true;
  });
  if (!ready.length) return null;

  const teamIds = [...new Set(ready.flatMap((m) => [m.home_team_id!, m.away_team_id!]))];
  const { data: teamsData } = await supabaseAdmin.from("teams").select("id, name").in("id", teamIds);
  const teamNameById: Record<string, string> = {};
  teamsData?.forEach((t) => { teamNameById[t.id] = t.name; });

  // ensureRolesWithList hands back the role list its own fetch already loaded, with
  // anything it just created folded in — so ctx.guildRoles still sees the new roles
  // without the second GET /guilds/{id}/roles this used to pay for.
  const [{ roles: guildRoles }, existingChannels] = await Promise.all([
    ensureRolesWithList([...new Set(Object.values(teamNameById))]),
    getGuildChannels(),
  ]);
  const maxRoundByStage: Record<string, number> = {};
  allMatches.forEach((m) => {
    maxRoundByStage[m.stage] = Math.max(maxRoundByStage[m.stage] ?? 0, m.round);
  });
  const ctx: MatchChannelContext = {
    categoryCache: new Map(),
    ...channelContext<RoundBestOfConfig>(ls),
    existingChannels,
    guildRoles,
    maxRoundByStage,
    staffRoleIds: staffRoleIdsFrom(ls),
  };

  for (const m of ready) {
    const h = teamNameById[m.home_team_id!];
    const a = teamNameById[m.away_team_id!];
    if (!h || !a) continue;
    const cs = (m.stage as string).startsWith("group_") ? "group" : (m.stage as string);
    const schedEntry = scheduleMap.get(`${cs}:${m.round}`);
    const pinned = !!(m as { admin_scheduled?: boolean }).admin_scheduled;
    const matchScheduledAt = (m as { scheduled_at?: string | null }).scheduled_at ?? null;
    const r = await createMatchChannel(h, a, m.round, ctx, {
      round: m.round, stage: m.stage, matchNumber: m.match_number,
      homeTeamId: m.home_team_id!, awayTeamId: m.away_team_id!, matchId: m.id,
      // A pinned match uses its own fixed time; otherwise the round window start.
      scheduledAt: pinned && matchScheduledAt ? matchScheduledAt : (schedEntry?.play_at ?? matchScheduledAt),
      adminScheduled: pinned,
    });
    if (!r.created && r.error) console.error("[openReadyMatchChannels]", r.error);
    if (r.created && isTournamentMode && !m.checkin_deadline) {
      // Only for a match with no check-in window — i.e. the bracket reset. Everything
      // else was told about this match by openCheckInForMatch ("Check in now!" or
      // "Match scheduled") in the loop above, and the channel now opens at the same
      // moment, so a second push would land on top of the first one.
      const notifBase = { url: "/dashboard/my-team", tag: "match-ready", category: "tournament" as const };
      pushToTeam(m.home_team_id!, { ...notifBase, title: "Match Ready!", body: `Your match vs ${a} is ready. Head to My Team to get started.` }).catch(() => {});
      pushToTeam(m.away_team_id!, { ...notifBase, title: "Match Ready!", body: `Your match vs ${h} is ready. Head to My Team to get started.` }).catch(() => {});
    }
    await sleep(DISCORD_PACE_MS);
  }
  // Handed back for callers that would otherwise re-fetch the guild's roles the
  // moment this returns. createMatchChannel pushes anything it created into this
  // same array, so it is what a fresh fetch would give them.
  return guildRoles;
}

// ─── Tournament check-in ────────────────────────────────────────────────────────

const CHECKIN_WINDOW_MS = 10 * 60 * 1000;

// The DE bracket reset is the same series continuing — both teams are standing in
// the grand final's channel at the moment it seats. A fresh check-in window there
// opens and expires against two teams who have no reason to go looking for one,
// which is how a reset got double-forfeited. It skips check-in entirely: no window
// is opened for it, its channel opens the instant it seats, and the sweep below
// leaves alone any reset already carrying a deadline from before this rule.
//
// DE_GF match 2 is the only match_number 2 any format builds (app/lib/bracket.ts),
// so the pair identifies the reset on its own.
const isBracketReset = (m: { stage: string | null; match_number: number }): boolean =>
  m.stage === DE_GF && m.match_number === 2;

// Whether a tournament match's check-in window has opened. This — not "both teams
// checked in" — is what gates the channel: teams need somewhere to coordinate
// before they check in, not after. Monotone once true, including past the deadline,
// so a match the window already closed on keeps its channel.
const checkInWindowOpen = (m: {
  stage: string | null;
  match_number: number;
  checkin_deadline: string | null;
}): boolean => {
  if (isBracketReset(m)) return true;
  if (!m.checkin_deadline) return false;
  return Date.now() >= new Date(m.checkin_deadline).getTime() - CHECKIN_WINDOW_MS;
};

export type CheckInOutcome =
  | {
      ok: true;
      alreadyIn: boolean;
      bothIn: boolean;
      isHome: boolean;
      deadline: number;
      homeTeamId: string;
      awayTeamId: string;
      discordChannelId: string | null;
    }
  | { ok: false; error: string };

// The single place a team's check-in is validated and written. The My Team action
// and the /checkin slash command both go through it, so the two can't drift on what
// the window means or on how started_at gets stamped. Callers own the permission
// question (who may act for this team) and the messaging; this owns the rules.
export async function checkInTeam(matchId: string, teamId: string): Promise<CheckInOutcome> {
  const { data: m } = await supabaseAdmin.from("matches")
    .select("status, stage, match_number, home_team_id, away_team_id, checkin_deadline, home_checked_in, away_checked_in, discord_channel_id")
    .eq("id", matchId).maybeSingle();
  if (!m) return { ok: false, error: "Match not found." };
  if (m.status !== "scheduled") return { ok: false, error: "That match is already finished." };
  if (teamId !== m.home_team_id && teamId !== m.away_team_id)
    return { ok: false, error: "Your team isn't in that match." };
  if (isBracketReset(m))
    return { ok: false, error: "The bracket reset has no check-in — both teams are already here. Just play it." };
  if (!m.checkin_deadline) return { ok: false, error: "Check-in hasn't opened yet." };

  const deadline = new Date(m.checkin_deadline as string).getTime();
  const now = Date.now();
  if (now < deadline - CHECKIN_WINDOW_MS) return { ok: false, error: "Check-in hasn't opened yet." };
  if (now > deadline) return { ok: false, error: "The check-in window has closed." };

  const isHome = teamId === m.home_team_id;
  const alreadyIn = !!(isHome ? m.home_checked_in : m.away_checked_in);
  const base = {
    ok: true as const, alreadyIn, isHome, deadline,
    homeTeamId: m.home_team_id as string,
    awayTeamId: m.away_team_id as string,
    discordChannelId: (m.discord_channel_id as string | null) ?? null,
  };
  if (alreadyIn) return { ...base, bothIn: !!(m.home_checked_in && m.away_checked_in) };

  // Selected back so bothIn reflects the row after this write rather than the read
  // above — the opponent may have checked in between the two, and a caller told
  // "still waiting on them" would be announcing the wrong thing to the channel.
  const { data: after } = await supabaseAdmin.from("matches")
    .update({ [isHome ? "home_checked_in" : "away_checked_in"]: true })
    .eq("id", matchId).eq("status", "scheduled")
    .select("home_checked_in, away_checked_in").maybeSingle();
  if (!after) return { ok: false, error: "That match is already finished." };

  // Stamped by its own conditional update rather than from a read of the other
  // team's flag: such a read predates this write, so two captains checking in at
  // once would each see the other as not-yet-in and nobody would stamp the clock.
  // Kept separate from the boolean write so a deploy landing before the migration
  // breaks the clock rather than check-in itself.
  await supabaseAdmin.from("matches")
    .update({ started_at: new Date().toISOString() })
    .eq("id", matchId).eq("home_checked_in", true).eq("away_checked_in", true).is("started_at", null);

  return { ...base, bothIn: !!(after.home_checked_in && after.away_checked_in) };
}

type CheckedIn = Extract<CheckInOutcome, { ok: true }>;

// The channel's "Checked in" line, shared by /checkin and the My Team button so a
// team checking in on the website still tells the opponent in the channel.
async function checkInAnnouncement(result: CheckedIn): Promise<{ myName: string; oppName: string; post: ChannelPost }> {
  const myTeamId = result.isHome ? result.homeTeamId : result.awayTeamId;
  const oppTeamId = result.isHome ? result.awayTeamId : result.homeTeamId;
  const [{ data: myTeam }, { data: oppTeam }, roles] = await Promise.all([
    supabaseAdmin.from("teams").select("name").eq("id", myTeamId).single(),
    supabaseAdmin.from("teams").select("name").eq("id", oppTeamId).single(),
    getGuildRoles(),
  ]);
  const myName = myTeam?.name ?? "Your team";
  const oppName = oppTeam?.name ?? "the other team";
  const post = checkInPost({
    teamName: myName,
    teamPing: teamPing(myName, roles),
    oppPing: teamPing(oppName, roles),
    bothIn: result.bothIn,
  });
  return { myName, oppName, post };
}

/**
 * Posts a website check-in to the match channel. A repeat press posts nothing,
 * the same as a repeat /checkin. The channel ID is read fresh because the caller
 * may have just opened the channel, after checkInTeam read the row.
 */
export async function postCheckInToChannel(matchId: string, result: CheckedIn): Promise<void> {
  if (result.alreadyIn) return;
  const { data: m } = await supabaseAdmin
    .from("matches").select("discord_channel_id").eq("id", matchId).maybeSingle();
  const channelId = (m?.discord_channel_id as string | null) ?? null;
  if (!channelId) return;
  const { post } = await checkInAnnouncement(result);
  await sendChannelMessage(channelId, post.content, post.embeds, post.allowed_mentions);
}

// /checkin — the same check-in as the My Team button, from the match's own channel.
// Teams now sit in that channel while check-in is still outstanding (it opens with
// the window), so making them leave for the website was the one step nobody did.
async function checkInCmd(userId: string, channelId: string) {
  // All three depend only on the invocation, so they go out together — the command
  // answers Discord inline and has three seconds for everything.
  const [{ data: me }, isTournament, { data: here }] = await Promise.all([
    supabaseAdmin.from("players").select("team_id").eq("discord_id", userId).maybeSingle(),
    isTournamentActive(),
    // In a match channel the channel names the match, so there is nothing to resolve.
    channelId
      ? supabaseAdmin.from("matches").select("id, home_team_id, away_team_id")
          .eq("discord_channel_id", channelId).eq("status", "scheduled").maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  // Checked before the channel is consulted: a standalone season's matches have
  // channels too, and checkInTeam would answer one of those with "check-in hasn't
  // opened yet" — promising a window that is never going to open.
  if (!isTournament) return ephemeralReply("❌ Check-in only applies to tournament matches.");
  if (!me?.team_id) return ephemeralReply("❌ You're not on a team.");
  const teamId = me.team_id as string;

  // The channel query is scoped to a scheduled match, so a miss is either "not a
  // match channel" or "a match channel whose match is already under way" — the
  // reply has to read true for both.
  if (!here)
    return ephemeralReply("❌ Run `/checkin` in your match's own channel — this one has no match waiting on check-in.");
  if (here.home_team_id !== teamId && here.away_team_id !== teamId)
    return ephemeralReply("❌ This isn't your match.");
  const matchId = here.id as string;

  const result = await checkInTeam(matchId, teamId);
  if (!result.ok) return ephemeralReply(`❌ ${result.error}`);

  const { myName, oppName, post } = await checkInAnnouncement(result);

  if (result.alreadyIn)
    return ephemeralReply(
      result.bothIn
        ? `✅ **${myName}** is already checked in, and so is **${oppName}** — you're clear to play.`
        : `✅ **${myName}** is already checked in. Still waiting on **${oppName}**.`,
    );

  // Only the success announcement is public; every refusal above stays private so a
  // shared match channel doesn't fill with one team's mistakes.
  const { content, embeds, allowed_mentions } = post;

  // Omitted when empty — no team here has a role — the way sendChannelMessage
  // already drops falsy content, so all three paths send the same shape.
  const maybeContent = content ? { content } : {};

  // Run in the match's channel, the reply *is* the announcement. Anywhere else,
  // confirm privately and post once in the channel — one visible message either way.
  if (channelId && channelId === result.discordChannelId)
    return { type: 4, data: { ...maybeContent, embeds, allowed_mentions } };
  if (result.discordChannelId)
    await sendChannelMessage(result.discordChannelId, content, embeds, allowed_mentions).catch(() => {});
  return { type: 4, data: { ...maybeContent, embeds, flags: 64, allowed_mentions } };
}

export async function isTournamentActive(): Promise<boolean> {
  const { data } = await supabaseAdmin.from("league_settings").select("active_tournament_id").maybeSingle();
  return !!(data?.active_tournament_id as string | null | undefined);
}

// The gate on every channel and check-in window: a bracket can exist before the
// event starts, and nothing may reach Discord until it does.
async function isSeasonActive(): Promise<boolean> {
  const { data } = await supabaseAdmin.from("league_settings").select("season_active").maybeSingle();
  return !!(data?.season_active as boolean | null | undefined);
}

// Scheduled play time of one round, if an admin set one.
async function roundPlayAt(stage: string, round: number): Promise<string | null> {
  const { data: ls } = await supabaseAdmin.from("league_settings").select("active_tournament_id").maybeSingle();
  const tid = (ls?.active_tournament_id as string | null) ?? null;
  const cs = stage.startsWith("group_") ? "group" : stage;
  const q = tid
    ? supabaseAdmin.from("round_schedules").select("play_at").eq("tournament_id", tid).eq("stage", cs).eq("round", round).maybeSingle()
    : supabaseAdmin.from("round_schedules").select("play_at").is("tournament_id", null).eq("stage", cs).eq("round", round).maybeSingle();
  const { data } = await q;
  return (data?.play_at as string | undefined) ?? null;
}

// Opens a 10-minute check-in window for a tournament match if one isn't open yet.
// A round an admin gave a future time opens then; anything else opens now.
// Returns the deadline it wrote, or null if it wrote none — the caller needs it to
// decide whether the channel can open in this same pass.
async function openCheckInForMatch(matchId: string, stage: string, round: number): Promise<string | null> {
  const { data: m } = await supabaseAdmin.from("matches").select("checkin_deadline, home_team_id, away_team_id").eq("id", matchId).maybeSingle();
  if (!m || m.checkin_deadline) return null;
  let deadlineMs = Date.now() + CHECKIN_WINDOW_MS;

  // Every round, not just round 1 of a stage. Reading only round 1 made a scheduled
  // later round a trap: My Team and the Schedule page show the round_schedules time,
  // while check-in opened the instant the matchup seated, so a player who trusted the
  // displayed time could be forfeited on a window that had already closed.
  //
  // With no schedule the window still opens now, which for round 1 of the first stage
  // is the moment execStartSeason builds the bracket: the tournament starting IS the
  // call to play. A past time falls through to now for the same reason it is not
  // honoured — play_at + window would already be expired, and processExpiredCheckIns
  // would forfeit both teams on a window nobody could have used.
  const scheduled = await roundPlayAt(stage, round);
  const scheduledMs = scheduled ? new Date(scheduled).getTime() : 0;
  if (scheduledMs > Date.now()) deadlineMs = scheduledMs + CHECKIN_WINDOW_MS;
  // Later rounds open immediately, so notify now and mark notified. Round 1 opens at
  // the scheduled stage start — processExpiredCheckIns sends the second, at-the-window
  // nudge when that arrives.
  const immediate = deadlineMs - CHECKIN_WINDOW_MS <= Date.now();
  const deadlineIso = new Date(deadlineMs).toISOString();
  await supabaseAdmin.from("matches")
    .update({ checkin_deadline: deadlineIso, checkin_notified: immediate })
    .eq("id", matchId);

  if (!m.home_team_id || !m.away_team_id) return deadlineIso;

  // A window opening in the future is announced NOW rather than only when it opens.
  // The at-the-window push depends on processExpiredCheckIns running inside a 10-minute
  // slice, which the daily Vercel cron will almost never hit — without this, round 1 of
  // every stage would DQ teams on a window nobody was told about. No absolute time in the
  // body: pushes are rendered server-side and there's no canonical league timezone, so it
  // points at the page, which shows the opening time in the viewer's own zone.
  const payload = immediate
    ? { title: "Check in now!", body: "Your match is ready — check in within 10 minutes or forfeit.", url: "/dashboard/my-team", tag: "checkin", category: "tournament" as const }
    : { title: "Match scheduled", body: "Check-in opens when your match is due to start. Both teams have 10 minutes to check in or forfeit.", url: "/dashboard/my-team", tag: "checkin-soon", category: "tournament" as const };
  pushToTeam(m.home_team_id, payload).catch(() => {});
  pushToTeam(m.away_team_id, payload).catch(() => {});
  return deadlineIso;
}

// Creates the match's Discord channel once its check-in window is open. Re-reads the
// row so it sees a deadline a caller just wrote.
export async function createChannelIfCheckInOpen(matchId: string): Promise<void> {
  const { data: m } = await supabaseAdmin.from("matches")
    .select("id, home_team_id, away_team_id, discord_channel_id, stage, round, match_number, scheduled_at, checkin_deadline")
    .eq("id", matchId).maybeSingle();
  if (!m || m.discord_channel_id || !m.home_team_id || !m.away_team_id) return;
  if (!checkInWindowOpen(m)) return;
  const [{ data: hTeam }, { data: aTeam }] = await Promise.all([
    supabaseAdmin.from("teams").select("name").eq("id", m.home_team_id).single(),
    supabaseAdmin.from("teams").select("name").eq("id", m.away_team_id).single(),
  ]);
  if (!hTeam || !aTeam) return;
  const r = await createMatchChannel(hTeam.name, aTeam.name, m.round, undefined, {
    round: m.round, stage: m.stage, matchNumber: m.match_number,
    homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, matchId: m.id,
    scheduledAt: (m as { scheduled_at?: string | null }).scheduled_at ?? null,
  });
  if (!r.created && r.error) console.error("[createChannelIfCheckInOpen]", r.error);
}

// Notifies teams when a check-in window opens (covers round 1 opening at stage start),
// and DQs matches whose window expired without both teams checking in. The team that
// checked in advances by forfeit; if neither did, the higher seed (home) advances.
export async function processExpiredCheckIns(): Promise<void> {
  if (!(await isTournamentActive())) return;
  const now = Date.now();
  // Fetched lazily on the first forfeit and reused for the rest: a wave of expired
  // check-ins is one guild-roles read, and a sweep that forfeits nothing pays none.
  // Every team here already has a channel, so its role predates the sweep.
  let sweepRoles: GuildRole[] | null = null;
  const { data: matches } = await supabaseAdmin.from("matches")
    .select("id, home_checked_in, away_checked_in, checkin_deadline, checkin_notified, status, home_team_id, away_team_id, stage, match_number")
    .eq("status", "scheduled")
    .not("checkin_deadline", "is", null)
    .not("home_team_id", "is", null)
    .not("away_team_id", "is", null);
  for (const m of matches ?? []) {
    if (isBracketReset(m)) continue;
    // Deliberately not gated on discord_channel_id. The channel now opens with the
    // check-in window rather than after it, so every match this sweep is meant to
    // police has one — skipping those would disable no-show forfeits outright. The
    // check below is the real guard and always was.
    if (m.home_checked_in && m.away_checked_in) continue;

    const deadline = new Date(m.checkin_deadline as string).getTime();
    const opensAt = deadline - CHECKIN_WINDOW_MS;

    // Window just opened (e.g. round 1 reaching its stage start) — notify both teams.
    if (now >= opensAt && now <= deadline && !m.checkin_notified) {
      await supabaseAdmin.from("matches").update({ checkin_notified: true }).eq("id", m.id);
      const payload = { title: "Check in now!", body: "Your match is ready — check in within 10 minutes or forfeit.", url: "/dashboard/my-team", tag: "checkin", category: "tournament" as const };
      if (m.home_team_id) pushToTeam(m.home_team_id, payload).catch(() => {});
      if (m.away_team_id) pushToTeam(m.away_team_id, payload).catch(() => {});
      continue;
    }

    if (deadline > now) continue; // still counting down

    // Expired — forfeit. Winner = the team that checked in (home if neither).
    const neither = !m.home_checked_in && !m.away_checked_in;
    const winnerIsHome = m.home_checked_in || neither;
    sweepRoles ??= await getGuildRoles();
    await execReportMatchResult(m.id, winnerIsHome ? 1 : 0, winnerIsHome ? 0 : 1, 0, true, false, sweepRoles);

    const winnerTeam = winnerIsHome ? m.home_team_id : m.away_team_id;
    const loserTeam = winnerIsHome ? m.away_team_id : m.home_team_id;
    if (loserTeam) pushToTeam(loserTeam, {
      title: "Match forfeited",
      body: neither
        ? "Neither team checked in within 10 minutes — your team was disqualified."
        : "Your team missed the 10-minute check-in and forfeited the match.",
      url: "/dashboard/my-team", tag: "checkin-dq", category: "tournament",
    }).catch(() => {});
    if (winnerTeam) pushToTeam(winnerTeam, {
      title: neither ? "Match forfeited" : "Opponent no-show — you advance!",
      body: neither
        ? "Neither team checked in. You advance as the higher seed."
        : "Your opponent missed check-in. You advance by forfeit.",
      url: "/dashboard/my-team", tag: "checkin-advance", category: "tournament",
    }).catch(() => {});
  }
}

// ─── Series finalization ────────────────────────────────────────────────────────

// Posts the result, then closes the match channel. Called once a series is
// genuinely over — after admin review on strict, immediately otherwise — so the
// channel outlives the review and an admin's rejection has somewhere to land.
export async function finalizeMatchAndCloseChannel(
  matchId: string,
  homeScore: number,
  awayScore: number,
): Promise<void> {
  try {
    await execReportMatchResult(matchId, homeScore, awayScore);
  } catch { /* best-effort — admin can still finalize manually */ }

  const { data: match } = await supabaseAdmin
    .from("matches").select("discord_channel_id").eq("id", matchId).maybeSingle();
  if (!match?.discord_channel_id) return;
  try {
    await deleteChannel(match.discord_channel_id);
    await supabaseAdmin.from("matches").update({ discord_channel_id: null }).eq("id", matchId);
  } catch { /* best-effort */ }
}

// Both teams have now agreed the score. On loose, and on strict where every
// replay player was recognised, that's the end of it. On strict with unmatched
// players the match goes to an admin instead — waiting until both teams have
// accepted means the admin sees every replay in the series at once rather than
// adjudicating the first bad one with the rest still missing.
// The return value tells a caller which of the two it was, so an acknowledgement
// can say "final" or "waiting on staff" truthfully instead of guessing. Callers
// that only need the side effects ignore it.
export async function finalizeAcceptedSeries(
  matchId: string,
  homeScore: number,
  awayScore: number,
): Promise<"finalized" | "pending_admin"> {
  const needsReview =
    (await getReplayAnalysisMode()) === "strict" && (await matchHasUnmatchedPlayers(matchId));

  if (!needsReview) {
    await finalizeMatchAndCloseChannel(matchId, homeScore, awayScore);
    return "finalized";
  }

  await supabaseAdmin
    .from("matches").update({ replay_review_status: "pending_admin" }).eq("id", matchId);

  pushToAdmins({
    title: "Replay Review Required",
    body: `Both teams accepted a ${homeScore}–${awayScore} series, but its replays contain unrecognised players.`,
    url: "/dashboard/admin",
    tag: "replay-review",
    testTournament: await isActiveTournamentTest(),
  }).catch(() => {});

  notifyMatchChannel(matchId, replayReviewPost(homeScore, awayScore)).catch(() => {});
  return "pending_admin";
}

// ─── Series report / confirm / dispute, shared with the website ─────────────────
//
// These live here rather than in a module of their own because
// app/dashboard/my-team/series-actions.ts already imports finalizeAcceptedSeries
// from this file — a separate module would have to import it back, and the cycle
// would break at runtime. series-actions.ts keeps the session read, the redirect
// and the revalidatePath calls and delegates the rest.
//
// They take actorDiscordId because a server action reads the session cookie and
// the bot has none.

async function teamIdOfDiscordId(discordId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("players").select("team_id").eq("discord_id", discordId).maybeSingle();
  return (data?.team_id as string | null) ?? null;
}

export type SeriesDecision = {
  error?: string;
  outcome?: "finalized" | "pending_admin";
  homeScore?: number;
  awayScore?: number;
};

// What the caller needs to acknowledge a report without re-querying: who the two
// teams were, and which replay names the resolver couldn't place. /report's
// private reply says both; the website's panel already has them on screen.
export type SeriesSubmission = {
  error?: string;
  homeName?: string;
  awayName?: string;
  oppName?: string;
  unmatchedNames?: string[];
};

// Reporting a series, shared with /report for the same reason as the three cores
// below.
//
// Every write sits under the last gate, so a refused report leaves the match
// exactly as it found it. That is what lets /report parse a whole series of
// replays — and check the score they add up to — before committing any of it,
// while the website's panel keeps persisting each replay as its slot is filled.
export async function submitSeriesResultCore(args: {
  matchId: string;
  actorDiscordId: string;
  homeWins: number;
  awayWins: number;
  games?: SubmittedGame[];
}): Promise<SeriesSubmission> {
  const teamId = await teamIdOfDiscordId(args.actorDiscordId);
  if (!teamId) return { error: "Not on a team" };

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, home_score, score_confirmed, pending_home_score, score_submitted_by_team_id, result_reported_at, checkin_deadline, home_checked_in, away_checked_in, discord_channel_id")
    .eq("id", args.matchId)
    .single();

  if (!match) return { error: "Match not found" };
  const blocked = submissionBlocked(match, teamId);
  if (blocked) return { error: blocked };
  if (await isScoreDisputed(args.matchId))
    return { error: "This match is disputed — staff will record the result" };
  const checkIn = checkInGate(match);
  if (checkIn) return { error: checkIn };

  if (!Number.isInteger(args.homeWins) || !Number.isInteger(args.awayWins) ||
      args.homeWins < 0 || args.awayWins < 0)
    return { error: "Scores must be non-negative whole numbers." };
  const bestOf = await getBestOfForMatch(args.matchId);
  const boError = validateSeriesScore(args.homeWins, args.awayWins, bestOf);
  if (boError) return { error: boError };

  // A stats-disabled event reports the series score only. Dropping the games
  // here (before the identity gate) means a stale client that still holds
  // uploaded replays submits a plain score instead of failing certification.
  let games = (await isStatsTrackingEnabled()) ? args.games ?? [] : [];

  // Guard against a replay already committed to a different match.
  const replayIds = games.map((g) => g.replayId).filter((id): id is string => !!id);
  if (replayIds.length) {
    const { data: existing } = await supabaseAdmin
      .from("player_game_stats")
      .select("replay_id, match_id")
      .in("replay_id", replayIds);
    if ((existing ?? []).some((r) => r.match_id !== args.matchId))
      return { error: "One of these replays was already uploaded for another match." };
  }

  // Swaps in server-persisted, resolver-checked stats. Doesn't block: the
  // loose/strict mode decides what happens to a series with unmatched players,
  // and it decides after the opponent has accepted.
  const gate = await resolveSubmittedGames(args.matchId, games);
  games = gate.games;

  const { error } = await supabaseAdmin
    .from("matches")
    .update({
      pending_home_score:         args.homeWins,
      pending_away_score:         args.awayWins,
      score_submitted_by_team_id: teamId,
      score_confirmed:            false,
      score_submitted_at:         new Date().toISOString(),
      // One-way betting latch — a retraction clears everything else on this row,
      // but the score is already public in the match channel by then.
      result_reported_at:         match.result_reported_at ?? new Date().toISOString(),
    })
    .eq("id", args.matchId);

  if (error) return { error: error.message };

  // A resubmission supersedes any earlier rejection: the new claim gets its own
  // confirm/reject round, so the old one must not leave a Dispute button behind.
  await clearScoreDispute(args.matchId);

  // Best-effort — identity_status is a visibility column, not load-bearing for
  // submission, and must not fail the whole request if the migration adding it
  // hasn't been run against this DB yet. Supabase returns query errors in the
  // result rather than throwing, so this is deliberately fire-and-forget.
  try {
    await supabaseAdmin.from("matches").update({ identity_status: gate.identityStatus }).eq("id", args.matchId);
  } catch {
    // ignored — see comment above
  }

  // Persist replay stats now that the series is being submitted (replace any prior set).
  try {
    await supabaseAdmin.from("player_game_stats").delete().eq("match_id", args.matchId);
    const rows = games.flatMap((g) =>
      g.stats.map((s) => ({
        player_id: s.player_id,
        match_id: args.matchId,
        game_number: g.gameNumber,
        replay_id: g.replayId,
        replay_name: s.replay_name,
        goals: s.goals,
        assists: s.assists,
        saves: s.saves,
        shots: s.shots,
        score: s.score,
        demos: s.demos,
        demoed: s.demoed,
      })),
    );
    if (rows.length) await supabaseAdmin.from("player_game_stats").insert(rows);
  } catch { /* best-effort */ }

  // Read off the games actually being submitted rather than through
  // getUnmatchedByGame, which is keyed on the match and would also pick up rows
  // left by a retracted attempt. A null player_id is the same predicate the
  // analysis used, and it respects an admin who has since mapped a name by hand.
  const unmatchedNames = games.flatMap((g) =>
    g.stats.filter((s) => !s.player_id).map((s) => s.replay_name),
  );

  // Outside the notify's try: the caller acknowledges the report with these
  // names whether or not the channel post lands.
  const otherTeamId = teamId === match.home_team_id ? match.away_team_id : match.home_team_id;
  const [{ data: myTeam }, { data: otherTeam }] = await Promise.all([
    supabaseAdmin.from("teams").select("name").eq("id", teamId).single(),
    supabaseAdmin.from("teams").select("name").eq("id", otherTeamId).single(),
  ]);
  const iAmHome = teamId === match.home_team_id;
  const homeName = (iAmHome ? myTeam?.name : otherTeam?.name) as string | undefined;
  const awayName = (iAmHome ? otherTeam?.name : myTeam?.name) as string | undefined;

  try {
    if (myTeam?.name && otherTeam?.name) {
      await notifyMatchChannel(args.matchId, seriesSubmittedPost({
        teamName: myTeam.name,
        oppPing: teamPing(otherTeam.name, await getGuildRoles()),
        homeName: homeName!,
        awayName: awayName!,
        homeWins: args.homeWins,
        awayWins: args.awayWins,
        unmatchedNames,
        replayAnalysisMode: unmatchedNames.length ? await getReplayAnalysisMode() : undefined,
      }), match.discord_channel_id as string | null);
    }
  } catch { /* best-effort */ }

  // No staff push here. A submission is the routine case: the opponent confirms
  // it, or processExpiredScoreConfirmations auto-finalises it in 5-15 minutes, and
  // either way staff have nothing to do. Pinging them on every submission buried
  // the cases that do need them. Staff are notified when a match actually stalls:
  // finalizeAcceptedSeries pushes "Replay Review Required" when strict mode finds
  // unrecognised players. The submission is still visible in the admin panel's
  // pending list the whole time.

  return { homeName, awayName, oppName: otherTeam?.name as string | undefined, unmatchedNames };
}

export async function confirmSeriesResultCore(args: {
  matchId: string;
  actorDiscordId: string;
}): Promise<SeriesDecision> {
  const teamId = await teamIdOfDiscordId(args.actorDiscordId);
  if (!teamId) return { error: "Not on a team" };

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, pending_home_score, pending_away_score, score_submitted_by_team_id, home_score, discord_channel_id")
    .eq("id", args.matchId)
    .single();

  if (!match) return { error: "Match not found" };
  if (match.home_team_id !== teamId && match.away_team_id !== teamId)
    return { error: "Your team is not in this match" };
  if (match.home_score !== null) return { error: "This match is already finalised" };
  if (match.pending_home_score === null) return { error: "No pending result to confirm" };
  if (match.score_submitted_by_team_id === teamId)
    return { error: "You cannot confirm your own submission — wait for the opposing captain" };
  if (await isScoreDisputed(args.matchId))
    return { error: "This match is disputed — staff will record the result" };

  const { error } = await supabaseAdmin
    .from("matches")
    .update({ score_confirmed: true })
    .eq("id", args.matchId);
  if (error) return { error: error.message };

  // The teams have agreed, so any earlier rejection is spent. Left behind, it
  // would offer a Dispute button on a match that is already settled.
  await clearScoreDispute(args.matchId);

  const outcome = await finalizeAcceptedSeries(
    args.matchId, match.pending_home_score!, match.pending_away_score!,
  );
  return { outcome, homeScore: match.pending_home_score!, awayScore: match.pending_away_score! };
}

// Either team in the match may clear a pending submission — that is the website's
// rule and it stays the rule here. The bot narrows it on the way in, offering
// /reject series only for a score the *other* team submitted.
export async function cancelSeriesSubmissionCore(args: {
  matchId: string;
  actorDiscordId: string;
}): Promise<SeriesDecision> {
  const teamId = await teamIdOfDiscordId(args.actorDiscordId);
  if (!teamId) return { error: "Not on a team" };

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, home_score, pending_home_score, pending_away_score, score_submitted_by_team_id, discord_channel_id")
    .eq("id", args.matchId)
    .single();

  if (!match) return { error: "Match not found" };
  if (match.home_team_id !== teamId && match.away_team_id !== teamId)
    return { error: "Your team is not in this match" };
  if (match.home_score !== null) return { error: "This match is already finalised" };

  const homeScore = match.pending_home_score as number | null;
  const awayScore = match.pending_away_score as number | null;

  const { error } = await supabaseAdmin
    .from("matches")
    .update({
      pending_home_score:         null,
      pending_away_score:         null,
      score_submitted_by_team_id: null,
      score_confirmed:            false,
      score_submitted_at:         null,
    })
    .eq("id", args.matchId);
  if (error) return { error: error.message };

  // Record the rejection so the submitting team has something to dispute.
  //
  // Only when the actor is the *other* team. Either team may clear a pending
  // submission, and a team retracting its own typo has rejected nothing — giving
  // it a Dispute button there would let it escalate against itself.
  //
  // The scores go in score_rejected_* rather than staying in pending_*, which the
  // update above has just cleared: processExpiredScoreConfirmations adopts any
  // lingering pending score as final once its window lapses.
  //
  // Separate, best-effort update for the same reason identity_status is one in
  // series-actions.ts — an unknown column makes PostgREST reject the whole
  // statement, so folding these into the update above would break rejection
  // entirely on a database where score-dispute-migration.sql has not run.
  const rejectedSomeoneElse =
    match.score_submitted_by_team_id !== null && match.score_submitted_by_team_id !== teamId;

  if (rejectedSomeoneElse) {
    try {
      await supabaseAdmin
        .from("matches")
        .update({
          score_rejected_by_team_id: teamId,
          score_rejected_at:         new Date().toISOString(),
          score_rejected_home:       homeScore,
          score_rejected_away:       awayScore,
        })
        .eq("id", args.matchId);
    } catch { /* pre-migration database — rejection still works, dispute is unavailable */ }
  }

  try {
    const otherTeamId = teamId === match.home_team_id ? match.away_team_id : match.home_team_id;
    const [{ data: myTeam }, { data: otherTeam }] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", teamId).single(),
      supabaseAdmin.from("teams").select("name").eq("id", otherTeamId).single(),
    ]);
    if (myTeam?.name && otherTeam?.name) {
      await notifyMatchChannel(args.matchId, seriesRejectedPost({
        teamName: myTeam.name,
        oppPing: teamPing(otherTeam.name, await getGuildRoles()),
      }), match.discord_channel_id as string | null);
    }
  } catch { /* best-effort */ }

  return { homeScore: homeScore ?? undefined, awayScore: awayScore ?? undefined };
}

// The rejected team stands by its score. This is the only path in the reporting
// flow that notifies staff, and the point of the two rounds: one rejection is
// usually a typo, so it stays between the teams, while a team insisting after a
// rejection means they cannot settle it themselves.
//
// Shared with the bot's /dispute, which is why it takes actorDiscordId like its
// two siblings above: the standing check has to be the same whether the escalation
// comes from the My Team panel or from a slash command.
export async function disputeSeriesResultCore(args: {
  matchId: string;
  actorDiscordId: string;
}): Promise<SeriesDecision> {
  const teamId = await teamIdOfDiscordId(args.actorDiscordId);
  if (!teamId) return { error: "Not on a team" };

  const rejection = await getScoreDisputeState(args.matchId);
  if (!rejection.rejectedByTeamId) return { error: "There is no rejected result to dispute" };
  if (rejection.disputedAt) return { error: "This result is already disputed — staff are reviewing it" };

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, home_score, pending_home_score, discord_channel_id")
    .eq("id", args.matchId)
    .single();

  if (!match) return { error: "Match not found" };
  if (match.home_team_id !== teamId && match.away_team_id !== teamId)
    return { error: "Your team is not in this match" };
  if (match.home_score !== null) return { error: "This match is already finalised" };
  // The rejecting team cannot dispute its own rejection; only the team whose
  // submission was thrown out can escalate.
  if (rejection.rejectedByTeamId === teamId)
    return { error: "You rejected this result — only the submitting team can dispute it" };
  // A resubmission supersedes the rejection: the teams are talking again, and the
  // new claim has its own confirm/reject round to go through.
  if (match.pending_home_score !== null)
    return { error: "A new result has been submitted — that one has to be settled first" };

  const { error } = await supabaseAdmin
    .from("matches")
    .update({ score_disputed_at: new Date().toISOString() })
    .eq("id", args.matchId);
  if (error) return { error: error.message };

  const homeScore = rejection.rejectedHome ?? 0;
  const awayScore = rejection.rejectedAway ?? 0;

  try {
    const [{ data: myTeam }, modPing] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", teamId).single(),
      moderatorPing(),
    ]);
    if (myTeam?.name) {
      await notifyMatchChannel(args.matchId, seriesEscalatedPost({
        teamName: myTeam.name,
        homeWins: homeScore,
        awayWins: awayScore,
        modPing,
      }), match.discord_channel_id as string | null);
    }
  } catch { /* best-effort */ }

  // Mutable, under its own category rather than the retired match_reporting one
  // — see AdminNotificationCategory for why the key had to change. What made the
  // old toggle dangerous was its label, not its existence: it promised to mute a
  // push on every submission, which no longer exists, so the only thing it
  // silenced was this. Named for what it is, muting it is a real choice staff can
  // make, and "Match Result Disputes" is the box that makes it.
  pushToAdmins({
    title: "Result Disputed",
    body: `Two teams can't agree on a ${homeScore}–${awayScore} series. Record the result in the Admin panel.`,
    url: "/dashboard/admin",
    tag: "match-reporting",
  }, "match_disputes").catch(() => {});

  return { outcome: "pending_admin", homeScore, awayScore };
}

// ─── Giving a match up ──────────────────────────────────────────────────────────
//
// Shared with `/forfeit` for the same reason as the four series cores above: a
// vote cast on My Team and one cast in the match channel have to count the same.
//
// It takes two players (one at 1v1 — see forfeitVotesRequired), and a vote is a
// row rather than a counter, so pressing again is idempotent instead of a second
// vote. Withdrawing is an explicit flag and never what a repeat press does: a
// deferred slash-command reply is ephemeral and takes a moment, which is exactly
// the gap a player fills by running the command again — and a toggle would answer
// that by quietly taking their vote back off the board.
export type ForfeitVoteResult = {
  error?: string;
  state?: "counted" | "already" | "withdrawn" | "forfeited";
  votes?: number;
  required?: number;
  teamName?: string;
  oppName?: string;
};

export async function castForfeitVoteCore(args: {
  matchId: string;
  actorDiscordId: string;
  withdraw?: boolean;
}): Promise<ForfeitVoteResult> {
  const { data: me } = await supabaseAdmin
    .from("players").select("id, team_id, username").eq("discord_id", args.actorDiscordId).maybeSingle();
  if (!me?.team_id) return { error: "Not on a team" };
  const teamId = me.team_id as string;
  const playerId = me.id as string;

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, home_score, score_confirmed, pending_home_score, score_submitted_by_team_id, checkin_deadline, home_checked_in, away_checked_in, discord_channel_id")
    .eq("id", args.matchId)
    .single();
  if (!match) return { error: "Match not found" };

  // Every gate lives here rather than in the surfaces. My Team only draws the
  // button in the reporting views, so it gates by what it renders; a slash
  // command has no such shape and would otherwise reach a match it has no
  // business ending.
  const blocked = forfeitBlocked(match, teamId);
  if (blocked) return { error: blocked };
  if (await isScoreDisputed(args.matchId))
    return { error: "This match is disputed — staff will record the result" };
  // The same gate reporting uses. Before both teams are in, the match hasn't
  // started and a no-show is the check-in sweeper's forfeit to award, not a
  // decision for one roster to take.
  const checkIn = checkInGate(match);
  if (checkIn) return { error: checkIn };

  // Counted against the team's *current* roster rather than the vote rows' own
  // team_id, so a player moved off the team or kicked after voting stops
  // counting toward it.
  const [teamSize, { data: rosterRows }] = await Promise.all([
    resolveTeamSize(),
    supabaseAdmin.from("players").select("id").eq("team_id", teamId).eq("status", "approved"),
  ]);
  const roster = (rosterRows ?? []).map((r) => r.id as string);
  if (!roster.includes(playerId)) return { error: "Not on a team" };
  const required = forfeitVotesRequired(teamSize, roster.length);

  const oppId = (match.home_team_id === teamId ? match.away_team_id : match.home_team_id) as string;
  const [{ data: mine }, myName, oppName] = await Promise.all([
    supabaseAdmin.from("match_forfeit_votes")
      .select("player_id").eq("match_id", args.matchId).eq("player_id", playerId).maybeSingle(),
    teamName(teamId),
    teamName(oppId),
  ]);
  const names = { teamName: myName ?? "Your team", oppName: oppName ?? "The other team" };

  const tally = async () => {
    const { data } = await supabaseAdmin
      .from("match_forfeit_votes").select("player_id")
      .eq("match_id", args.matchId).in("player_id", roster);
    return (data ?? []).length;
  };

  if (args.withdraw) {
    if (!mine) return { error: "You haven't voted to give this match up." };
    const { error } = await supabaseAdmin.from("match_forfeit_votes")
      .delete().eq("match_id", args.matchId).eq("player_id", playerId);
    if (error) return { error: error.message };
    return { state: "withdrawn", votes: await tally(), required, ...names };
  }

  const isNewVote = !mine;
  if (isNewVote) {
    // Upsert rather than insert: two presses from the same player landing
    // together would otherwise make one of them a primary-key error instead of
    // the no-op it is.
    const { error } = await supabaseAdmin
      .from("match_forfeit_votes")
      .upsert(
        { match_id: args.matchId, player_id: playerId, team_id: teamId },
        { onConflict: "match_id,player_id" },
      );
    if (error) return { error: error.message };
  }

  const votes = await tally();

  // Reached before the already-voted answer on purpose. A team at the threshold
  // whose report failed — a transient Supabase error, a missing RPC — would
  // otherwise be stuck: both votes are already cast, so no later press could
  // ever retry it.
  if (votes >= required) {
    const bestOf = await getBestOfForMatch(args.matchId);
    const { homeScore, awayScore } = forfeitScore(bestOf, match.home_team_id === teamId);
    // forfeit: true is what refunds every wager and leaves both ratings where
    // they were — the games were never played. skipRatingUpdate rides alongside
    // it as execDisqualifyTeam passes it, so the two paths that award a forfeit
    // read alike.
    const reported = await execReportMatchResult(args.matchId, homeScore, awayScore, 0, true, true);
    // Two teammates pressing at once both clear the threshold and both report.
    // The status predicate inside execReportMatchResult lets exactly one
    // through and answers the other with "already reported" — the match is
    // forfeited either way, so that is this caller's answer too. An opponent
    // confirming a score in the same moment lands here identically.
    if (!reported.ok && !/already reported/i.test(reported.message))
      return { error: reported.message };
    return { state: "forfeited", votes, required, ...names };
  }

  if (!isNewVote) return { state: "already", votes, required, ...names };

  // Public, and pinging only the forfeiting team: the vote this is waiting for
  // can only come from them. The other team reads it in the channel without
  // being pinged, which is the point of posting at all — a team cannot give a
  // match up quietly.
  try {
    await notifyMatchChannel(args.matchId, forfeitVotePost({
      playerName: (me.username as string | null) ?? "A player",
      teamPing: teamPing(names.teamName, await getGuildRoles()),
      votes,
      required,
    }), match.discord_channel_id as string | null);
  } catch { /* best-effort */ }

  return { state: "counted", votes, required, ...names };
}

export type ScoreDisputeState = {
  rejectedByTeamId: string | null;
  rejectedHome:     number | null;
  rejectedAway:     number | null;
  disputedAt:       string | null;
};

const NO_DISPUTE: ScoreDisputeState = {
  rejectedByTeamId: null, rejectedHome: null, rejectedAway: null, disputedAt: null,
};

// The one reader for the dispute columns, so every surface that needs them —
// the My Team panel, the admin list — goes through the same statement.
//
// Its own select, separate from whatever else the caller is fetching, for the
// usual reason: an unknown column makes PostgREST reject the whole statement, so
// a pre-migration database would take the caller's other columns down with it.
// All-null on failure, which is the "nothing rejected, nothing disputed" state a
// pre-migration database is genuinely in.
export async function getScoreDisputeState(matchId: string): Promise<ScoreDisputeState> {
  const { data } = await supabaseAdmin
    .from("matches")
    .select("score_rejected_by_team_id, score_rejected_home, score_rejected_away, score_disputed_at")
    .eq("id", matchId)
    .maybeSingle();
  const row = data as {
    score_rejected_by_team_id: string | null;
    score_rejected_home:       number | null;
    score_rejected_away:       number | null;
    score_disputed_at:         string | null;
  } | null;
  if (!row) return NO_DISPUTE;
  return {
    rejectedByTeamId: row.score_rejected_by_team_id,
    rejectedHome:     row.score_rejected_home,
    rejectedAway:     row.score_rejected_away,
    disputedAt:       row.score_disputed_at,
  };
}

// True once a match is with staff. Reporting is frozen from that point: letting
// a team submit or confirm afterwards would let them settle, by themselves, the
// disagreement they just escalated.
export async function isScoreDisputed(matchId: string): Promise<boolean> {
  return !!(await getScoreDisputeState(matchId)).disputedAt;
}

// Clears the rejection and dispute record. Called wherever a match leaves the
// disagreement behind — a fresh submission, a confirmation, an admin recording
// the result — so the flags never outlive the round they belong to and a later
// rejection starts from a clean slate.
//
// Best-effort and separate, like every other write to these columns: a
// pre-migration database has nothing to clear.
export async function clearScoreDispute(matchId: string): Promise<void> {
  try {
    await supabaseAdmin
      .from("matches")
      .update({
        score_rejected_by_team_id: null,
        score_rejected_at:         null,
        score_rejected_home:       null,
        score_rejected_away:       null,
        score_disputed_at:         null,
      })
      .eq("id", matchId);
  } catch { /* pre-migration database */ }
}

// ─── Score auto-confirm ─────────────────────────────────────────────────────────

const TOURNAMENT_SCORE_CONFIRM_WINDOW_MS = 5 * 60 * 1000;
const SEASON_SCORE_CONFIRM_WINDOW_MS = 15 * 60 * 1000;

// Auto-finalizes submitted series results the opposing team hasn't confirmed in time
// (15 minutes for a standalone season, 5 minutes for a discrete tournament). Same
// outcome as a manual confirm — the submitted score stands.
export async function processExpiredScoreConfirmations(): Promise<void> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("active_tournament_id").maybeSingle();
  const isTournament = !!(settings?.active_tournament_id as string | null | undefined);
  const windowMs = isTournament ? TOURNAMENT_SCORE_CONFIRM_WINDOW_MS : SEASON_SCORE_CONFIRM_WINDOW_MS;
  const cutoff = new Date(Date.now() - windowMs).toISOString();
  const { data: matches } = await supabaseAdmin
    .from("matches")
    .select("id, pending_home_score, pending_away_score, home_team_id, away_team_id, score_submitted_by_team_id")
    .not("pending_home_score", "is", null)
    .is("home_score", null)
    .eq("score_confirmed", false)
    .not("score_submitted_at", "is", null)
    .lte("score_submitted_at", cutoff);
  for (const m of matches ?? []) {
    // Atomic claim: only the caller that flips score_confirmed false→true proceeds,
    // so a concurrent cron + client trigger can't both finalize the same match.
    const { data: claimed } = await supabaseAdmin
      .from("matches")
      .update({ score_confirmed: true })
      .eq("id", m.id)
      .eq("score_confirmed", false)
      .select("id");
    if (!claimed || claimed.length === 0) continue;

    // Letting the window elapse counts as accepting, including on strict —
    // which sends the match to admin review rather than finalizing it.
    await finalizeAcceptedSeries(
      m.id, m.pending_home_score as number, m.pending_away_score as number,
    );

    // Let the team that didn't confirm know the result was auto-submitted.
    const otherTeam = m.score_submitted_by_team_id === m.home_team_id ? m.away_team_id : m.home_team_id;
    if (otherTeam) pushToTeam(otherTeam as string, {
      title: "Result auto-submitted",
      body: `You didn't confirm the reported score within ${windowMs / 60000} minutes, so it was finalized automatically.`,
      url: "/dashboard/my-team", tag: "score-auto",
    }).catch(() => {});
  }
}

// Reconciles every approved player's Discord roles to the current DB state. First
// strips all managed roles (every team role + Drafted + Captain) using the
// rate-limit-safe strategy (only removes roles a member actually has), then re-adds
// only the roles each player should have. This both fills in missing roles and
// removes stale/incorrect ones (e.g. a player who switched teams, left a team, or
// rejoined the server). Every approved player is processed, not just rostered ones,
// so free agents get leftover team/Drafted/Captain roles cleared.
export async function execSyncRoles(opts?: { syncRegistered?: boolean; repairOnly?: boolean }): Promise<{
  assigned: number;
  roleNames: string[];
  roleIds: { label: string; id: string }[];
  warnings: string[];
  notes: string[];
}> {
  const syncRegistered = opts?.syncRegistered ?? true;
  const repairOnly = opts?.repairOnly ?? false;
  const warnings: string[] = [];
  // Kept apart from warnings because a player who left the server is the normal
  // state of a league that has run for a while, not something to act on. Folded
  // in, it would mark every future sync as partial and bury a real failure.
  const notes: string[] = [];

  const [{ data: teams }, { data: approved }, { data: allPlayers }, { data: settings }] = await Promise.all([
    supabaseAdmin.from("teams").select("id, name, discord_role_id"),
    supabaseAdmin.from("players")
      .select("discord_id, team_id, is_captain")
      .eq("status", "approved")
      .not("discord_id", "is", null),
    supabaseAdmin.from("players")
      .select("discord_id")
      .not("discord_id", "is", null),
    supabaseAdmin.from("league_settings")
      .select("registered_role_id, team_size")
      .single(),
  ]);

  // Leaving this null (rather than gating each use site) makes syncRegistered=false
  // fall out for free: it's excluded from managedRoleIds (never stripped) and every
  // `if (registeredRoleId)` re-add check below skips it too.
  const registeredRoleId = syncRegistered ? (settings?.registered_role_id as string | null) : null;

  // A 1v1 team is one player, so per-team roles would mean one role per
  // participant — at that size the shared role stands in for them entirely.
  const solo = normalizeTeamSize(settings?.team_size) === 1;

  // Only auto-create Drafted and Captain — team roles are pre-created manually
  const roleMap = await ensureRoles(["Drafted", "Captain"]);
  if (!roleMap["Drafted"] || !roleMap["Captain"]) {
    warnings.push(`Failed to create Drafted/Captain roles — check bot permissions`);
  }
  // Everyone on a team holds this, at every size, so it's auto-created like
  // Drafted and Captain rather than only when a 1v1 forces the issue.
  const tournamentRole = await resolveTournamentRole({ create: true });
  const tournamentStripIds = await tournamentRoleIdsToStrip();
  if (!tournamentRole) {
    warnings.push(
      "Couldn't resolve the tournament role — point `/admin settournamentid` at one, " +
      "or check bot permissions if it still has to be created."
    );
  }

  // For teams without a stored role ID, fall back to creating by name. Never at
  // 1v1 — the team names are player names there, so this would mint one role
  // per entrant, which is the thing the shared role exists to avoid.
  const teamsNeedingFallback = solo ? [] : (teams ?? []).filter(t => !t.discord_role_id);
  const fallbackMap = teamsNeedingFallback.length > 0
    ? await ensureRoles(teamsNeedingFallback.map(t => t.name))
    : {};

  const teamById: Record<string, { name: string; roleId: string | null }> = {};
  (teams ?? []).forEach(t => {
    teamById[t.id] = { name: t.name, roleId: t.discord_role_id ?? fallbackMap[t.name] ?? null };
  });

  // Every role this sync owns — used to strip stale assignments before re-adding.
  // Includes registered role so it gets stripped from non-approved players.
  const managedRoleIds = [...new Set([
    registeredRoleId,
    roleMap["Drafted"], roleMap["Captain"],
    tournamentRole?.id ?? null, ...tournamentStripIds,
    ...Object.values(teamById).map(t => t.roleId),
  ].filter((id): id is string => !!id))];

  // Skip test users (fake IDs like "test_...") — they don't exist in Discord
  const realPlayers = (allPlayers ?? []).filter(p => {
    const id = p.discord_id as string;
    return id && !id.startsWith("test_");
  });

  // 1) What every player should hold. A player who should hold none of the
  // managed roles still belongs here with an empty set — that is what tells the
  // reconciler to take stale ones away.
  let assigned = 0;
  const desiredByUser = new Map<string, Set<string>>(
    realPlayers.map(p => [p.discord_id as string, new Set<string>()])
  );
  for (const player of approved ?? []) {
    const discordId = player.discord_id as string;
    if (!discordId || discordId.startsWith("test_")) continue;
    // approved comes from a separate query than allPlayers, so a row missing
    // from the map still has to get its roles.
    const desired = desiredByUser.get(discordId) ?? new Set<string>();
    desiredByUser.set(discordId, desired);

    // All approved players get the registered role
    if (registeredRoleId) desired.add(registeredRoleId);

    // Team-specific roles (drafted/team/captain) only if on a team
    const team = player.team_id ? teamById[player.team_id as string] : null;
    if (team) {
      assigned++;
      if (roleMap["Drafted"]) desired.add(roleMap["Drafted"]);
      // Additive above 1v1: the shared role says "in the running event", the
      // team role says which team. At 1v1 there is no team role to add.
      if (tournamentRole) desired.add(tournamentRole.id);
      if (!solo && team.roleId) desired.add(team.roleId);
      if (player.is_captain && roleMap["Captain"]) desired.add(roleMap["Captain"]);
    }
  }

  // 2) Issue only the difference. repairOnly never takes a role away, so a
  // sync can be run to restore what a previous one dropped without betting the
  // current roster state against Discord's.
  const { failures, notMembers, lookupFailed } = await reconcileManagedRoles(
    desiredByUser,
    managedRoleIds,
    { strip: !repairOnly },
  );
  if (failures.length) {
    const shown = failures.slice(0, 6)
      .map(f => `<@${f.userId}> ${f.action} <@&${f.roleId}> (${f.message})`)
      .join(", ");
    warnings.push(
      `${failures.length} role change${failures.length > 1 ? "s" : ""} failed after a retry: ${shown}` +
      (failures.length > 6 ? `, +${failures.length - 6} more` : "")
    );
  }
  const mentionList = (ids: string[]) =>
    ids.slice(0, 6).map(id => `<@${id}>`).join(", ") + (ids.length > 6 ? `, +${ids.length - 6} more` : "");
  if (notMembers.length) {
    notes.push(
      `${notMembers.length} player${notMembers.length > 1 ? "s" : ""} no longer in the server — roles left alone: ` +
      mentionList(notMembers)
    );
  }
  // Distinct from the above on purpose: these members were skipped without ever
  // being read, so their roles are whatever they were. Re-run to pick them up.
  if (lookupFailed.length) {
    warnings.push(
      `${lookupFailed.length} player${lookupFailed.length > 1 ? "s" : ""} could not be read from Discord and were skipped — re-run to reconcile: ` +
      mentionList(lookupFailed)
    );
  }

  // At 1v1 the team names are player names, so listing them back as "roles"
  // would be noise — the one shared role is the whole story there.
  const roleNames = [
    ...(registeredRoleId ? ["Registered"] : []),
    "Drafted", "Captain",
    ...(tournamentRole ? [tournamentRole.name] : []),
    ...(solo ? [] : (teams ?? []).map(t => t.name)),
  ];
  const roleIds = [
    ...(registeredRoleId ? [{ label: "Registered", id: registeredRoleId }] : []),
    ...(roleMap["Drafted"] ? [{ label: "Drafted", id: roleMap["Drafted"] }] : []),
    ...(roleMap["Captain"] ? [{ label: "Captain", id: roleMap["Captain"] }] : []),
    ...(tournamentRole ? [{ label: tournamentRole.name, id: tournamentRole.id }] : []),
    ...(solo
      ? []
      : Object.entries(teamById)
          .filter(([, t]) => t.roleId)
          .map(([, t]) => ({ label: t.name, id: t.roleId as string }))),
  ];
  return { assigned, roleNames, roleIds, warnings, notes };
}

async function syncRoles(userId: string, syncRegistered: boolean, repairOnly: boolean) {
  const denied = await directorGuard(userId);
  if (denied) return denied;

  const { data: teams } = await supabaseAdmin.from("teams").select("id").limit(1);
  if (!teams?.length) return ephemeralReply("❌ No teams found in the database.");

  const { assigned, roleNames, roleIds, warnings, notes } = await execSyncRoles({ syncRegistered, repairOnly });
  const lines = [
    `• Roles reconciled: ${roleNames.join(", ")}`,
    `• Role IDs used: ${roleIds.length ? roleIds.map(r => `${r.label} <@&${r.id}>`).join(", ") : "none (falling back to name lookup)"}`,
    `• Players on a team: **${assigned}**`,
    ...(syncRegistered ? [] : ["ℹ️ Registered role sync skipped (sync_registered: false)."]),
    ...(repairOnly ? ["ℹ️ Repair mode — missing roles were added, none were taken away."] : []),
    ...notes.map(n => `ℹ️ ${n}`),
    ...warnings.map(w => `⚠️ ${w}`),
  ];
  return ephemeralReply((warnings.length ? "⚠️ Partial sync" : "✅ Roles synced") + "\n" + lines.join("\n"));
}

async function diagRoles(userId: string) {
  const denied = await adminGuard(userId);
  if (denied) return denied;

  // Look up the player record for the calling admin
  const { data: player } = await supabaseAdmin
    .from("players")
    .select("id, username, discord_id, team_id, is_captain, status")
    .eq("discord_id", userId)
    .maybeSingle();

  if (!player) {
    return ephemeralReply(
      `❌ No player record found for your Discord ID (\`${userId}\`).\n` +
      `You must register on the website so your Discord ID is saved to the database.`
    );
  }

  const lines: string[] = [
    `**Player record for <@${userId}>:**`,
    `• Username: \`${player.username}\``,
    `• Discord ID in DB: \`${player.discord_id}\``,
    `• Status: \`${player.status}\``,
    `• is_captain: \`${player.is_captain}\``,
    `• team_id: \`${player.team_id ?? "none"}\``,
  ];

  // Check if team role exists
  if (player.team_id) {
    const { data: team } = await supabaseAdmin.from("teams").select("name").eq("id", player.team_id).single();
    if (team) {
      lines.push(`• Team name: \`${team.name}\``);
      const guildRoles = await getGuildRoles();
      const role = guildRoles.find(r => r.name === team.name);
      lines.push(role
        ? `• Discord role "${team.name}" exists: \`${role.id}\``
        : `• ⚠️ Discord role "${team.name}" does NOT exist in the server`
      );

      // Try to assign the team role
      if (role) {
        const res = await fetch(
          `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}/members/${userId}/roles/${role.id}`,
          { method: "PUT", headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } }
        );
        lines.push(res.ok || res.status === 204
          ? `• ✅ Test role assignment succeeded`
          : `• ❌ Test role assignment failed (HTTP ${res.status}) — check bot role hierarchy`
        );
      }
    }
  }

  return ephemeralReply(lines.join("\n"));
}

// Re-applies ban/timeout/"Kicked" state to the currently-configured guild for
// players whose DB moderation state (guild-independent) says they should
// currently be banned or kicked. Needed after moving the bot to a new Discord
// server, since bans/timeouts/roles are all guild-scoped and don't carry over.
export async function execResyncModeration(): Promise<{ banned: number; kicked: number; warnings: string[] }> {
  const warnings: string[] = [];

  const { data: players } = await supabaseAdmin
    .from("players")
    .select("discord_id, status, kick_reason, kicked_until")
    .not("discord_id", "is", null)
    .or("status.eq.banned,kick_reason.not.is.null");

  const realPlayers = (players ?? []).filter(p => {
    const id = p.discord_id as string;
    return id && !id.startsWith("test_");
  });

  let banned = 0;
  let kicked = 0;

  for (const player of realPlayers) {
    const discordId = player.discord_id as string;

    if (player.status === "banned") {
      await banMember(discordId);
      banned++;
      await sleep(DISCORD_PACE_MS);
    }

    if (isCurrentlyKicked(player.kick_reason, player.kicked_until)) {
      const timeoutMs = player.kicked_until
        ? new Date(player.kicked_until).getTime() - Date.now()
        : DEFAULT_KICK_TIMEOUT_MS;
      await addRole(discordId, "Kicked");
      await timeoutMember(discordId, timeoutMs);
      kicked++;
      await sleep(DISCORD_PACE_MS);
    }
  }

  return { banned, kicked, warnings };
}

async function resyncModeration(userId: string) {
  const denied = await ceoGuard(userId);
  if (denied) return denied;

  const { banned, kicked, warnings } = await execResyncModeration();
  const lines = [
    `• Players re-banned: **${banned}**`,
    `• Players re-kicked (role + timeout): **${kicked}**`,
    ...warnings.map(w => `⚠️ ${w}`),
  ];
  return ephemeralReply(
    (warnings.length ? "⚠️ Partial resync" : "✅ Moderation resynced") + "\n" + lines.join("\n") +
    "\n\nThis re-applies bans/timeouts/the Kicked role to the guild currently configured for this bot — run it once after pointing the bot at a new Discord server."
  );
}

// ─── Moderation ───────────────────────────────────────────────────────────────
// /admin kick and /admin ban run the same kickAccount/banAccount the admin panel
// runs, so the DB writes, the Discord role/timeout/ban work and the session
// invalidation are identical. Only actor identification differs: a session
// cookie on the site, the invoking member here.

// Both gates the panel puts in front of moderation. The MFA requirement is the
// reason getActorRole rejects a session without it — skipping it here would
// make Discord the soft way in.
async function resolveModerator(userId: string): Promise<{ role: StaffRole } | { error: string }> {
  const role = await getStaffRole(userId);
  if (!role) return { error: "You don't have permission to use this command." };
  if (!(await hasMfaEnabled(userId)))
    return { error: "Turn on two-factor authentication in Settings before moderating from Discord." };
  return { role };
}

// Mirrors the panel's timeout dropdown. These size the Discord timeout only —
// the site-side kick has no expiry either way, exactly as on the website.
const KICK_DURATIONS: { value: string; label: string; ms: number }[] = [
  { value: "1h",  label: "1 hour",   ms: 60 * 60 * 1000 },
  { value: "12h", label: "12 hours", ms: 12 * 60 * 60 * 1000 },
  { value: "1d",  label: "1 day",    ms: 24 * 60 * 60 * 1000 },
  { value: "3d",  label: "3 days",   ms: 3 * 24 * 60 * 60 * 1000 },
  { value: "7d",  label: "7 days",   ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "14d", label: "14 days",  ms: 14 * 24 * 60 * 60 * 1000 },
  { value: "28d", label: "28 days",  ms: 28 * 24 * 60 * 60 * 1000 },
];

async function moderationTarget(actorId: string, targetUserId: string, verb: string) {
  if (targetUserId === actorId) return { error: `You can't ${verb} yourself.` };
  const target = await findAccountByDiscordId(targetUserId);
  if (!target) return { error: `<@${targetUserId}> has never signed in to the site, so there's no account to ${verb}.` };
  if (target.status === "banned")
    return { error: `**${target.displayName}** is already banned. Unban them on the admin page first.` };
  return { target };
}

async function kickCmd(userId: string, targetUserId: string, reason: string, duration: string) {
  const actor = await resolveModerator(userId);
  if ("error" in actor) return ephemeralReply(`❌ ${actor.error}`);

  const resolved = await moderationTarget(userId, targetUserId, "kick");
  if ("error" in resolved) return ephemeralReply(`❌ ${resolved.error}`);

  const choice = KICK_DURATIONS.find(d => d.value === duration) ?? KICK_DURATIONS.find(d => d.value === "7d")!;
  const result = await kickAccount(actor.role, resolved.target.accountId, reason, choice.ms);
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  return ephemeralReply(
    `✅ Kicked **${resolved.target.displayName}** (<@${targetUserId}>).\n` +
    `• Reason: ${reason}\n` +
    `• Removed from their team and the draft, given the Kicked role, timed out for ${choice.label}.\n` +
    `• The site kick has no expiry — lift it from the admin page.`
  );
}

async function banCmd(userId: string, targetUserId: string, reason: string) {
  const actor = await resolveModerator(userId);
  if ("error" in actor) return ephemeralReply(`❌ ${actor.error}`);

  const resolved = await moderationTarget(userId, targetUserId, "ban");
  if ("error" in resolved) return ephemeralReply(`❌ ${resolved.error}`);

  const result = await banAccount(actor.role, resolved.target.accountId, reason);
  if (result.error) return ephemeralReply(`❌ ${result.error}`);

  const patron = result.revokedPatron;
  // The one thing a ban can't do is stop the money — Patreon's API is read-only
  // for memberships. The panel says so after a ban; so does this.
  const pledgeNote = patron
    ? `\n\n⚠️ Supporter status revoked (${formatPledge(patron)}). They keep being charged until you block them at ` +
      `<https://www.patreon.com/members> — that also cancels their membership and stops them rejoining.`
    : "";

  return ephemeralReply(
    `✅ Banned **${resolved.target.displayName}** (<@${targetUserId}>).\n` +
    `• Reason: ${reason}\n` +
    `• Removed from their team and the draft, stripped of league roles, banned from the server.` +
    pledgeNote
  );
}

function formatPledge(patron: RevokedPatron): string {
  if (patron.tierTitle && patron.entitledCents) return `${patron.tierTitle} — $${(patron.entitledCents / 100).toFixed(2)}/mo`;
  if (patron.tierTitle) return patron.tierTitle;
  if (patron.entitledCents) return `$${(patron.entitledCents / 100).toFixed(2)}/mo`;
  return "a free membership";
}

async function assignRole(userId: string, targetUserId: string, roleId: string) {
  const denied = await adminGuard(userId);
  if (denied) return denied;
  await addRoleById(targetUserId, roleId);
  return ephemeralReply(`✅ Role assigned to <@${targetUserId}>.`);
}

async function removeRoleCmd(userId: string, targetUserId: string, roleId: string) {
  const denied = await adminGuard(userId);
  if (denied) return denied;
  await removeRoleById(targetUserId, roleId);
  return ephemeralReply(`✅ Role removed from <@${targetUserId}>.`);
}

// Sets a team into a match slot and marks it scheduled if both teams are now set.
async function setMatchSlot(stage: string, round: number, matchNum: number, slot: string, teamId: string) {
  const { data: m } = await supabaseAdmin
    .from("matches").select("id, home_team_id, away_team_id")
    .eq("stage", stage).eq("round", round).eq("match_number", matchNum)
    .maybeSingle();
  if (!m) return;
  const other = slot === "home_team_id" ? m.away_team_id : m.home_team_id;
  await supabaseAdmin.from("matches")
    .update({ [slot]: teamId, ...(other ? { status: "scheduled" } : {}) })
    .eq("id", m.id);
}

// After every WB or LB match result, scan for LB matches that are indefinitely
// waiting for a team that will never arrive (because its source was a bye).
// Returns true if any byes were resolved (caller should loop until false).
async function resolveDeByeMatches(): Promise<boolean> {
  const sizes = await getDEBracketSizes();
  if (!sizes) return false;
  const { size } = sizes;

  const { data: lbMatches } = await supabaseAdmin
    .from("matches")
    .select("id, round, match_number, home_team_id, away_team_id")
    .eq("stage", DE_LOSERS)
    .neq("status", "completed");

  let resolved = false;

  for (const m of lbMatches ?? []) {
    const hasHome = !!m.home_team_id;
    const hasAway = !!m.away_team_id;
    if (hasHome === hasAway) continue; // both teams present, or neither — skip

    const presentTeamId: string = hasHome ? m.home_team_id : m.away_team_id;

    // Determine which match should have produced the missing team.
    // LB round topology:
    //   R1 (odd):  home ← WB R1 match (2M-1) loser,  away ← WB R1 match (2M) loser
    //   even R:    home ← LB (R-1) match M winner,    away ← WB R(R/2+1) match M loser
    //   odd R > 1: home ← LB (R-1) match (2M-1) win, away ← LB (R-1) match (2M) win
    let sourceStage: string;
    let sourceRound: number;
    let sourceMatchNum: number;

    if (!hasHome) {
      if (m.round === 1) {
        sourceStage = DE_WINNERS; sourceRound = 1; sourceMatchNum = 2 * m.match_number - 1;
      } else if (m.round % 2 === 0) {
        sourceStage = DE_LOSERS; sourceRound = m.round - 1; sourceMatchNum = m.match_number;
      } else {
        sourceStage = DE_LOSERS; sourceRound = m.round - 1; sourceMatchNum = 2 * m.match_number - 1;
      }
    } else {
      if (m.round === 1) {
        sourceStage = DE_WINNERS; sourceRound = 1; sourceMatchNum = 2 * m.match_number;
      } else if (m.round % 2 === 0) {
        // Inverted through dropMatchNum, or this would read the feeder of the
        // *un*crossed drop: a completed WB match whose loser went to the other
        // side would look like a team that will never arrive, and this match
        // would be byed out from under the loser still on its way.
        const wbRound = m.round / 2 + 1;
        sourceStage = DE_WINNERS; sourceRound = wbRound;
        sourceMatchNum = dropMatchNum(wbRound, m.match_number, size);
      } else {
        sourceStage = DE_LOSERS; sourceRound = m.round - 1; sourceMatchNum = 2 * m.match_number;
      }
    }

    const { data: sourceMatch } = await supabaseAdmin
      .from("matches")
      .select("status")
      .eq("stage", sourceStage)
      .eq("round", sourceRound)
      .eq("match_number", sourceMatchNum)
      .maybeSingle();

    if (sourceMatch?.status !== "completed") continue;

    // Source is done and the slot is still empty — the missing team will never arrive.
    // Auto-complete as a bye win for the present team.
    const homeScore = hasHome ? 1 : 0;
    const awayScore = hasHome ? 0 : 1;
    await supabaseAdmin.from("matches")
      .update({ home_score: homeScore, away_score: awayScore, status: "completed" })
      .eq("id", m.id);
    await advanceBracketWinner(
      { round: m.round, match_number: m.match_number, stage: DE_LOSERS },
      presentTeamId,
    );
    resolved = true;
    // Opening channels may unblock downstream matches in the bracket
    await openReadyMatchChannels().catch(() => {});
  }

  return resolved;
}

// The full power-of-two bracket size, counted off WB round 1 rather than derived
// from the round count: the DE qualifier truncates its WB, so 2^numWBRounds is
// its survivor target, not its size. wbLoserTarget's crossing needs the size.
function deBracketSize(wbRows: { round: number }[]): number {
  return 2 * wbRows.filter(m => m.round === 1).length;
}

async function getDEBracketSizes() {
  const [{ data: wbRows }, { data: lbRows }] = await Promise.all([
    supabaseAdmin.from("matches").select("round").eq("stage", DE_WINNERS),
    supabaseAdmin.from("matches").select("round").eq("stage", DE_LOSERS),
  ]);
  if (!wbRows?.length) return null;
  const numWB = Math.max(...wbRows.map(m => m.round));
  const numLB = lbRows?.length ? Math.max(...lbRows.map(m => m.round)) : 0;
  return { numWB, numLB, size: deBracketSize(wbRows) };
}

async function getDEQBracketSizes() {
  const [{ data: wbRows }, { data: lbRows }] = await Promise.all([
    supabaseAdmin.from("matches").select("round").eq("stage", DE_QUALIFIER_WINNERS),
    supabaseAdmin.from("matches").select("round").eq("stage", DE_QUALIFIER_LOSERS),
  ]);
  if (!wbRows?.length) return null;
  const numWBQ = Math.max(...wbRows.map(m => m.round));
  const numLBQ = lbRows?.length ? Math.max(...lbRows.map(m => m.round)) : 0;
  return { numWBQ, numLBQ, size: deBracketSize(wbRows) };
}

// Creates a channel for a match if both teams are now set after a slot assignment.
async function maybeCreateChannelForMatch(
  stage: string, round: number, matchNum: number,
): Promise<void> {
  // Same pre-start gate as openReadyMatchChannels — a slot filled during the
  // pre-generation window must not open a check-in or a channel.
  if (!(await isSeasonActive())) return;

  const { data: m } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, scheduled_at")
    .eq("stage", stage).eq("round", round).eq("match_number", matchNum)
    .maybeSingle();
  if (!m?.home_team_id || !m?.away_team_id) return;

  // Tournaments open a check-in window first, and the channel opens with it — which
  // for a round with no future scheduled time is right now. The bracket reset is the
  // path that actually seats this way — advanceBracketWinner calls straight here the
  // moment a lower-bracket team forces it — and it is exempt from check-in, so it
  // falls through and opens its channel below.
  if ((await isTournamentActive()) && !isBracketReset({ stage, match_number: matchNum })) {
    await openCheckInForMatch(m.id, stage, round);
    await createChannelIfCheckInOpen(m.id);
    return;
  }

  const [{ data: hTeam }, { data: aTeam }] = await Promise.all([
    supabaseAdmin.from("teams").select("name").eq("id", m.home_team_id).single(),
    supabaseAdmin.from("teams").select("name").eq("id", m.away_team_id).single(),
  ]);
  if (!hTeam || !aTeam) return;
  const r = await createMatchChannel(hTeam.name, aTeam.name, round, undefined, {
    round, stage, matchNumber: matchNum,
    homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, matchId: m.id,
    scheduledAt: (m as { scheduled_at?: string | null }).scheduled_at ?? null,
  });
  if (!r.created && r.error) console.error("[createMatchChannel]", r.error);
}

// Shared bracket advancement after a match result is recorded. Handles SE, DE, Swiss, and group stages.
async function advanceBracketWinner(
  bracketMatch: { round: number; match_number: number; stage: string },
  winnerId: string,
  loserId?: string,
) {
  const { stage, round, match_number } = bracketMatch;

  // ── Double Elimination — Winners Bracket ──────────────────────────────────
  if (stage === DE_WINNERS) {
    const sizes = await getDEBracketSizes();
    if (!sizes) return;

    if (round < sizes.numWB) {
      const nr = round + 1;
      const nm = Math.ceil(match_number / 2);
      const slot = match_number % 2 === 1 ? "home_team_id" : "away_team_id";
      await setMatchSlot(DE_WINNERS, nr, nm, slot, winnerId);
      await maybeCreateChannelForMatch(DE_WINNERS, nr, nm);
    } else {
      await setMatchSlot(DE_GF, 1, 1, "home_team_id", winnerId);
      await maybeCreateChannelForMatch(DE_GF, 1, 1);
    }

    if (loserId) {
      const { lbRound, lbMatchNum, slot } = wbLoserTarget(round, match_number, sizes.size);
      await setMatchSlot(DE_LOSERS, lbRound, lbMatchNum, slot, loserId);
      await maybeCreateChannelForMatch(DE_LOSERS, lbRound, lbMatchNum);
    }
    return;
  }

  // ── Double Elimination — Losers Bracket ───────────────────────────────────
  if (stage === DE_LOSERS) {
    const sizes = await getDEBracketSizes();
    if (!sizes) return;

    const target = lbWinnerTarget(round, match_number, sizes.numLB);
    if (target.section === "grand_final") {
      await setMatchSlot(DE_GF, 1, 1, "away_team_id", winnerId);
      await maybeCreateChannelForMatch(DE_GF, 1, 1);
    } else {
      await setMatchSlot(DE_LOSERS, target.round, target.matchNum, target.slot, winnerId);
      await maybeCreateChannelForMatch(DE_LOSERS, target.round, target.matchNum);
    }
    return;
  }

  // ── Double Elimination — Grand Final ──────────────────────────────────────
  if (stage === DE_GF && match_number === 1) {
    const { data: gf } = await supabaseAdmin
      .from("matches").select("home_team_id, away_team_id")
      .eq("stage", DE_GF).eq("match_number", 1).maybeSingle();
    if (gf && winnerId === gf.away_team_id) {
      await supabaseAdmin.from("matches")
        .update({ home_team_id: gf.home_team_id, away_team_id: gf.away_team_id, status: "scheduled" })
        .eq("stage", DE_GF).eq("match_number", 2);
      await maybeCreateChannelForMatch(DE_GF, 1, 2);
    }
    return;
  }

  // ── DE Qualifier — Winners Bracket ───────────────────────────────────────
  if (stage === DE_QUALIFIER_WINNERS) {
    const sizes = await getDEQBracketSizes();
    if (!sizes) return;

    if (round < sizes.numWBQ) {
      const nr = round + 1;
      const nm = Math.ceil(match_number / 2);
      const slot = match_number % 2 === 1 ? "home_team_id" : "away_team_id";
      await setMatchSlot(DE_QUALIFIER_WINNERS, nr, nm, slot, winnerId);
      await maybeCreateChannelForMatch(DE_QUALIFIER_WINNERS, nr, nm);
    }

    if (loserId) {
      const { lbRound, lbMatchNum, slot } = wbLoserTarget(round, match_number, sizes.size);
      await setMatchSlot(DE_QUALIFIER_LOSERS, lbRound, lbMatchNum, slot, loserId);
      await maybeCreateChannelForMatch(DE_QUALIFIER_LOSERS, lbRound, lbMatchNum);
    }
    return;
  }

  // ── DE Qualifier — Losers Bracket ────────────────────────────────────────
  if (stage === DE_QUALIFIER_LOSERS) {
    const sizes = await getDEQBracketSizes();
    if (!sizes) return;

    if (round < sizes.numLBQ) {
      const target = lbWinnerTarget(round, match_number, sizes.numLBQ);
      if (target.section === "losers") {
        await setMatchSlot(DE_QUALIFIER_LOSERS, target.round, target.matchNum, target.slot, winnerId);
        await maybeCreateChannelForMatch(DE_QUALIFIER_LOSERS, target.round, target.matchNum);
      }
    }
    return;
  }

  // ── Hybrid UB ─────────────────────────────────────────────────────────────
  if (stage === HYBRID_UB) {
    // UB QF winner → SF home slot (match_number preserved).
    // Loser cross-routes to the OPPOSITE LB R3 slot so the same two teams
    // cannot meet again in the SF (UB M1 loser → LB R3 M2, M2 loser → M1).
    await setMatchSlot(HYBRID_SF, 1, match_number, "home_team_id", winnerId);
    await maybeCreateChannelForMatch(HYBRID_SF, 1, match_number);
    if (loserId) {
      const lbMatchNum = match_number === 1 ? 2 : 1;
      await setMatchSlot(HYBRID_LB, 3, lbMatchNum, "away_team_id", loserId);
      await maybeCreateChannelForMatch(HYBRID_LB, 3, lbMatchNum);
    }
    return;
  }

  // ── Hybrid LB ─────────────────────────────────────────────────────────────
  if (stage === HYBRID_LB) {
    if (round === 1) {
      // LB R1 M1/M2 winners → LB R2 M1; M3/M4 → LB R2 M2
      const nm   = Math.ceil(match_number / 2);
      const slot = match_number % 2 === 1 ? "home_team_id" : "away_team_id";
      await setMatchSlot(HYBRID_LB, 2, nm, slot, winnerId);
      await maybeCreateChannelForMatch(HYBRID_LB, 2, nm);
    } else if (round === 2) {
      // LB R2 winner → LB R3 home slot (match_number preserved)
      await setMatchSlot(HYBRID_LB, 3, match_number, "home_team_id", winnerId);
      await maybeCreateChannelForMatch(HYBRID_LB, 3, match_number);
    } else if (round === 3) {
      // LB QF winner → SF away slot (match_number preserved)
      await setMatchSlot(HYBRID_SF, 1, match_number, "away_team_id", winnerId);
      await maybeCreateChannelForMatch(HYBRID_SF, 1, match_number);
    }
    return;
  }

  // ── Hybrid SF ─────────────────────────────────────────────────────────────
  if (stage === HYBRID_SF) {
    const slot = match_number === 1 ? "home_team_id" : "away_team_id";
    await setMatchSlot(HYBRID_GF, 1, 1, slot, winnerId);
    await maybeCreateChannelForMatch(HYBRID_GF, 1, 1);
    return;
  }

  // HYBRID_GF: winner is champion, no further routing needed.
  if (stage === HYBRID_GF) return;

  // ── Hybrid8 UB ────────────────────────────────────────────────────────────
  if (stage === HYBRID8_UB) {
    // UB winner → SF home; loser cross-routes to the OPPOSITE LB R2 slot
    // (UB M1 loser → LB R2 M2, M2 loser → M1) so the pair cannot rematch in the SF.
    await setMatchSlot(HYBRID8_SF, 1, match_number, "home_team_id", winnerId);
    await maybeCreateChannelForMatch(HYBRID8_SF, 1, match_number);
    if (loserId) {
      const lbMatchNum = match_number === 1 ? 2 : 1;
      await setMatchSlot(HYBRID8_LB, 2, lbMatchNum, "away_team_id", loserId);
      await maybeCreateChannelForMatch(HYBRID8_LB, 2, lbMatchNum);
    }
    return;
  }

  // ── Hybrid8 LB ────────────────────────────────────────────────────────────
  if (stage === HYBRID8_LB) {
    if (round === 1) {
      // LB R1: each match winner feeds same-numbered LB R2 match, home slot
      await setMatchSlot(HYBRID8_LB, 2, match_number, "home_team_id", winnerId);
      await maybeCreateChannelForMatch(HYBRID8_LB, 2, match_number);
    } else if (round === 2) {
      // LB QF winner → SF away (same match_number)
      await setMatchSlot(HYBRID8_SF, 1, match_number, "away_team_id", winnerId);
      await maybeCreateChannelForMatch(HYBRID8_SF, 1, match_number);
    }
    return;
  }

  // ── Hybrid8 SF ────────────────────────────────────────────────────────────
  if (stage === HYBRID8_SF) {
    const slot = match_number === 1 ? "home_team_id" : "away_team_id";
    await setMatchSlot(HYBRID8_GF, 1, 1, slot, winnerId);
    await maybeCreateChannelForMatch(HYBRID8_GF, 1, 1);
    return;
  }

  if (stage === HYBRID8_GF) return;

  // Group / Swiss matches don't advance a winner into a fixed next slot — their
  // next-round pairings are pre-generated (group) or generated as a batch (Swiss).
  // openReadyMatchChannels opens those channels once both teams finish the prior
  // round, so there's nothing to advance here.
  if (stage.startsWith(GROUP_STAGE_PREFIX) || stage === "swiss") return;

  // ── SE — winner advances into the next round's slot ───────────────────────
  const nr   = round + 1;
  const nm   = nextMatchNumber(match_number);
  const slot = nextSlot(match_number);
  const { data: nextMatch } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, scheduled_at")
    .eq("stage", stage).eq("round", nr).eq("match_number", nm)
    .maybeSingle();
  if (!nextMatch) return;
  await supabaseAdmin.from("matches")
    .update({ [slot === "home" ? "home_team_id" : "away_team_id"]: winnerId, status: "scheduled" })
    .eq("id", nextMatch.id);

  // Routes through maybeCreateChannelForMatch so tournaments open a check-in window
  // instead of creating the channel immediately.
  await maybeCreateChannelForMatch(stage, nr, nm);
}

/**
 * Moves each player's rv_adjustment by how their fantasy points in this match
 * compared with what their RV projected. Reads the match's player_game_stats, so
 * it must run after those rows are final — the admin reporter writes them after
 * execReportMatchResult and therefore calls this itself. player_rv_updates is
 * the dedupe: a player already ledgered for the match is never moved twice.
 */
export async function applyStatsRvUpdate(matchId: string): Promise<void> {
  if (!(await isStatsTrackingEnabled()) || (await isTestEventActive())) return;

  const { data: statRows } = await supabaseAdmin
    .from("player_game_stats")
    .select("player_id, game_number, score, goals, assists, saves, shots")
    .eq("match_id", matchId)
    .not("player_id", "is", null);
  if (!statRows?.length) return;

  const thisMatch = new Map<string, StatTotals & { gameNumbers: Set<number> }>();
  for (const r of statRows) {
    let t = thisMatch.get(r.player_id);
    if (!t) thisMatch.set(r.player_id, (t = { games: 0, score: 0, goals: 0, assists: 0, saves: 0, shots: 0, gameNumbers: new Set() }));
    t.gameNumbers.add(r.game_number);
    t.score += r.score ?? 0;
    t.goals += r.goals ?? 0;
    t.assists += r.assists ?? 0;
    t.saves += r.saves ?? 0;
    t.shots += r.shots ?? 0;
  }
  for (const t of thisMatch.values()) t.games = t.gameNumbers.size;

  const ids = [...thisMatch.keys()];
  const [{ data: players }, allTime, { data: matchRow }, bestOf, teamSize] = await Promise.all([
    supabaseAdmin
      .from("players")
      .select("id, team_id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment, rv_series_played")
      .in("id", ids),
    fetchAllTimeTotals(),
    supabaseAdmin.from("matches").select("home_team_id, away_team_id").eq("id", matchId).maybeSingle(),
    getBestOfForMatch(matchId),
    resolveTeamSize(),
  ]);

  // The same roster ratings the stats-mode prediction uses, read before any of
  // this series' adjustments land. A player on neither roster (a sub) is judged
  // as in an even series.
  const sides = [matchRow?.home_team_id, matchRow?.away_team_id].filter((t): t is string => !!t);
  const { data: rosters } = sides.length === 2
    ? await supabaseAdmin
        .from("players")
        .select("team_id, peak_2v2, current_2v2, peak_3v3, current_3v3, rv_adjustment")
        .in("team_id", sides)
        .eq("status", "approved")
    : { data: [] };
  const teamRating = new Map(
    sides.map((t) => [t, initialTeamRating((rosters ?? []).filter((r) => r.team_id === t).map(decisionRatingFromRow))]),
  );
  const multiplierFor = (teamId: string | null) => {
    const opp = sides.find((t) => t !== teamId);
    if (!teamId || !teamRating.has(teamId) || !opp) return 1;
    return matchupMultiplier(
      seriesWinChance({ ownRating: teamRating.get(teamId)!, oppRating: teamRating.get(opp)!, winsNeeded: Math.ceil(bestOf / 2) }),
    );
  };

  const updates = [];
  for (const p of players ?? []) {
    const match = thisMatch.get(p.id)!;
    // fetchAllTimeTotals already holds this match's rows; the projection has to
    // be what the player was expected to do before playing it. Everything is in
    // 3v3 terms, the scale the projection was fitted on, so a 2v2 series isn't
    // read as every player outperforming their RV.
    const total = allTime.get(p.id);
    const played = toThreeVsThree(match, teamSize);
    const history: StatTotals | null = total
      ? {
          games: Math.max(0, total.games - match.games),
          score: total.equiv.score - played.score,
          goals: total.equiv.goals - played.goals,
          assists: total.equiv.assists - played.assists,
          saves: total.equiv.saves - played.saves,
          shots: total.equiv.shots - played.shots,
          scoreGames: Math.max(0, total.games - match.games - (total.scorelessGames ?? 0)),
        }
      : null;
    // Fixed to the calculated rating rather than either switch: the adjustment
    // converges only if each series is judged against the rating it produced.
    const predicted =
      projectedFantasyPoints(calculatedRatingFromRow(p), history?.games ? history : null) * multiplierFor(p.team_id);
    const actual = fantasyPoints({
      score: played.score / match.games,
      goals: played.goals / match.games,
      assists: played.assists / match.games,
      saves: played.saves / match.games,
      shots: played.shots / match.games,
    });
    const before = Number(p.rv_adjustment ?? 0);
    const next = applySeriesResult(
      { adjustment: before, seriesPlayed: Number(p.rv_series_played ?? 0) },
      predicted, actual, match.games,
    );
    updates.push({
      ledger: {
        match_id: matchId, player_id: p.id, games: match.games,
        predicted_fp: predicted, actual_fp: actual, delta: next.delta,
        adjustment_before: before, adjustment_after: next.adjustment,
      },
      adjustment: next.adjustment,
      seriesPlayed: next.seriesPlayed,
    });
  }
  if (!updates.length) return;

  const { data: inserted, error } = await supabaseAdmin
    .from("player_rv_updates")
    .upsert(updates.map((u) => u.ledger), { onConflict: "match_id,player_id", ignoreDuplicates: true })
    .select("player_id");
  if (error) {
    console.error(`[match ${matchId}] player_rv_updates insert failed: ${error.message}`);
    return;
  }
  const claimed = new Set((inserted ?? []).map((r) => r.player_id as string));
  await Promise.all(
    updates
      .filter((u) => claimed.has(u.ledger.player_id))
      .map((u) =>
        supabaseAdmin
          .from("players")
          .update({ rv_adjustment: u.adjustment, rv_series_played: u.seriesPlayed })
          .eq("id", u.ledger.player_id),
      ),
  );
}

export async function execReportMatchResult(
  matchId: string,
  homeScore: number,
  awayScore: number,
  goalDiff = 0,
  forfeit = false,
  skipRatingUpdate = false,
  // A caller reporting several matches in a row passes the guild's roles once, so the
  // result post below doesn't fetch them per match. openReadyMatchChannels' own list
  // still wins when it has one, being the fresher of the two.
  prefetchedRoles?: GuildRole[] | null,
  // The admin reporter replaces player_game_stats after this returns, so it runs
  // applyStatsRvUpdate itself once the rows it keeps are in place.
  deferStatsRvUpdate = false,
): Promise<{ ok: boolean; message: string }> {
  const { data: match } = await supabaseAdmin
    .from("matches")
    .select("id, home_team_id, away_team_id, stage, round, match_number, status, discord_channel_id")
    .eq("id", matchId).single();
  if (!match) return { ok: false, message: "Match not found." };
  if (match.status === "completed") return { ok: false, message: "Match already reported." };

  const [{ data: homeTeam }, { data: awayTeam }] = await Promise.all([
    supabaseAdmin.from("teams").select("id, name, wins, losses, season_rating, initial_rating").eq("id", match.home_team_id).single(),
    supabaseAdmin.from("teams").select("id, name, wins, losses, season_rating, initial_rating").eq("id", match.away_team_id).single(),
  ]);
  if (!homeTeam || !awayTeam) return { ok: false, message: "Team not found." };

  // This write is the claim on the match, which is why it carries the status
  // predicate the check above cannot. That check reads and then acts, so two
  // callers racing a deadline both see "scheduled" and both continue — and a
  // forfeit is triggered by a deadline, so simultaneous callers are the normal
  // case, not the rare one: processCheckInsNow fires from every open my-team
  // page the instant the clock runs out, sweepCheckIns throttles only per server
  // instance, and the pinger is on the same schedule. Everything downstream from
  // here moves money and advances the bracket exactly once per match, so losing
  // the claim has to stop the whole function rather than merely skip a step.
  const { data: claimed, error: claimError } = await supabaseAdmin.from("matches")
    .update({ home_score: homeScore, away_score: awayScore, status: "completed" })
    .eq("id", matchId)
    .neq("status", "completed")
    .select("id");
  if (claimError) return { ok: false, message: "Could not report the match." };
  if (!claimed?.length) return { ok: false, message: "Match already reported." };

  // Stamped by its own update rather than riding on the claim above: a select or
  // update naming a column the migration hasn't added yet fails outright, and a
  // deploy landing first has to cost the bracket its FF label, not every result
  // report — including the sweep's own no-show forfeits. A 1–0 that nothing
  // distinguishes from a played game is exactly what this column exists to fix.
  //
  // Written on every report rather than only on a forfeit, so re-reporting a
  // match that was forfeited — an admin reopening a no-show and the teams then
  // playing it — clears the flag instead of labelling a real series FF.
  await supabaseAdmin.from("matches").update({ forfeit }).eq("id", matchId);

  // A match's sub requests are consumed once it's played — clear them so the team
  // is free to request a sub for their next match and the panel stays clean.
  await supabaseAdmin.from("sub_requests").delete().eq("match_id", matchId);

  // Recording a result is the ruling a dispute was waiting for. Cleared here
  // rather than in the admin reporter so a forfeit and the bot clear it too, and
  // so a disputed match drops off the staff list the moment it's settled.
  await clearScoreDispute(matchId);

  // Taken from the lineups as they stand at the report (fantasy-rl.md §6), so
  // it runs before anything slower can give a manager time to swap.
  if (!forfeit) {
    await creditFantasySlots([matchId]).catch((e) =>
      console.error(`[match ${matchId}] fantasy slot credits failed: ${e instanceof Error ? e.message : e}`));
  }

  const winnerId = homeScore > awayScore ? homeTeam.id : awayScore > homeScore ? awayTeam.id : null;
  const loserId  = homeScore > awayScore ? awayTeam.id : awayScore > homeScore ? homeTeam.id : null;

  if (homeScore !== awayScore) {
    const [winner, loser] = homeScore > awayScore ? [homeTeam, awayTeam] : [awayTeam, homeTeam];
    // Incremented in the DB rather than read-then-written: two of a team's
    // matches finishing at once would otherwise each write read+1 and lose one.
    // Logged rather than thrown: the match is already claimed as completed, so
    // aborting here would strand it. A missing function (pre-migration) would
    // otherwise stop every standings update without a word.
    const records = await Promise.all([
      supabaseAdmin.rpc("bump_team_record", { team: winner.id, won: true }),
      supabaseAdmin.rpc("bump_team_record", { team: loser.id, won: false }),
    ]);
    for (const r of records) {
      if (r.error) console.error(`[match ${matchId}] bump_team_record failed: ${r.error.message}`);
    }

    // Update season ratings. Lazy-init from roster ratings on first match.
    // Forfeits are a complete no-op here — the games never happened, so they
    // must not move either team's rating (skipRatingUpdate is kept as a
    // separate explicit flag for non-forfeit administrative skips).
    if (!forfeit && !skipRatingUpdate) {
      const bestOf = await getBestOfForMatch(matchId);
      applySeasonRatingUpdate(
        homeTeam.id, awayTeam.id,
        homeTeam.season_rating as number | null,
        homeTeam.initial_rating as number | null,
        awayTeam.season_rating as number | null,
        awayTeam.initial_rating as number | null,
        homeScore, awayScore,
        bestOf,
      ).catch(() => {});
      if (!deferStatsRvUpdate) {
        await applyStatsRvUpdate(matchId).catch((e) =>
          console.error(`[match ${matchId}] stats RV update failed: ${e instanceof Error ? e.message : e}`));
      }
    }

    if (match.stage) {
      await advanceBracketWinner(
        { round: match.round, match_number: match.match_number, stage: match.stage },
        winnerId!,
        loserId ?? undefined,
      );
    }
  }

  // Open channels for any match whose teams just became free (e.g. the other
  // group/Swiss pairing finishing the round). Format-agnostic; idempotent.
  let openedWithRoles = await openReadyMatchChannels();

  // Auto-advance DE lower-bracket teams whose source slot was a bye. Loop until
  // stable because one resolved bye may unblock another dependent bye.
  if (match.stage === DE_WINNERS || match.stage === DE_LOSERS) {
    // eslint-disable-next-line no-await-in-loop
    while (await resolveDeByeMatches()) {
      openedWithRoles = (await openReadyMatchChannels()) ?? openedWithRoles;
    }
  }

  const winnerName = homeScore > awayScore ? homeTeam.name : awayScore > homeScore ? awayTeam.name : null;

  if (match.discord_channel_id) {
    try {
      const roles = await orFetchList(openedWithRoles ?? prefetchedRoles, getGuildRoles);
      const post = matchResultPost({
        homeName: homeTeam.name,
        awayName: awayTeam.name,
        homePing: teamPing(homeTeam.name, roles),
        awayPing: teamPing(awayTeam.name, roles),
        homeScore,
        awayScore,
        forfeit,
      });
      await sendChannelMessage(
        match.discord_channel_id,
        post.content,
        post.embeds,
        post.allowed_mentions,
      );
    } catch { /* best-effort */ }
    // Delete the channel now that the result has been posted — don't wait for the
    // whole round to finish.
    await deleteChannel(match.discord_channel_id);
    await supabaseAdmin.from("matches").update({ discord_channel_id: null }).eq("id", matchId);
  }

  // Deliberately after the result has been posted and this match's own channel is
  // gone. The cleanup deletes every channel under the round's category, this one
  // included, so running it before the post above pulled the channel out from
  // under it: the send failed into the best-effort catch, and the round's deciding
  // result — the one with both teams pinged — was never announced anywhere.
  if (match.stage) {
    await cleanupStageCategoryIfComplete(match.stage, match.round);
  }

  // Fire a completion notification when the championship-deciding match is
  // reported. The decider always lives in a terminal stage (an SE final or a
  // grand final); group/swiss/qualifier matches are never terminal, so a
  // between-stages lull (0 scheduled matches mid-event) can't trigger it. Once
  // we're in a terminal stage with no scheduled matches left, the event is over
  // and the just-reported winner is the champion. (For a DE grand final, a
  // lower-bracket win has already scheduled the reset match above, so the count
  // stays > 0 until the bracket is truly decided.)
  try {
    if (TERMINAL_STAGES.has(match.stage ?? "") && winnerName) {
      const { count: remaining } = await supabaseAdmin
        .from("matches")
        .select("*", { count: "exact", head: true })
        .eq("status", "scheduled")
        .not("home_team_id", "is", null)
        .not("away_team_id", "is", null);

      if ((remaining ?? 1) === 0) {
        const { data: ls } = await supabaseAdmin
          .from("league_settings").select("active_tournament_id").single();
        const tournamentId = ls?.active_tournament_id as string | null | undefined;

        if (tournamentId) {
          const { data: t } = await supabaseAdmin
            .from("tournaments").select("name, is_test").eq("id", tournamentId).single();
          const name = t?.name ?? "The tournament";
          // Not /dashboard/podium: this fires on the final match report, and the
          // podium is built from the summary completeTournament snapshots later.
          // Until an admin runs it the podium still shows the *previous* event —
          // a different champion than this notification just announced.
          pushToAllApproved({
            title: "Tournament Complete!",
            body: `${name} is over. Congratulations to ${winnerName} on winning!`,
            url: "/dashboard",
            tag: "tournament-complete",
            category: "tournament",
            testTournament: !!t?.is_test,
          }).catch(() => {});
        } else {
          pushToAllApproved({
            title: "Season Complete!",
            body: `All matches have been played. Congratulations to ${winnerName} on winning the season!`,
            url: "/dashboard/season",
            tag: "season-complete",
            category: "season",
          }).catch(() => {});
        }
      }
    }
  } catch { /* best-effort — never block the match report */ }

  // Resolve wagers for this match
  // A forfeit didn't actually play out, so refund all wagers instead of settling them.
  await settleMatchWagers(matchId, forfeit, homeScore, awayScore);

  return {
    ok: true,
    message: `${homeTeam.name} ${homeScore} — ${awayScore} ${awayTeam.name}${winnerName ? ` · ${winnerName} wins` : " · Draw"}`,
  };
}

// Finds the most recent match teamId decisively won, ranked by bracket
// progression (stage order, then round) rather than wall-clock time — matches
// have no completed_at column, and brackets only ever move forward. Returns
// the loser of that match (the reinstatement candidate for a DQ'd opponent),
// or null if teamId has never won a match.
async function findMostRecentWin(teamId: string): Promise<string | null> {
  const { data: matches } = await supabaseAdmin
    .from("matches")
    .select("stage, round, home_team_id, away_team_id, home_score, away_score")
    .eq("status", "completed")
    .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`);

  let best: { stageIdx: number; round: number; loserId: string } | null = null;
  for (const m of matches ?? []) {
    if (m.home_score == null || m.away_score == null || m.home_score === m.away_score) continue;
    const isHome = m.home_team_id === teamId;
    const won = isHome ? m.home_score > m.away_score : m.away_score > m.home_score;
    if (!won) continue;
    const loserId = isHome ? m.away_team_id : m.home_team_id;
    if (!loserId) continue;
    const stageIdx = STAGE_ORDER.indexOf(canonicalStage(m.stage ?? ""));
    if (!best || stageIdx > best.stageIdx || (stageIdx === best.stageIdx && m.round > best.round)) {
      best = { stageIdx, round: m.round, loserId };
    }
  }
  return best?.loserId ?? null;
}

// Disqualifies a team: marks it DQ'd, then forfeits every not-yet-completed
// match it currently occupies a filled slot in. For elimination-stage matches
// that haven't begun (no Discord channel opened yet), the DQ'd team's most
// recently beaten opponent is swapped into its slot instead of recording a
// forfeit — per the user's exact "swap in place" reinstatement rule. Group and
// Swiss stages never reinstate; they're just forfeited and excluded from
// qualifier seeding by bracket-server.ts instead. Loops because forfeiting one
// match can route the DQ'd team into a new downstream slot (e.g. DE losers
// bracket), which then needs the same treatment.
export async function execDisqualifyTeam(teamId: string): Promise<{ ok: boolean; message: string }> {
  const { data: team } = await supabaseAdmin.from("teams").select("id, is_disqualified").eq("id", teamId).single();
  if (!team) return { ok: false, message: "Team not found." };
  if (team.is_disqualified) return { ok: false, message: "Team is already disqualified." };

  await supabaseAdmin.from("teams")
    .update({ is_disqualified: true, disqualified_at: new Date().toISOString() })
    .eq("id", teamId);

  const isTournament = await isTournamentActive();

  for (let guard = 0; guard < 200; guard++) {
    const { data: matches } = await supabaseAdmin
      .from("matches")
      .select("id, stage, round, match_number, home_team_id, away_team_id, discord_channel_id, home_checked_in, away_checked_in")
      .eq("status", "scheduled")
      .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`);

    const next = (matches ?? []).find(m => m.home_team_id && m.away_team_id);
    if (!next) break;

    const stage = next.stage ?? "";
    const isHome = next.home_team_id === teamId;
    const opponentId = isHome ? next.away_team_id! : next.home_team_id!;
    const isGroupOrSwiss = stage.startsWith(GROUP_STAGE_PREFIX) || stage === "swiss";
    // Not `!!next.discord_channel_id`: a tournament channel now opens with the
    // check-in window, so every seated match has one and that would read every
    // match as under way — turning every reinstatement silently back into a forfeit.
    // The bracket reset is under way by definition: it continues a grand final that
    // has already been played, so there is no earlier opponent to put back.
    const hasBegun = isBracketReset(next) || matchHasBegun(next, isTournament);

    let reinstateId: string | null = null;
    if (!isGroupOrSwiss && !hasBegun) {
      const candidate = await findMostRecentWin(teamId);
      if (candidate && candidate !== opponentId) reinstateId = candidate;
    }

    if (reinstateId) {
      const slot = isHome ? "home_team_id" : "away_team_id";
      // The channel standing here was opened for the DQ'd pairing: it carries that
      // team's name and its role overwrite, so it has to go before the slot is
      // refilled, or the DQ'd team keeps access and the reinstated team has none.
      // Clearing the check-in fields alongside it is what lets a fresh window — and
      // with it a fresh channel — open for the new pair.
      if (next.discord_channel_id) await deleteChannel(next.discord_channel_id);
      await supabaseAdmin.from("matches").update({
        discord_channel_id: null,
        checkin_deadline: null,
        checkin_notified: false,
        home_checked_in: false,
        away_checked_in: false,
      }).eq("id", next.id);
      await setMatchSlot(stage, next.round, next.match_number, slot, reinstateId);
      await maybeCreateChannelForMatch(stage, next.round, next.match_number);
      continue;
    }

    const bestOf = await getBestOfForMatch(next.id);
    const winsNeeded = Math.ceil(bestOf / 2);
    const homeScore = isHome ? 0 : winsNeeded;
    const awayScore = isHome ? winsNeeded : 0;
    await execReportMatchResult(next.id, homeScore, awayScore, 0, true, true);
  }

  return { ok: true, message: "Team disqualified." };
}

// Settling staked coins happens exactly once, here, and nothing re-runs it. The
// call used to be fire-and-forget with a swallowed error, so a transient failure
// left every bet on the match pending forever -- coins neither paid out nor
// returned, with nothing logged.
//
// It cannot be swept up afterwards either: `matches.forfeit` is persisted now,
// but by a separate best-effort update that is simply missing before the
// migration runs -- so a sweep still can't tell a refund from a settlement, and
// guessing wrong pays out bets on a game that was never played.
// This is the only moment that distinction is known, so it is awaited rather
// than left to float -- a match report is worth a few hundred ms to not lose
// track of players' coins.
//
// Both settlement paths filter on status "pending", so a retry can only touch
// wagers the failed attempt didn't already settle -- but that is not enough on
// its own for pool-mode matches, where a payout is a share of the pool the other
// pending wagers form. See PreWriteError for when the retry is allowed to run.
async function settleMatchWagers(
  matchId: string,
  forfeit: boolean,
  homeScore: number,
  awayScore: number,
): Promise<void> {
  const settle = () =>
    forfeit ? voidMatchWagers(matchId) : resolveMatchWagers(matchId, homeScore, awayScore);

  let failure: unknown;
  try {
    await settle();
    return;
  } catch (e) {
    failure = e;
  }

  // Retried only when the failure happened before anything was written. A blip
  // almost always hits the first call, so this still covers the case worth
  // retrying, and re-running a half-finished settlement is the one thing that
  // could pay a player the wrong amount rather than merely miss them.
  if (failure instanceof PreWriteError) {
    try {
      await settle();
      return;
    } catch (e) {
      failure = e;
    }
  }

  // Nothing downstream can recover this, so it is escalated to a human. The
  // wording matters: wagers are marked settled before coins move, so the likely
  // state is settled-but-uncredited, not still-pending -- someone searching for
  // pending bets would find nothing and conclude it was fine.
  console.error(`[wagers] settlement failed for match ${matchId} (${forfeit ? "void" : "resolve"})`, failure);

  // Snapshotted here rather than at the top of the function: the statuses as
  // they stand *after* the failure are what say which step got through, and the
  // rows are about to become unreachable once the event is reset.
  const [{ data: wagerRows }, { data: legRows }] = await Promise.all([
    supabaseAdmin.from("wagers").select("id, player_id, amount, status, payout_amount").eq("match_id", matchId),
    supabaseAdmin.from("parlay_legs").select("id, parlay_id, status").eq("match_id", matchId),
  ]);
  await recordSettlementFailure(
    matchId,
    forfeit ? "void" : "resolve",
    failure instanceof SettlementError ? failure.step : null,
    failure instanceof Error ? failure.message : String(failure),
    { wagers: wagerRows ?? [], parlayLegs: legRows ?? [] },
  );

  // Awaited, unlike the other pushes here: this one is the alert that something
  // needs a human, and a fire-and-forget promise can be dropped when the
  // function instance freezes after the response goes out.
  const step = failure instanceof SettlementError ? failure.step : null;
  await pushToAdmins({
    title: "Wager settlement failed",
    body: `Match ${matchId} could not ${forfeit ? "refund" : "settle"} its wagers${step ? ` (failed at: ${step})` : ""}. Some bets may be marked settled without the coins having been paid out. The full state was saved — check the admin panel.`,
    url: "/dashboard/admin",
    category: "announcement",
  }).catch(() => {});
}

/**
 * Persists a settlement failure where it will outlive the incident.
 *
 * A push notification is not a record: when match 94ab64c4 failed, the runtime
 * log had expired within the hour and the event reset deleted the wager rows
 * before anyone looked, so there was nothing left to reconcile from. The
 * snapshot is the important half — it holds the affected bets as they stood at
 * the moment of failure, which is the one thing the reset cannot take away.
 *
 * Never throws: it runs on the failure path, and losing the record because
 * recording it failed would be the worst possible trade.
 */
async function recordSettlementFailure(
  matchId: string | null,
  mode: "void" | "resolve",
  step: string | null,
  error: string,
  snapshot: unknown,
): Promise<void> {
  // Supabase reports a missing table as an error field, not an exception, so
  // this is read and dropped deliberately: pre-migration the insert fails and
  // the console line plus the push still fire, exactly as they did before.
  const { error: insertError } = await supabaseAdmin
    .from("wager_settlement_failures")
    .insert({ match_id: matchId, mode, step, error, snapshot });
  if (insertError) console.error("[wagers] could not record the failure", insertError.message);
}

// Carries the step it failed at, so the escalation can record *where* rather
// than only that something broke. Reconstructing the step afterwards from the
// surviving row statuses is possible but took a bespoke script and a day of
// guessing, which is the whole reason this field exists.
class SettlementError extends Error {
  readonly step: string;
  constructor(step: string, message: string) {
    super(`${step}: ${message}`);
    this.step = step;
  }
}
// Raised only by reads that run before a settlement has written anything, which
// makes them the one failure a retry is known to be safe against. Anything thrown
// later may have landed a partial write, and re-running on a half-settled set
// recomputes a pari-mutuel pool from whatever is still pending -- paying the
// survivors an amount that was never correct.
class PreWriteError extends SettlementError {}

// Supabase hands a failed write back as an error field on a resolved promise, so
// a batch of them fails silently unless every result is inspected. Only the first
// error is reported: they are almost always the same outage seen N times.
function throwOnAny(results: { error: { message: string } | null }[], what: string): void {
  const first = results.find((r) => r.error);
  if (first) throw new SettlementError(what, first.error!.message);
}

/**
 * Flips one wager out of "pending" and reports whether this call is the one that
 * won it. The status predicate is what makes it a claim: a concurrent settlement
 * of the same match cannot also take the row, so a stake is credited exactly
 * once even when two callers race a deadline.
 */
async function claimWager(
  id: string,
  patch: Record<string, unknown>,
): Promise<{ error: { message: string } | null; claimed: boolean }> {
  const { data, error } = await supabaseAdmin
    .from("wagers")
    .update(patch)
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  return { error, claimed: !!data?.length };
}

// Refunds every pending wager/parlay on a forfeited match (the game wasn't played,
// so over/under and moneyline bets can't fairly be settled).
async function voidMatchWagers(matchId: string): Promise<void> {
  // Thrown rather than shrugged off: supabase reports a failed read as an error
  // field, not an exception, so discarding it made a query failure look exactly
  // like "this match had no bets" and settle nothing, silently.
  const { data: wagers, error } = await supabaseAdmin
    .from("wagers").select("id, player_id, amount").eq("match_id", matchId).eq("status", "pending");
  if (error) throw new PreWriteError("reading pending wagers", error.message);
  if ((wagers ?? []).length) {
    // The status flip stays ahead of the refund on purpose. Marking a wager void
    // takes it out of the "pending" filter, so a retry skips it and can never pay
    // the same stake twice; the cost is that a refund failing here leaves a void
    // wager that was never credited, which is why the error is raised instead of
    // dropped -- that is the case a human has to go fix by hand.
    const claims = await Promise.all(
      wagers!.map(async (w) => ({
        wager: w,
        ...(await claimWager(w.id, { status: "void", payout_amount: w.amount })),
      })),
    );
    throwOnAny(claims, "voiding wagers");

    // Only rows this call claimed are refunded. The credits run as a batch that
    // reports every failure rather than stopping at the first, so one player's
    // missing account cannot cost the rest of the match its refunds.
    const { failures } = await creditManyCoins(
      claims
        .filter((c) => c.claimed)
        .map((c) => ({
          discordId: c.wager.player_id as string,
          amount: c.wager.amount as number,
          ref: { refType: "wager", refId: c.wager.id as string },
        })),
      `forfeit refund, match ${matchId}`,
    );
    if (failures.length) {
      throw new SettlementError(
        "refunding wager stakes",
        failures.map((f) => `${f.discordId} (${f.amount}): ${f.message}`).join("; "),
      );
    }
  }

  // Any parlay that includes this match is voided in full and the stake refunded.
  const { data: legs, error: legsError } = await supabaseAdmin
    .from("parlay_legs").select("parlay_id").eq("match_id", matchId).eq("status", "pending");
  if (legsError) throw new SettlementError("reading pending parlay legs", legsError.message);
  const parlayIds = [...new Set((legs ?? []).map((l) => l.parlay_id as string))];
  for (const pid of parlayIds) {
    // The claim is the status predicate, not the read: a read-then-write would
    // let two concurrent settlements both see "pending" and both refund the
    // stake. `.select()` reports which call actually took it.
    const { data: claimedParlay, error: claimError } = await supabaseAdmin
      .from("parlays")
      .update({ status: "void" })
      .eq("id", pid)
      .eq("status", "pending")
      .select("player_id, amount");
    if (claimError) throw new SettlementError(`voiding parlay ${pid}`, claimError.message);
    // Already settled, or another run won the claim. Its legs are that run's
    // responsibility, so they are left alone rather than overwritten here.
    if (!claimedParlay?.length) continue;
    const p = claimedParlay[0];

    throwOnAny(
      [
        await supabaseAdmin.from("parlay_legs").update({ status: "void" }).eq("parlay_id", pid),
      ],
      `voiding parlay ${pid} legs`,
    );
    try {
      await creditCoins(
        p.player_id as string,
        p.amount as number,
        `forfeit refund, parlay on match ${matchId}`,
        { refType: "parlay", refId: pid },
      );
    } catch (e) {
      throw new SettlementError(`refunding parlay ${pid}`, (e as Error).message);
    }
  }

  // A leg whose parent parlay was already settled by another match stays
  // "pending" otherwise, which leaves "My Bets" showing a live leg on a decided
  // parlay. The parlay's own status is untouched: it is already correct.
  const { error: strandedError } = await supabaseAdmin
    .from("parlay_legs")
    .update({ status: "void" })
    .eq("match_id", matchId)
    .eq("status", "pending");
  if (strandedError) throw new SettlementError("closing stranded parlay legs", strandedError.message);
}

// Refunds every pending wager/parlay league-wide. Called when a season/tournament
// is reset or cancelled early — resetSeason wipes the matches those bets reference,
// so there is no future match-completion event left to settle them naturally.
export async function voidAllPendingWagers(): Promise<void> {
  // Every error here used to be discarded, including the reads — which made a
  // failed query indistinguishable from "nothing is pending" and refunded
  // nobody, silently. That mattered more here than anywhere else: the caller
  // deletes every wager row moments later, so this is the last chance anything
  // has to pay these stakes back, and a failure is unrecoverable by the time
  // anyone could notice. Hence the escalation at the end rather than a throw:
  // a reset must still finish, but it must not finish quietly.
  const problems: string[] = [];

  const { data: wagers, error: wagersError } = await supabaseAdmin
    .from("wagers").select("id, player_id, amount").eq("status", "pending");
  if (wagersError) problems.push(`reading pending wagers: ${wagersError.message}`);

  if ((wagers ?? []).length) {
    const claims = await Promise.all(
      wagers!.map(async (w) => ({
        wager: w,
        ...(await claimWager(w.id, { status: "void", payout_amount: w.amount })),
      })),
    );
    for (const c of claims.filter((c) => c.error)) {
      problems.push(`voiding wager ${c.wager.id}: ${c.error!.message}`);
    }
    const { failures } = await creditManyCoins(
      claims
        .filter((c) => c.claimed)
        .map((c) => ({
          discordId: c.wager.player_id as string,
          amount: c.wager.amount as number,
          ref: { refType: "wager", refId: c.wager.id as string },
        })),
      "event reset refund",
    );
    for (const f of failures) problems.push(`refunding ${f.discordId} (${f.amount}): ${f.message}`);
  }

  const { data: parlays, error: parlaysError } = await supabaseAdmin
    .from("parlays").select("id, player_id, amount").eq("status", "pending");
  if (parlaysError) problems.push(`reading pending parlays: ${parlaysError.message}`);

  for (const p of parlays ?? []) {
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from("parlays")
      .update({ status: "void" })
      .eq("id", p.id)
      .eq("status", "pending")
      .select("id");
    if (claimError) {
      problems.push(`voiding parlay ${p.id}: ${claimError.message}`);
      continue;
    }
    if (!claimed?.length) continue;

    const { error: legsError } = await supabaseAdmin
      .from("parlay_legs").update({ status: "void" }).eq("parlay_id", p.id);
    if (legsError) problems.push(`voiding parlay ${p.id} legs: ${legsError.message}`);

    try {
      await creditCoins(
        p.player_id as string,
        p.amount as number,
        "event reset refund, parlay",
        { refType: "parlay", refId: p.id as string },
      );
    } catch (e) {
      problems.push(`refunding parlay ${p.id}: ${(e as Error).message}`);
    }
  }

  if (problems.length) {
    await recordSettlementFailure(null, "void", "voidAllPendingWagers", problems.join(" | "), {
      wagers: wagers ?? [],
      parlays: parlays ?? [],
    });
    console.error("[wagers] reset refund incomplete", problems);
    // Awaited: the reset moves straight on to deleting these rows, and a
    // fire-and-forget push can be dropped when the instance freezes.
    await pushToAdmins({
      title: "Reset refund incomplete",
      body: `${problems.length} pending bet${problems.length === 1 ? "" : "s"} could not be refunded before the reset wiped them. The ledger has the details — check the admin panel.`,
      url: "/dashboard/admin",
      category: "announcement",
    }).catch(() => {});
  }
}

function slotKey(betType: string): string {
  if (betType === "home" || betType === "away") return "moneyline";
  const m = betType.match(/^(?:over|under)_([\d.]+)$/);
  return m ? `ou_${m[1]}` : betType;
}

function evaluateBetWon(betType: string, homeWon: boolean, totalGames: number): boolean {
  if (betType === "home") return homeWon;
  if (betType === "away") return !homeWon;
  const m = betType.match(/^(over|under)_([\d.]+)$/);
  if (m) {
    const line = parseFloat(m[2]);
    return m[1] === "over" ? totalGames > line : totalGames < line;
  }
  return false;
}

async function resolveMatchWagers(matchId: string, homeScore: number, awayScore: number): Promise<void> {
  // Same reason as voidMatchWagers: a discarded error here is indistinguishable
  // from a match nobody bet on, and the early return below would then leave every
  // stake pending with no second chance to notice.
  const { data: wagers, error } = await supabaseAdmin
    .from("wagers")
    .select("id, player_id, bet_type, amount, odds_multiplier")
    .eq("match_id", matchId)
    .eq("status", "pending");
  if (error) throw new PreWriteError("reading pending wagers", error.message);

  if (!(wagers ?? []).length) return;
  const rows = wagers!;

  // A failed read here would fall through to `false` and settle a pari-mutuel
  // match at fixed odds -- wrong payouts, not missing ones.
  const { data: match, error: matchError } = await supabaseAdmin
    .from("matches").select("betting_mode").eq("id", matchId).single();
  if (matchError) throw new PreWriteError("reading betting mode", matchError.message);
  const isPool = match?.betting_mode === "pool";

  const totalGames = homeScore + awayScore;
  const homeWon = homeScore > awayScore;

  const wonIds: string[] = [];
  const lostIds: string[] = [];
  const voidIds: string[] = [];
  const poolPayoutById: Record<string, number> = {};

  if (isPool) {
    // Pari-mutuel payout: each slot (moneyline, or a specific O/U line) is its own
    // pool. Winners split the full pool proportional to stake. If nobody bet the
    // winning side, every stake in that slot is refunded instead of forfeited —
    // there's no house to absorb a one-sided miss, so input coins must equal output.
    const bySlot = new Map<string, typeof rows>();
    for (const w of rows) {
      const key = slotKey(w.bet_type as string);
      if (!bySlot.has(key)) bySlot.set(key, []);
      bySlot.get(key)!.push(w);
    }

    for (const slotWagers of bySlot.values()) {
      const totalPool = slotWagers.reduce((s, w) => s + w.amount, 0);
      const winners = slotWagers.filter((w) => evaluateBetWon(w.bet_type as string, homeWon, totalGames));
      const winningStake = winners.reduce((s, w) => s + w.amount, 0);

      if (winningStake === 0) {
        for (const w of slotWagers) {
          voidIds.push(w.id);
          poolPayoutById[w.id] = w.amount;
        }
        continue;
      }

      for (const w of slotWagers) {
        if (evaluateBetWon(w.bet_type as string, homeWon, totalGames)) {
          wonIds.push(w.id);
          const payout = Math.round((w.amount * totalPool) / winningStake);
          poolPayoutById[w.id] = payout;
        } else {
          lostIds.push(w.id);
          poolPayoutById[w.id] = 0;
        }
      }
    }
  } else {
    for (const w of rows) {
      if (evaluateBetWon(w.bet_type as string, homeWon, totalGames)) {
        wonIds.push(w.id);
      } else {
        lostIds.push(w.id);
      }
    }
  }

  // Status updates and coin credits are deliberately two awaits, not one combined
  // Promise.all. Inside a single batch their order is undefined, so a credit could
  // land while the update that takes the wager out of "pending" fails -- and the
  // retry in settleMatchWagers would then pay the same win a second time. Settled
  // first, paid second: a retry can only ever miss a payout, never duplicate one.
  // Every flip is a per-row claim (see claimWager), including in fixed-odds mode
  // where a bulk .in() update would be shorter. The bulk form cannot report
  // which rows it actually took, and that is the whole point: two settlements
  // racing the same match must not both pay the same win.
  const claims = await Promise.all(
    [...wonIds, ...lostIds, ...voidIds].map(async (id) => {
      const status = wonIds.includes(id) ? "won" : lostIds.includes(id) ? "lost" : "void";
      const patch = isPool
        ? { status, payout_amount: status === "lost" ? 0 : poolPayoutById[id] }
        : { status };
      return { id, ...(await claimWager(id, patch)) };
    }),
  );
  throwOnAny(claims, "settling wagers");

  // Credits are computed from the claimed rows rather than from every row read at
  // the top: a row another run already took must not be paid here as well. Pool
  // payouts are per wager, so a player's total is the sum of the rows this call
  // claimed.
  const claimedIds = new Set(claims.filter((c) => c.claimed).map((c) => c.id));
  const payouts = new Map<string, number>();
  for (const w of rows) {
    if (!claimedIds.has(w.id)) continue;
    const gain = isPool
      ? (voidIds.includes(w.id) || wonIds.includes(w.id) ? (poolPayoutById[w.id] ?? 0) : 0)
      : wonIds.includes(w.id)
        ? Math.round(w.amount * Number(w.odds_multiplier))
        : 0;
    if (gain > 0) payouts.set(w.player_id as string, (payouts.get(w.player_id as string) ?? 0) + gain);
  }

  const { failures } = await creditManyCoins(
    [...payouts].map(([discordId, amount]) => ({
      discordId,
      amount,
      ref: { refType: "match", refId: matchId },
    })),
    `wager payout, match ${matchId}`,
  );
  if (failures.length) {
    throw new SettlementError(
      "paying out wagers",
      failures.map((f) => `${f.discordId} (${f.amount}): ${f.message}`).join("; "),
    );
  }

  // Resolve parlay legs for this match
  const { data: parlayLegs, error: legsError } = await supabaseAdmin
    .from("parlay_legs")
    .select("id, parlay_id, bet_type")
    .eq("match_id", matchId)
    .eq("status", "pending");
  if (legsError) throw new SettlementError("reading pending parlay legs", legsError.message);

  if ((parlayLegs ?? []).length) {
    const legWonIds: string[] = [];
    const legLostIds: string[] = [];

    for (const leg of parlayLegs!) {
      let won = false;
      if (leg.bet_type === "home") won = homeWon;
      else if (leg.bet_type === "away") won = !homeWon;
      else {
        const m = (leg.bet_type as string).match(/^(over|under)_([\d.]+)$/);
        if (m) {
          const line = parseFloat(m[2]);
          won = m[1] === "over" ? totalGames > line : totalGames < line;
        }
      }
      if (won) legWonIds.push(leg.id);
      else legLostIds.push(leg.id);
    }

    const legUpdates: PromiseLike<{ error: { message: string } | null }>[] = [];
    if (legWonIds.length) legUpdates.push(supabaseAdmin.from("parlay_legs").update({ status: "won" }).in("id", legWonIds).eq("status", "pending"));
    if (legLostIds.length) legUpdates.push(supabaseAdmin.from("parlay_legs").update({ status: "lost" }).in("id", legLostIds).eq("status", "pending"));
    throwOnAny(await Promise.all(legUpdates), "settling parlay legs");

    const affectedParlayIds = [...new Set(parlayLegs!.map((l) => l.parlay_id as string))];
    for (const parlayId of affectedParlayIds) {
      // This read decides whether to pay the parlay, and `every` on an empty array
      // is true -- so a failed read would report a parlay with no losing legs and
      // no pending legs, and pay out in full. Checked before it is used.
      const { data: allLegs, error: allLegsError } = await supabaseAdmin
        .from("parlay_legs")
        .select("status")
        .eq("parlay_id", parlayId);
      if (allLegsError) throw new SettlementError(`reading parlay ${parlayId} legs`, allLegsError.message);

      const hasLost = (allLegs ?? []).some((l) => l.status === "lost");
      const allDone = (allLegs ?? []).every((l) => l.status !== "pending");

      if (hasLost) {
        const { error } = await supabaseAdmin
          .from("parlays").update({ status: "lost" }).eq("id", parlayId).eq("status", "pending");
        if (error) throw new SettlementError(`marking parlay ${parlayId} lost`, error.message);
      } else if (allDone) {
        // The status write is the claim: whoever flips it off `pending` owns the
        // payout. The old code read the parlay, paid, and wrote `won` separately,
        // so two concurrent settlements paid the same parlay twice -- and a failed
        // read was an `if (p)` that skipped the payout without a word.
        const { data: claimed, error: claimError } = await supabaseAdmin
          .from("parlays")
          .update({ status: "won" })
          .eq("id", parlayId)
          .eq("status", "pending")
          .select("player_id, amount, combined_multiplier");
        if (claimError) throw new SettlementError(`claiming parlay ${parlayId}`, claimError.message);

        const p = claimed?.[0];
        if (p) {
          const payout = Math.round(p.amount * Number(p.combined_multiplier));
          try {
            await creditCoins(
              p.player_id as string,
              payout,
              `parlay payout, match ${matchId}`,
              { refType: "parlay", refId: parlayId },
            );
          } catch (e) {
            throw new SettlementError(`paying out parlay ${parlayId}`, (e as Error).message);
          }
        }
      }
    }
  }
}

// ─── Autocomplete ─────────────────────────────────────────────────────────────

export async function handleAutocomplete(interaction: Interaction) {
  const focused = interaction.data.options?.find((o) => o.focused);
  if (!focused) return { type: 8, data: { choices: [] } };

  const value = String(focused.value ?? "");
  const pattern = value ? `%${value}%` : "%";

  if (interaction.data.name === "pick") {
    const { data } = await supabaseAdmin
      .from("players").select("username").ilike("username", pattern)
      .eq("status", "approved").eq("in_active_draft", true).is("team_id", null).limit(25);
    return { type: 8, data: { choices: (data ?? []).map((p) => ({ name: p.username, value: p.username })) } };
  }

  return { type: 8, data: { choices: [] } };
}

// ─── Modal submit handler ─────────────────────────────────────────────────────

export async function handleModalSubmit(interaction: Interaction) {
  const userId = getUserId(interaction);
  const customId = interaction.data.custom_id ?? "";
  const value: string = interaction.data.components?.[0]?.components?.[0]?.value ?? "";

  const modals: Record<string, { code: string; fn: () => Promise<{ ok: boolean; message: string }> }> = {
    confirm_startdraft: { code: "CONFIRM DRAFT", fn: execStartDraft },
    confirm_enddraft:   { code: "END DRAFT",     fn: execEndDraft },
    confirm_startseason: { code: "START SEASON", fn: execStartSeason },
  };

  const modal = modals[customId];
  if (!modal) return reply("❌ Unknown confirmation.");
  if (!(await isModerator(userId))) return reply("❌ You don't have permission.");
  if (value !== modal.code) return reply(`❌ Incorrect code. Type exactly: "${modal.code}"`);

  const result = await modal.fn();
  return result.ok ? reply(result.message) : reply(`❌ ${result.message}`);
}

// ─── Router ───────────────────────────────────────────────────────────────────

export async function handleCommand(interaction: Interaction) {
  const userId = getUserId(interaction);
  const name = interaction.data.name;

  if (name === "admin") {
    const sub = adminSubcommand(interaction);
    const sOpt = (n: string) => optFrom(sub.opts, n);

    switch (sub.name) {
      case "setdraftchannel": return setDraftChannel(userId, interaction.channel_id ?? "");
      case "syncroles":         return syncRoles(userId, sOpt("sync_registered") === true, sOpt("repair") === true);
      case "diagroles":         return diagRoles(userId);
      case "setmoderatorid":    return setStaffRoleId(userId, String(sOpt("role")), "moderator");
      case "setdirectorid":     return setStaffRoleId(userId, String(sOpt("role")), "director");
      case "setceoid":          return setStaffRoleId(userId, String(sOpt("role")), "ceo");
      case "setregisteredrole": return setRegisteredRoleId(userId, String(sOpt("role")));
      case "settournamentid":   return setTournamentRoleId(userId, String(sOpt("role")));
      case "setsupporterrole":  return setSupporterRoleId(userId, String(sOpt("role")), Number(sOpt("tier")));
      case "assignrole":        return assignRole(userId, String(sOpt("user")), String(sOpt("role")));
      case "removerole":        return removeRoleCmd(userId, String(sOpt("user")), String(sOpt("role")));
      case "setruleschannel":   return setRulesChannel(userId, interaction.channel_id ?? "");
      case "setannouncement":   return setAnnouncementChannel(userId, interaction.channel_id ?? "");
      case "setclipschannel":   return setClipsChannel(userId, interaction.channel_id ?? "");
      case "setmatchcategoryanchor": {
        const categoryId = sOpt("category");
        return setMatchCategoryAnchor(userId, categoryId ? String(categoryId) : undefined);
      }
      case "checklist":  return adminChecklist(userId);
      case "disconnect": return adminDisconnect(userId, String(sOpt("confirm")));
      case "wipe":       return adminWipe(userId, String(sOpt("confirm")), sOpt("clear_history") === true);
      case "kick":       return kickCmd(userId, String(sOpt("user")), String(sOpt("reason")), String(sOpt("duration") || ""));
      case "ban":        return banCmd(userId, String(sOpt("user")), String(sOpt("reason")));
      case "resyncmoderation": return resyncModeration(userId);
      default:           return ephemeralReply("Unknown admin subcommand.");
    }
  }

  switch (name) {
    case "site":          return site();
    case "rating":        return ratingCmd([
      ["Peak 2v2", Number(opt(interaction, "peak_2v2"))],
      ["Current 2v2", Number(opt(interaction, "current_2v2"))],
      ["Peak 3v3", Number(opt(interaction, "peak_3v3"))],
      ["Current 3v3", Number(opt(interaction, "current_3v3"))],
    ]);
    case "totalplayers":  return totalPlayers();
    case "totalusers":    return totalUsers();
    case "playerinfo":    return playerInfo(String(opt(interaction, "username")));
    case "pick":          return pickPlayer(userId, String(opt(interaction, "player")));
    case "checkin":       return checkInCmd(userId, interaction.channel_id ?? interaction.channel?.id ?? "");
    case "profile":       return profileCmd(userId, String(opt(interaction, "user")));
    case "stats":         return statsCmd(userId, String(opt(interaction, "user")));
    case "coins":         return coinsCmd(userId, String(opt(interaction, "user")));
    // `in` is a reserved word in Discord's option names only as far as taste
    // goes, so it is spelled out — `sub_in` and `sub_out` read unambiguously in
    // the command picker, where "out" alone could be read as "opt out".
    case "sub":           return subCmd(
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
      String(opt(interaction, "sub_out")),
      String(opt(interaction, "sub_in")),
      String(opt(interaction, "reason")),
    );
    // Takes the whole interaction: the attachment options carry only IDs, and the
    // files they name live in data.resolved.
    case "report":        return reportCmd(
      interaction,
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
    );
    case "approve":       return decisionCmd(
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
      String(opt(interaction, "target")),
      true,
    );
    case "reject":        return decisionCmd(
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
      String(opt(interaction, "target")),
      false,
    );
    case "dispute":       return disputeCmd(
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
      String(opt(interaction, "target")),
    );
    case "forfeit":       return forfeitCmd(
      userId,
      interaction.channel_id ?? interaction.channel?.id ?? "",
      opt(interaction, "withdraw") === true,
    );
    case "postclip":      return postClip(
      userId,
      String(opt(interaction, "url")),
      String(opt(interaction, "title")),
    );
    case "openround": {
      const w = opt(interaction, "round");
      return openRound(userId, w ? Number(w) : undefined);
    }
    default:              return reply("Unknown command.");
  }
}
