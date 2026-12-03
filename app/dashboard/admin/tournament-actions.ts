"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { activateTournamentRuntime } from "@/app/lib/tournament-runtime";
import { computeTopStats, type TopStats } from "@/app/lib/game-stats";
import { fetchAllRows } from "@/app/lib/paginate";
import { fetchEventWinner } from "@/app/lib/bracket-server";
import { stampOpeningRoundTime } from "@/app/lib/discord-bot";
import { computeFullArchive } from "./tournament-archive";
import { recordEventResults } from "@/app/lib/event-results";
import { resetSeason } from "./league-actions";
import { cancelFantasyForEvent, endFantasySeason, snapshotFantasySeason } from "@/app/lib/fantasy-season-end";
import { pushToAllApproved, pushToAdmins, pushToTournamentEntrants } from "@/app/lib/push";
import { DEFAULT_TEAM_SIZE, normalizeTeamSize } from "@/app/lib/team-size";
import { combinedPrizes, prizePoolTotal } from "@/app/lib/career-points";
import { START_REMINDER_LEAD_MS } from "@/app/lib/tournament-embeds";

export type JoinMode = "teams" | "players";
export type TeamAssignment = "snake_draft" | "auto_balance";

export type TournamentInput = {
  name: string;
  overview: string | null;
  min_teams: number;
  team_limit: number | null;
  team_size: number;
  join_mode: JoinMode;
  team_assignment: TeamAssignment | null;
  draft_open_at: string | null;
  draft_close_at: string | null;
  draft_start_at: string | null;
  season_start_at: string | null;
  season_format: unknown | null;
  stage_starts: Record<string, string> | null;
  match_spacing_min: number | null;
  match_deadline_day: number | null;
  match_play_day: number | null;
  match_play_hour: number | null;
  min_mmr_2v2: number | null;
  min_mmr_3v3: number | null;
  is_test?: boolean;
  stats_enabled?: boolean;
  sponsor_id: string | null;
  design_id: string | null;
  prize_1st: number | null;
  prize_2nd: number | null;
  prize_3rd4th: number | null;
  sponsor_prize_1st?: number | null;
  sponsor_prize_2nd?: number | null;
  sponsor_prize_3rd4th?: number | null;
};

export type Tournament = TournamentInput & {
  id: string;
  status: "scheduled" | "active" | "completed" | "cancelled";
  signups_open: boolean;
  summary: TournamentSummary | null;
  full_archive: unknown | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
  hidden_from_home: boolean;
  is_test: boolean;
  stats_enabled: boolean;
  teams_formed_at?: string | null;
  bracket_generated_at?: string | null;
};

export type Season = {
  id: string;
  name: string;
  year: number;
  season_format: unknown | null;
  team_count: number;
  summary: TournamentSummary | null;
  full_archive: unknown | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  hidden_from_home: boolean;
};

export type TournamentSummary = {
  champion: string | null;
  runnerUp: string | null;
  finalStandings: { name: string; wins: number; losses: number }[];
  cancellationReason?: string;
  championLogoUrl?: string | null;
  runnerUpLogoUrl?: string | null;
  championPlayers?: { id?: string | null; username: string; displayName: string | null }[];
  runnerUpPlayers?: { id?: string | null; username: string; displayName: string | null }[];
  topStats?: TopStats;
  /**
   * Copied out of `full_archive` by purgeIfFullyDownloaded before the archive is
   * dropped — see ArchiveResidual in tournament-archive.ts. Present only on an
   * event whose two exports both reached an admin's disk.
   */
  participantCount?: number;
  formatPreset?: string | null;
  archivePurgedAt?: string;
};

async function verifyAdmin() {
  const cookieStore = await cookies();
  const session = await decrypt(cookieStore.get("session")?.value);
  if (!session?.userId || !(await isDirectorVerified(session.userId))) redirect("/dashboard");
  return session;
}

/** Toggle whether a completed tournament or archived season appears on the Home "Past Events" list and the Podium. */
export async function toggleEventVisibility(
  kind: "tournament" | "season",
  id: string,
  hidden: boolean
): Promise<{ ok?: boolean; error?: string; message?: string }> {
  await verifyAdmin();

  const table = kind === "season" ? "seasons" : "tournaments";

  // A test tournament now carries a real summary, so unhiding one would put a
  // scaffolded champion on the Podium for every player — the one click that
  // undoes the containment completeTournament relies on. Refused here rather
  // than only in the UI, because the button is all the UI gate would be.
  if (kind === "tournament" && !hidden) {
    const { data } = await supabaseAdmin
      .from("tournaments").select("is_test").eq("id", id).maybeSingle();
    if (data?.is_test) return { error: "A test tournament can't be shown on Home & Podium." };
  }

  const { error } = await supabaseAdmin
    .from(table)
    .update({ hidden_from_home: hidden })
    .eq("id", id);

  if (error) return { error: error.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/podium");
  return { ok: true, message: hidden ? "Hidden from Home & Podium." : "Now visible on Home & Podium." };
}

/** Normalize + validate the config common to create and update. */
function sanitize(input: TournamentInput): { value?: TournamentInput; error?: string } {
  const name = input.name?.trim();
  if (!name) return { error: "Tournament name is required." };
  if (input.join_mode !== "teams" && input.join_mode !== "players")
    return { error: "Invalid join mode." };

  const teamSize = normalizeTeamSize(input.team_size);

  // team_assignment only applies to player-signup tournaments
  let teamAssignment: TeamAssignment | null = null;
  if (input.join_mode === "players") {
    if (input.team_assignment !== "snake_draft" && input.team_assignment !== "auto_balance")
      return { error: "Choose snake draft or auto-balance for player sign-ups." };
    // A 1v1 team is its own captain, so there is nothing left to pick.
    if (teamSize === 1 && input.team_assignment === "snake_draft")
      return { error: "1v1 tournaments can't use a draft — choose auto-balance." };
    teamAssignment = input.team_assignment;
  }

  const minTeams = Number(input.min_teams);
  if (!Number.isInteger(minTeams) || minTeams < 0)
    return { error: "Min teams must be a non-negative whole number." };

  const teamLimit = input.team_limit != null ? Number(input.team_limit) : null;
  if (teamLimit !== null && (!Number.isInteger(teamLimit) || teamLimit < 0))
    return { error: "Max teams must be a non-negative whole number." };
  if (teamLimit && minTeams && teamLimit < minTeams)
    return { error: "Max teams must be greater than or equal to min teams." };

  // Only the player sign-up path checks a minimum, so a team-mode event stores
  // none — the detail page and the Rules page would otherwise advertise a
  // requirement nothing enforces. Dropped before the range checks, so a value
  // typed and then hidden by a mode switch can't fail a save on a field the
  // admin can no longer see.
  const collectsMinMmr = input.join_mode === "players";
  const min2v2 = collectsMinMmr && input.min_mmr_2v2 != null ? Number(input.min_mmr_2v2) : null;
  const min3v3 = collectsMinMmr && input.min_mmr_3v3 != null ? Number(input.min_mmr_3v3) : null;
  if (min2v2 !== null && (!Number.isInteger(min2v2) || min2v2 < 0 || min2v2 > 3000))
    return { error: "Min 2v2 MMR must be between 0 and 3000." };
  if (min3v3 !== null && (!Number.isInteger(min3v3) || min3v3 < 0 || min3v3 > 3000))
    return { error: "Min 3v3 MMR must be between 0 and 3000." };

  const prizes = sanitizePrizes(input);
  if (!prizes.value) return { error: prizes.error };

  return {
    value: {
      name,
      overview: input.overview?.trim() || null,
      min_teams: minTeams,
      team_limit: teamLimit || null,
      team_size: teamSize,
      join_mode: input.join_mode,
      team_assignment: teamAssignment,
      draft_open_at: input.draft_open_at || null,
      draft_close_at: input.draft_close_at || null,
      draft_start_at: input.draft_start_at || null,
      season_start_at: input.season_start_at || null,
      season_format: input.season_format ?? null,
      stage_starts: input.stage_starts ?? null,
      match_spacing_min: null,
      match_deadline_day: null,
      match_play_day: null,
      match_play_hour: null,
      min_mmr_2v2: min2v2 || null,
      min_mmr_3v3: min3v3 || null,
      is_test: input.is_test ?? false,
      stats_enabled: input.stats_enabled ?? true,
      sponsor_id: input.sponsor_id?.trim() || null,
      design_id: input.design_id?.trim() || null,
      ...prizes.value,
    },
  };
}

const PRIZE_FIELDS = [
  ["prize_1st", "1st place prize"],
  ["prize_2nd", "2nd place prize"],
  ["prize_3rd4th", "3rd-4th place prize"],
  ["sponsor_prize_1st", "1st place sponsor prize"],
  ["sponsor_prize_2nd", "2nd place sponsor prize"],
  ["sponsor_prize_3rd4th", "3rd-4th place sponsor prize"],
] as const;

type Prizes = Record<(typeof PRIZE_FIELDS)[number][0], number | null>;

function sanitizePrizes(input: TournamentInput): { value: Prizes; error?: undefined } | { value?: undefined; error: string } {
  const value = {} as Prizes;
  for (const [key, label] of PRIZE_FIELDS) {
    const n = input[key] != null ? Number(input[key]) : null;
    if (n !== null && (!Number.isInteger(n) || n < 0))
      return { error: `${label} must be a non-negative whole number.` };
    value[key] = n || null;
  }
  return { value };
}

// Off for now. Both announcements below are built and working; flip this to true
// to turn them back on. Typed boolean rather than inferred `false` so the guarded
// blocks stay live code to the compiler instead of narrowing to dead branches.
const ANNOUNCE_TOURNAMENT_CHANGES: boolean = false;

// The body carries no dates. A push is a server-rendered string and there is no
// viewer timezone to render one in (same reason the check-in pushes in
// discord-bot.ts point at a page instead of naming a time), so the schedule is
// left to /dashboard, where <LocalTime> shows every date in the reader's own zone.
function tournamentHeadline(t: TournamentInput): string {
  const parts = [`${t.team_size}v${t.team_size}`];
  const c = combinedPrizes(t);
  const pool = prizePoolTotal(c.prize_1st, c.prize_2nd, c.prize_3rd4th);
  if (pool > 0) parts.push(`$${pool.toLocaleString()} prize pool`);
  parts.push(t.join_mode === "teams" ? "team sign-ups" : "solo sign-ups");
  return parts.join(" · ");
}

// An edit touches every column, so a notification on any write would fire for a
// typo fixed in the overview. Only these move the plans a player has already
// made; everything else changes silently.
const NOTIFIED_FIELDS = [
  "name",
  "team_size",
  "join_mode",
  "draft_open_at",
  "draft_close_at",
  "draft_start_at",
  "season_start_at",
  "prize_1st",
  "prize_2nd",
  "prize_3rd4th",
  "sponsor_prize_1st",
  "sponsor_prize_2nd",
  "sponsor_prize_3rd4th",
] as const;

const CHANGE_LABELS: Record<(typeof NOTIFIED_FIELDS)[number], string> = {
  name: "name",
  team_size: "team size",
  join_mode: "sign-up mode",
  draft_open_at: "schedule",
  draft_close_at: "schedule",
  draft_start_at: "schedule",
  season_start_at: "schedule",
  prize_1st: "prize pool",
  prize_2nd: "prize pool",
  prize_3rd4th: "prize pool",
  sponsor_prize_1st: "prize pool",
  sponsor_prize_2nd: "prize pool",
  sponsor_prize_3rd4th: "prize pool",
};

const DATE_FIELDS = new Set(["draft_open_at", "draft_close_at", "draft_start_at", "season_start_at"]);

// Postgres hands a timestamptz back in its own format ("+00:00"), which never
// string-matches the ISO the form submitted. Compared as instants instead, or
// every save would report a schedule change it didn't make.
function unchanged(field: string, before: unknown, after: unknown): boolean {
  if (before == null || after == null) return (before ?? null) === (after ?? null);
  if (DATE_FIELDS.has(field)) {
    const a = new Date(before as string).getTime();
    const b = new Date(after as string).getTime();
    if (!Number.isNaN(a) && !Number.isNaN(b)) return a === b;
  }
  return before === after;
}

function listChanges(labels: string[]): string {
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

export async function listTournaments(): Promise<Tournament[]> {
  await verifyAdmin();
  const { data } = await supabaseAdmin
    .from("tournaments")
    .select("*")
    .order("created_at", { ascending: false });
  return (data ?? []) as Tournament[];
}

export async function createTournament(input: TournamentInput) {
  await verifyAdmin();
  const { value, error } = sanitize(input);
  if (error) return { error };

  const { error: dbError } = await supabaseAdmin.from("tournaments").insert({
    ...value,
    status: "scheduled",
    updated_at: new Date().toISOString(),
  });
  if (dbError) return { error: dbError.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  // A test tournament is staff scaffolding — announcing it would put a fixture
  // nobody can enter in front of the whole league. The flag reroutes it to the
  // staff who opted into test-tournament notifications rather than dropping it,
  // which is why this no longer skips the call outright.
  if (ANNOUNCE_TOURNAMENT_CHANGES) {
    pushToAllApproved({
      title: `New Tournament: ${value!.name}`,
      body: `${tournamentHeadline(value!)}. Open the dashboard for sign-up times and details.`,
      url: "/dashboard",
      tag: "tournament-created",
      category: "tournament",
      testTournament: !!value!.is_test,
    }).catch(() => {});
  }

  return { ok: true, message: `Tournament "${value!.name}" scheduled.` };
}

export async function updateTournament(id: string, input: TournamentInput) {
  await verifyAdmin();
  const { data: current } = await supabaseAdmin
    .from("tournaments").select("status").eq("id", id).maybeSingle();
  if (current?.status === "active") return updateLiveTournament(id, input);

  const { value, error } = sanitize(input);
  if (error) return { error };

  const { data: existing } = await supabaseAdmin
    .from("tournaments")
    // Spelled out because the typed client parses the select at compile time and
    // can't read a template literal. Keep in step with NOTIFIED_FIELDS.
    .select(
      "status, is_test, name, team_size, join_mode, draft_open_at, draft_close_at, draft_start_at, season_start_at, prize_1st, prize_2nd, prize_3rd4th, sponsor_prize_1st, sponsor_prize_2nd, sponsor_prize_3rd4th",
    )
    .eq("id", id)
    .single();
  if (!existing) return { error: "Tournament not found." };
  if (existing.status !== "scheduled")
    return { error: "Only scheduled tournaments can be edited." };

  // Read before the write, compared against the sanitized value rather than the
  // raw input — sanitize() folds 0 to null, which would otherwise read as a
  // change on every save.
  // Typed against the whitelist rather than cast loose: if the select above ever
  // loses a field, this stops compiling instead of silently reading undefined
  // and reporting that field as changed on every save.
  const before: Record<(typeof NOTIFIED_FIELDS)[number], unknown> = existing;
  const changedLabels = [
    ...new Set(
      NOTIFIED_FIELDS.filter(
        (f) => !unchanged(f, before[f], (value as unknown as Record<string, unknown>)[f]),
      ).map((f) => CHANGE_LABELS[f]),
    ),
  ];

  // `name` is the one whitelist field whose label tells the reader nothing: a
  // notification headed by a name they have never seen, saying the name changed,
  // is unreadable unless the old name appears beside it. It gets a sentence of
  // its own. Derived from the label list rather than re-diffed so the two can't
  // disagree about whether the rename happened.
  const renamed = changedLabels.includes(CHANGE_LABELS.name);
  const otherLabels = changedLabels.filter((l) => l !== CHANGE_LABELS.name);

  // A reminder sent for the old start would otherwise be the only one sent.
  const rearm: Record<string, null> = {};
  if (value!.season_start_at && !sameMinute(value!.season_start_at, existing.season_start_at)) {
    const lead = new Date(value!.season_start_at).getTime() - Date.now();
    if (lead > 24 * 60 * 60 * 1000) rearm.reminder_24h_sent_at = null;
    if (lead > START_REMINDER_LEAD_MS) rearm.reminder_2h_sent_at = null;
  }

  const { error: dbError } = await supabaseAdmin
    .from("tournaments")
    .update({ ...value, ...rearm, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (dbError) return { error: dbError.message };

  // The public detail view is a search param on /dashboard, not its own route,
  // so without this an edited overview stays stale on the Overview tab.
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  // Silent when the edit only touched the overview, MMR floors, format internals
  // or anything else off the whitelist.
  if (ANNOUNCE_TOURNAMENT_CHANGES && changedLabels.length) {
    const sentences: string[] = [];
    if (renamed) sentences.push(`${existing.name} is now called ${value!.name}.`);
    if (otherLabels.length)
      sentences.push(`The ${listChanges(otherLabels)} ${renamed ? "also " : ""}changed.`);
    sentences.push("Open the dashboard for the latest details.");

    pushToAllApproved({
      title: `${value!.name} Updated`,
      body: sentences.join(" "),
      url: "/dashboard",
      tag: "tournament-updated",
      category: "tournament",
      // Either side being a test is enough. An edit that flips test mode off is
      // still an edit to something the league has never been told about, and the
      // body lists only what changed — "the format and prize pool changed" is a
      // strange first thing to hear about a tournament. Announcing it properly is
      // what the create push is for.
      testTournament: !!existing.is_test || !!value!.is_test,
    }).catch(() => {});
  }

  return { ok: true, message: "Tournament updated." };
}

// The form round-trips times through a minute-precision datetime-local input, so
// an untouched time can come back a few seconds off the stored one.
function sameMinute(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) < 60_000;
}

const inFuture = (iso: string | null | undefined) => !!iso && new Date(iso).getTime() > Date.now();

// A running tournament has copied its format, team size, stats switch and test
// flag into league_settings and built its bracket from them, and its sign-ups are
// closed. So only what nothing has consumed yet may change: the presentation, and
// any time whose milestone hasn't happened. Every other field the form sends is
// ignored rather than rejected, because the form sends the whole tournament.
async function updateLiveTournament(id: string, input: TournamentInput) {
  const name = input.name?.trim();
  if (!name) return { error: "Tournament name is required." };

  const [{ data: t }, { data: live }] = await Promise.all([
    supabaseAdmin
      .from("tournaments")
      .select("join_mode, draft_start_at, season_start_at, stage_starts, teams_formed_at, bracket_generated_at")
      .eq("id", id)
      .single(),
    supabaseAdmin.from("league_settings").select("draft_active, season_active").single(),
  ]);
  if (!t) return { error: "Tournament not found." };
  const prizes = sanitizePrizes(input);
  if (!prizes.value) return { error: prizes.error };

  // Prizes are safe to change mid-event: payouts and career points are only read
  // from them when the tournament completes.
  const update: Record<string, unknown> = {
    name,
    overview: input.overview?.trim() || null,
    sponsor_id: input.sponsor_id?.trim() || null,
    design_id: input.design_id?.trim() || null,
    ...prizes.value,
    updated_at: new Date().toISOString(),
  };

  // Hand-built teams never stamp teams_formed_at, so the bracket and the runtime
  // flags are checked too — a formation time moved past any of them would form
  // teams again and reshuffle the rosters under a built bracket.
  const teamsFormed = !!t.teams_formed_at || !!t.bracket_generated_at || !!live?.draft_active || !!live?.season_active;
  let draftStart = t.draft_start_at as string | null;
  if (t.join_mode === "players" && !sameMinute(input.draft_start_at, t.draft_start_at)) {
    if (teamsFormed) return { error: "Teams are already formed, so their formation time can't change." };
    if (!inFuture(input.draft_start_at)) return { error: "The new team formation time has to be in the future." };
    draftStart = input.draft_start_at;
    update.draft_start_at = draftStart;
  }

  // Gated on the season actually running rather than on the time having passed:
  // a start that failed leaves a past time behind, and that is exactly the one
  // that needs moving.
  const storedStart = t.season_start_at as string | null;
  const startMoved = !sameMinute(input.season_start_at, storedStart);
  const seasonStart = startMoved ? input.season_start_at : storedStart;
  if (startMoved) {
    if (live?.season_active) return { error: "The tournament has already started, so its start time can't change." };
    if (!inFuture(seasonStart)) return { error: "The new start time has to be in the future." };
    update.season_start_at = seasonStart;
    // A reminder sent for the old time would otherwise be the only one sent.
    const lead = new Date(seasonStart!).getTime() - Date.now();
    if (lead > 24 * 60 * 60 * 1000) update.reminder_24h_sent_at = null;
    if (lead > START_REMINDER_LEAD_MS) update.reminder_2h_sent_at = null;
  }
  if (!teamsFormed && draftStart && seasonStart && new Date(draftStart) >= new Date(seasonStart))
    return { error: "Teams have to be formed before the tournament starts." };

  // Merged key by key onto what is stored, so a stage the form leaves blank keeps
  // its time and an empty schedule can't wipe the column. The form locks its
  // preview team count while live, which is what keeps its stage keys stable.
  const storedStages = (t.stage_starts as Record<string, string> | null) ?? {};
  const inputStages = input.stage_starts ?? {};
  const nextStages = { ...storedStages };
  let stagesMoved = false;
  for (const key of new Set([...Object.keys(storedStages), ...Object.keys(inputStages)])) {
    const stored = storedStages[key] as string | undefined;
    if (stored && sameMinute(stored, storedStart)) {
      if (startMoved) { nextStages[key] = seasonStart!; stagesMoved = true; }
      continue;
    }
    const next = inputStages[key];
    if (!next || sameMinute(next, stored)) continue;
    if (!stored && sameMinute(next, seasonStart)) { nextStages[key] = seasonStart!; stagesMoved = true; continue; }
    if (stored && !inFuture(stored)) return { error: "A stage that has already started can't be moved." };
    if (!inFuture(next)) return { error: "A new stage time has to be in the future." };
    if (seasonStart && new Date(next) <= new Date(seasonStart))
      return { error: "A later stage has to start after the tournament does." };
    nextStages[key] = next;
    stagesMoved = true;
  }
  if (stagesMoved) update.stage_starts = nextStages;

  const { error } = await supabaseAdmin.from("tournaments").update(update).eq("id", id);
  if (error) return { error: error.message };

  // The bracket is built 30 minutes ahead, and its opening round carries the old
  // start time everywhere a player looks.
  if (startMoved && t.bracket_generated_at) await stampOpeningRoundTime(seasonStart!);

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/schedule");
  revalidatePath("/dashboard/my-team");
  return { ok: true, message: "Tournament updated." };
}

export async function cancelTournament(id: string) {
  await verifyAdmin();
  const { data: existing } = await supabaseAdmin
    .from("tournaments").select("status").eq("id", id).single();
  if (!existing) return { error: "Tournament not found." };
  if (existing.status === "completed")
    return { error: "Completed tournaments cannot be cancelled." };

  // Cancelling the active tournament aborts it: wipe matches/teams, unassign
  // players, strip Discord roles (via resetSeason), and clear the live pointer.
  if (existing.status === "active") {
    const { data: settings } = await supabaseAdmin
      .from("league_settings").select("active_tournament_id").single();
    if ((settings?.active_tournament_id as string | null) === id) {
      await resetSeason();
      await supabaseAdmin.from("league_settings")
        .update({ active_tournament_id: null, stats_enabled: true, team_size: DEFAULT_TEAM_SIZE, updated_at: new Date().toISOString() })
        .not("id", "is", null);
    }
  }

  const { error } = await supabaseAdmin
    .from("tournaments")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  return { ok: true, message: "Tournament cancelled." };
}

export async function openSignups(id: string) {
  await verifyAdmin();
  const { data: t } = await supabaseAdmin.from("tournaments").select("status, signups_closed").eq("id", id).single();
  if (!t) return { error: "Tournament not found." };
  if (t.status !== "scheduled") return { error: "Only scheduled tournaments can open sign-ups." };
  if ((t as { signups_closed?: boolean }).signups_closed) {
    return { error: "Sign-ups have already been closed and cannot be reopened." };
  }

  const { error } = await supabaseAdmin
    .from("tournaments")
    .update({ signups_open: true, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };

  const { data: tName } = await supabaseAdmin.from("tournaments").select("name, is_test").eq("id", id).single();

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  pushToAllApproved({
    title: `${tName?.name ?? "Tournament"} Signups Open`,
    body: "Sign up now before the deadline closes.",
    url: "/dashboard",
    tag: "signups-open",
    category: "tournament",
    testTournament: !!tName?.is_test,
  }).catch(() => {});

  return { ok: true, message: "Sign-ups opened." };
}

export async function closeSignups(id: string) {
  await verifyAdmin();
  const { data: tName } = await supabaseAdmin.from("tournaments").select("name, join_mode, team_assignment, is_test").eq("id", id).single();

  const { error } = await supabaseAdmin
    .from("tournaments")
    .update({ signups_open: false, signups_closed: true, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  const notified = await pushToTournamentEntrants(id, tName?.join_mode, {
    title: `${tName?.name ?? "Tournament"} Signups Closed`,
    body: tName?.team_assignment === "auto_balance"
      ? "Signups have closed. Teams will be generated soon."
      : "Signups have closed. The draft will begin soon.",
    url: "/dashboard",
    tag: "signups-closed",
    category: "tournament",
    testTournament: !!tName?.is_test,
  }).catch((): string[] => []);
  pushToAdmins({
    title: `${tName?.name ?? "Tournament"} Signups Closed`,
    body: "Tournament signups have closed.",
    url: "/dashboard/admin",
    tag: "signups-closed-admin",
    testTournament: !!tName?.is_test,
  }, undefined, { skipDiscordIds: notified }).catch(() => {});

  return { ok: true, message: "Sign-ups closed." };
}

export async function removeTournamentEntry(tournamentId: string, playerId: string) {
  await verifyAdmin();
  const { data: t } = await supabaseAdmin.from("tournaments").select("status").eq("id", tournamentId).single();
  if (!t) return { error: "Tournament not found." };
  if (t.status !== "scheduled") return { error: "Sign-ups can only be edited before a tournament is activated." };

  const { error } = await supabaseAdmin
    .from("tournament_entries")
    .delete()
    .eq("tournament_id", tournamentId)
    .eq("player_id", playerId);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  return { ok: true };
}

export async function removeTeamSignup(teamSignupId: string) {
  await verifyAdmin();
  const { data: signup } = await supabaseAdmin.from("team_signups").select("tournament_id").eq("id", teamSignupId).single();
  if (!signup) return { error: "Team signup not found." };

  const { data: t } = await supabaseAdmin.from("tournaments").select("status").eq("id", signup.tournament_id).single();
  if (!t) return { error: "Tournament not found." };
  if (t.status !== "scheduled") return { error: "Sign-ups can only be edited before a tournament is activated." };

  await supabaseAdmin.from("team_signup_members").delete().eq("team_signup_id", teamSignupId);
  const { error } = await supabaseAdmin.from("team_signups").delete().eq("id", teamSignupId);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");

  return { ok: true };
}

export async function activateTournament(id: string) {
  await verifyAdmin();

  const { data: t } = await supabaseAdmin
    .from("tournaments").select("status, join_mode, name, min_teams, team_limit, team_size").eq("id", id).single();
  if (!t) return { error: "Tournament not found." };
  if (t.status !== "scheduled") return { error: "Only scheduled tournaments can be activated." };

  const minTeams: number = (t as { min_teams?: number }).min_teams ?? 0;
  if (minTeams > 0) {
    let actualCount = 0;
    let unit: string;

    if (t.join_mode === "players") {
      const { count } = await supabaseAdmin
        .from("tournament_entries")
        .select("*", { count: "exact", head: true })
        .eq("tournament_id", id);
      const playerCount = count ?? 0;
      actualCount = Math.floor(playerCount / normalizeTeamSize((t as { team_size?: number }).team_size));
      unit = `teams (${playerCount} players → ${actualCount} teams)`;
    } else {
      const { count } = await supabaseAdmin
        .from("team_signups")
        .select("*", { count: "exact", head: true })
        .eq("tournament_id", id);
      actualCount = count ?? 0;
      unit = "teams";
    }

    if (actualCount < minTeams) {
      const reason = `Not enough ${unit} signed up (${actualCount} of ${minTeams} minimum).`;
      await supabaseAdmin.from("tournaments").update({
        status: "cancelled",
        summary: { champion: null, runnerUp: null, finalStandings: [], cancellationReason: reason },
        updated_at: new Date().toISOString(),
      }).eq("id", id);
      revalidatePath("/dashboard/admin");
      revalidatePath("/dashboard");
      return { error: `Cancelled: ${reason}` };
    }
  }

  // Bridge the tournament's joiners into the live runtime.
  const res = await activateTournamentRuntime(id);
  if (!res.ok) return { error: res.error ?? "Failed to activate." };

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  return {
    ok: true,
    message: t.join_mode === "teams"
      ? `"${t.name}" is now active. Finalize team sign-ups, then start the season.`
      : `"${t.name}" is now active. Its pool is loaded — start the draft or auto-balance.`,
  };
}

/** Champion + final standings derived from completed matches. Snapshots rosters, logos, and stat leaders before reset. */
async function computeSummary(statsEnabled: boolean): Promise<TournamentSummary> {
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
    // A stats-disabled tournament has no replays behind it, so leaving topStats
    // undefined is what suppresses the podium's stat leaders and MVP crown.
    statsEnabled ? computeTopStats() : Promise.resolve(undefined),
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

  const standings = (allTeams ?? [])
    .map((t) => ({
      name: t.name,
      wins: records[t.id]?.wins ?? 0,
      losses: records[t.id]?.losses ?? 0,
    }))
    .filter((t) => t.wins + t.losses > 0)
    .sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));

  // The deciding match outranks the standings: a DE bracket reset leaves the
  // runner-up with more series wins than the champion. Standings stay as the
  // record table, so they can legitimately disagree with first place.
  const byId = (id: string | null | undefined) => (allTeams ?? []).find((t) => t.id === id) ?? null;
  const championTeam = decided ? byId(decided.championId) : byId((allTeams ?? []).find((t) => t.name === standings[0]?.name)?.id);
  const runnerUpTeam = decided ? byId(decided.runnerUpId) : byId((allTeams ?? []).find((t) => t.name === standings[1]?.name)?.id);
  const topIds = [championTeam?.id, runnerUpTeam?.id].filter((id): id is string => !!id);

  // The id is what the podium joins on. A username is a Discord handle the player
  // can change, and discord-sync rewrites the players row when they do, which used
  // to leave the snapshot pointing at nobody — no avatar, no MVP crown.
  const { data: rosterPlayers } = topIds.length
    ? await supabaseAdmin.from("players").select("id, username, display_name, team_id").in("team_id", topIds)
    : { data: [] as { id: string; username: string; display_name: string | null; team_id: string }[] };

  const byTeam = (id: string | undefined) =>
    (rosterPlayers ?? [])
      .filter((p) => p.team_id === id)
      .map((p) => ({ id: p.id, username: p.username, displayName: p.display_name ?? null }));

  return {
    champion: championTeam?.name ?? standings[0]?.name ?? null,
    runnerUp: runnerUpTeam?.name ?? standings[1]?.name ?? null,
    finalStandings: standings,
    championLogoUrl: (championTeam?.logo_url as string | null) ?? null,
    runnerUpLogoUrl: (runnerUpTeam?.logo_url as string | null) ?? null,
    championPlayers: byTeam(championTeam?.id),
    runnerUpPlayers: byTeam(runnerUpTeam?.id),
    topStats,
  };
}

export async function completeTournament() {
  await verifyAdmin();

  const { data: settings } = await supabaseAdmin
    .from("league_settings").select("active_tournament_id").single();
  const activeId = settings?.active_tournament_id as string | null | undefined;
  if (!activeId) return { error: "No active tournament to complete." };

  const { data: tournament } = await supabaseAdmin
    .from("tournaments")
    .select("is_test, stats_enabled, name, season_format, join_mode, team_assignment, started_at, prize_1st, prize_2nd, prize_3rd4th, sponsor_prize_1st, sponsor_prize_2nd, sponsor_prize_3rd4th")
    .eq("id", activeId).single();
  const isTest = tournament?.is_test ?? false;

  // Snapshot the summary AND the full archive BEFORE resetSeason wipes the matches/teams.
  // A test event is archived on the same terms as a real one so that it can be
  // exported after completion — there is no second chance, since resetSeason
  // below deletes the matches and rosters both are derived from. What makes it a
  // test is what happens to the archive afterwards, not whether one is taken:
  // the row stays hidden_from_home (which is what Podium, the nav and the
  // dashboard's past-events list filter on, for staff too) and it is never
  // indexed into player_event_results, so a fake placement can't reach a real
  // player's profile. rebuildEventResults() skips is_test for the same reason.
  const endedAt = new Date().toISOString();
  // The fantasy season played on this event ends with it, snapshotted here for
  // the same reason. A test event never ends a real fantasy season.
  const [summary, eventArchive, fantasy] = await Promise.all([
    computeSummary(tournament?.stats_enabled ?? true),
    computeFullArchive({
      kind: "tournament",
      name: tournament!.name,
      formatPreset: null,
      seasonFormat: tournament!.season_format ?? null,
      joinMode: (tournament!.join_mode as "teams" | "players" | null) ?? null,
      teamAssignment: (tournament!.team_assignment as "snake_draft" | "auto_balance" | null) ?? null,
      // The combined pool is what's archived, so sponsor money counts toward career points.
      prize1st: combinedPrizes(tournament!).prize_1st,
      prize2nd: combinedPrizes(tournament!).prize_2nd,
      prize3rd4th: combinedPrizes(tournament!).prize_3rd4th,
      startedAt: tournament!.started_at ?? null,
      endedAt,
    }),
    isTest ? null : snapshotFantasySeason(),
  ]);
  const fullArchive = fantasy ? { ...eventArchive, fantasy: fantasy.archive } : eventArchive;
  await supabaseAdmin
    .from("tournaments")
    .update({
      status: "completed",
      summary,
      full_archive: fullArchive,
      ...(isTest ? { hidden_from_home: true } : {}),
      ended_at: endedAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", activeId);

  // Index the archive into per-player rows for profiles. Derived data, so a
  // failure here must not take the completion with it — the archive is
  // already written and rebuildEventResults() can regenerate this later.
  if (!isTest) {
    try {
      await recordEventResults(activeId, fullArchive);
    } catch (e) {
      console.error("[completeTournament] failed to record player event results", e);
    }
  }

  // Before the reset, which would otherwise cancel it as an event ended unarchived.
  if (fantasy) await endFantasySeason(fantasy, "tournament", activeId);

  // Reuse the existing season-reset (wipes matches, unassigns players, strips roles).
  await resetSeason();

  // Clear the live pointer (resetSeason doesn't know about it). Stats and team
  // size go back to their defaults — only a tournament can change them, and this
  // one is over; a stale 1v1 here would silently size the next season's draft.
  await supabaseAdmin.from("league_settings")
    .update({ active_tournament_id: null, stats_enabled: true, team_size: DEFAULT_TEAM_SIZE, updated_at: new Date().toISOString() })
    .not("id", "is", null);

  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard");
  if (isTest) return { ok: true, message: "Test tournament completed. Hidden from players — export it from the list below." };
  return { ok: true, message: "Tournament completed." };
}

export async function deleteEvent(
  kind: "tournament" | "season",
  id: string
): Promise<{ ok?: boolean; error?: string; message?: string }> {
  await verifyAdmin();

  if (kind === "tournament") {
    const { data: t } = await supabaseAdmin.from("tournaments").select("status, name").eq("id", id).single();
    if (!t) return { error: "Tournament not found." };
    if (t.status === "active") return { error: "Cannot delete an active tournament." };
    if (t.status === "scheduled") return { error: "Cancel the tournament before deleting it." };
    const { error } = await supabaseAdmin.from("tournaments").delete().eq("id", id);
    if (error) return { error: error.message };
    await cancelFantasyForEvent("tournament", id);
    revalidatePath("/dashboard/admin");
    revalidatePath("/dashboard");
    return { ok: true, message: `Deleted "${(t as { name: string }).name}".` };
  } else {
    const { data: s } = await supabaseAdmin.from("seasons").select("name").eq("id", id).single();
    if (!s) return { error: "Season not found." };
    const { error } = await supabaseAdmin.from("seasons").delete().eq("id", id);
    if (error) return { error: error.message };
    await cancelFantasyForEvent("season", id);
    revalidatePath("/dashboard/admin");
    revalidatePath("/dashboard");
    return { ok: true, message: `Deleted "${(s as { name: string }).name}".` };
  }
}
