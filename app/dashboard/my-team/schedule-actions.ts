"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decrypt } from "@/app/lib/session";
import { isModeratorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { notifyMatchChannel } from "@/app/lib/match-notifications";
import { getGuildRoles } from "@/app/lib/discord-api";
import {
  teamPing,
  timeProposedPost,
  timeAcceptedPost,
  timeWithdrawnPost,
  timeRejectedPost,
} from "@/app/lib/match-embeds";
import { canonicalStage } from "@/app/dashboard/admin/schedule-utils";
import { pushToAdmins } from "@/app/lib/push";
import { checkInTeam, createChannelIfCheckInOpen, postCheckInToChannel,processExpiredCheckIns, openReadyMatchChannels, isTournamentActive } from "@/app/lib/discord-bot";

type AdminSchedule = { type: string; playAt: string; deadlineAt: string };

// The admin-set schedule for a match's round, if any.
async function getAdminSchedule(stage: string, round: number): Promise<AdminSchedule | null> {
  const { data: ls } = await supabaseAdmin
    .from("league_settings").select("active_tournament_id").maybeSingle();
  const tid = (ls?.active_tournament_id as string | null) ?? null;
  const cs = canonicalStage(stage);
  const q = tid
    ? supabaseAdmin.from("round_schedules").select("schedule_type, play_at, deadline_at").eq("tournament_id", tid).eq("stage", cs).eq("round", round).maybeSingle()
    : supabaseAdmin.from("round_schedules").select("schedule_type, play_at, deadline_at").is("tournament_id", null).eq("stage", cs).eq("round", round).maybeSingle();
  const { data } = await q;
  return data
    ? { type: data.schedule_type as string, playAt: data.play_at as string, deadlineAt: data.deadline_at as string }
    : null;
}

// Whether a proposed time falls inside the admin's allowed window. A window type
// (range or weekly) is just the stored [playAt, deadlineAt] instant range
// (zone-independent); specific is the exact scheduled time.
function isInWindow(ms: number, sched: AdminSchedule): boolean {
  if (sched.type !== "specific") {
    return ms >= new Date(sched.playAt).getTime() && ms <= new Date(sched.deadlineAt).getTime();
  }
  return ms === new Date(sched.playAt).getTime();
}

async function getSession() {
  const cookieStore = await cookies();
  return decrypt(cookieStore.get("session")?.value);
}

type MatchRow = {
  home_team_id: string;
  away_team_id: string;
  status: string;
  stage: string;
  round: number;
  scheduled_at: string | null;
  schedule_proposed_by_team_id: string | null;
  schedule_accepted: boolean;
  schedule_admin_required: boolean;
  admin_scheduled: boolean;
};

async function getCaptainContext(matchId: string): Promise<
  | { ok: true; myTeamId: string; match: MatchRow }
  | { ok: false; error: string }
> {
  const session = await getSession();
  if (!session?.userId) redirect("/login");

  const { data: match } = await supabaseAdmin
    .from("matches")
    .select(
      "home_team_id, away_team_id, status, stage, round, scheduled_at, schedule_proposed_by_team_id, schedule_accepted, schedule_admin_required, admin_scheduled",
    )
    .eq("id", matchId)
    .single();

  if (!match) return { ok: false, error: "Match not found." };
  if (match.status === "completed")
    return { ok: false, error: "This match is already completed." };

  if (await isModeratorVerified(session.userId)) {
    return { ok: true, myTeamId: match.home_team_id as string, match: match as MatchRow };
  }

  const { data: player } = await supabaseAdmin
    .from("players")
    .select("team_id")
    .eq("discord_id", session.userId)
    .single();

  if (!player?.team_id) return { ok: false, error: "You are not on a team." };
  if (player.team_id !== match.home_team_id && player.team_id !== match.away_team_id)
    return { ok: false, error: "You are not in this match." };

  return { ok: true, myTeamId: player.team_id as string, match: match as MatchRow };
}

export async function proposeMatchTime(
  matchId: string,
  scheduledAt: string,
): Promise<{ ok?: boolean; error?: string; adminRequired?: boolean }> {
  const ctx = await getCaptainContext(matchId);
  if (!ctx.ok) return { error: ctx.error };
  const { myTeamId, match } = ctx;

  // Proposing a time is a season thing: a tournament match is played off its check-in
  // window, so MatchSchedulePanel renders CheckInRow for one and offers no proposal at
  // all. Guarded here as the entry point — accept, withdraw and reject all need a
  // proposal to exist first, so none of them is reachable once this one isn't.
  if (await isTournamentActive())
    return { error: "Tournament matches aren't scheduled — check in when your round opens." };

  const dt = new Date(scheduledAt);
  if (isNaN(dt.getTime())) return { error: "Invalid date/time." };
  if (dt.getTime() <= Date.now()) return { error: "Scheduled time must be in the future." };

  // Out-of-window proposals are still sent to the opponent, but flagged so they
  // require admin approval after the opponent confirms. Rescheduling an admin-pinned
  // match always needs admin approval (treated like a fixed "specific" time), and the
  // proposal supersedes the pin. A "custom" round requires the admin to sign off on
  // every match regardless of window, since per-match times are admin-set by design.
  const adminSched = await getAdminSchedule(match.stage, match.round);
  const isCustomRound = adminSched?.type === "custom";
  const adminRequired = match.admin_scheduled
    ? true
    : isCustomRound ? true
    : adminSched ? !isInWindow(dt.getTime(), adminSched) : false;

  const { error } = await supabaseAdmin
    .from("matches")
    .update({
      scheduled_at: dt.toISOString(),
      schedule_proposed_by_team_id: myTeamId,
      schedule_accepted: false,
      schedule_admin_required: adminRequired,
      admin_scheduled: false,
    })
    .eq("id", matchId);

  if (error) return { error: `Failed to save: ${error.message}` };

  try {
    const otherTeamId = myTeamId === match.home_team_id ? match.away_team_id : match.home_team_id;
    const [{ data: myTeam }, { data: otherTeam }] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", myTeamId).single(),
      supabaseAdmin.from("teams").select("name").eq("id", otherTeamId).single(),
    ]);
    if (myTeam?.name && otherTeam?.name) {
      const note = adminRequired
        ? isCustomRound
          ? "This round requires admin approval for every match time, so it will need admin sign-off after you confirm."
          : "⚠️ This time is **outside the scheduled window**, so it will need admin approval after you confirm."
        : "Head to the website to confirm or suggest a different time.";
      await notifyMatchChannel(matchId, timeProposedPost({
        teamName: myTeam.name,
        oppPing: teamPing(otherTeam.name, await getGuildRoles()),
        ts: Math.floor(dt.getTime() / 1000),
        isNewTime: !!match.scheduled_at,
        note,
      }));
    }
  } catch { /* best-effort */ }

  revalidatePath("/dashboard/my-team");
  revalidatePath("/dashboard/admin");
  return { ok: true, adminRequired };
}

export async function acceptMatchTime(
  matchId: string,
): Promise<{ ok?: boolean; error?: string }> {
  const ctx = await getCaptainContext(matchId);
  if (!ctx.ok) return { error: ctx.error };
  const { myTeamId, match } = ctx;

  if (!match.scheduled_at || !match.schedule_proposed_by_team_id)
    return { error: "No match time has been proposed yet." };
  if (match.schedule_accepted) return { error: "This time has already been accepted." };
  if (myTeamId === match.schedule_proposed_by_team_id)
    return { error: "You cannot accept your own proposal." };

  const { error } = await supabaseAdmin
    .from("matches")
    .update({ schedule_accepted: true })
    .eq("id", matchId);

  if (error) return { error: `Failed to accept: ${error.message}` };

  const needsAdmin = match.schedule_admin_required;

  try {
    const proposerTeamId = match.schedule_proposed_by_team_id;
    const [{ data: myTeam }, { data: proposerTeam }] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", myTeamId).single(),
      supabaseAdmin.from("teams").select("name").eq("id", proposerTeamId).single(),
    ]);
    if (myTeam?.name && proposerTeam?.name) {
      await notifyMatchChannel(matchId, timeAcceptedPost({
        teamName: myTeam.name,
        proposerPing: teamPing(proposerTeam.name, await getGuildRoles()),
        ts: Math.floor(new Date(match.scheduled_at).getTime() / 1000),
        needsAdmin,
      }));
    }
  } catch { /* best-effort */ }

  // Out-of-window times need an admin to sign off after both teams agree.
  if (needsAdmin) {
    try {
      await pushToAdmins({
        title: "Match time needs approval",
        body: "Two teams agreed on a time outside the scheduled window. Review it in the Admin panel.",
        url: "/dashboard/admin",
        tag: "schedule-override",
      }, "schedule_approvals");
    } catch { /* best-effort */ }
  }

  revalidatePath("/dashboard/my-team");
  revalidatePath("/dashboard/admin");
  return { ok: true };
}

export async function withdrawMatchTime(
  matchId: string,
): Promise<{ ok?: boolean; error?: string }> {
  const ctx = await getCaptainContext(matchId);
  if (!ctx.ok) return { error: ctx.error };
  const { myTeamId, match } = ctx;

  const { error } = await supabaseAdmin
    .from("matches")
    .update({
      scheduled_at: null,
      schedule_proposed_by_team_id: null,
      schedule_accepted: false,
      schedule_admin_required: false,
    })
    .eq("id", matchId);

  if (error) return { error: `Failed to withdraw: ${error.message}` };

  try {
    const otherTeamId = myTeamId === match.home_team_id ? match.away_team_id : match.home_team_id;
    const [{ data: myTeam }, { data: otherTeam }] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", myTeamId).single(),
      supabaseAdmin.from("teams").select("name").eq("id", otherTeamId).single(),
    ]);
    if (myTeam?.name && otherTeam?.name) {
      await notifyMatchChannel(matchId, timeWithdrawnPost({
        teamName: myTeam.name,
        oppPing: teamPing(otherTeam.name, await getGuildRoles()),
      }));
    }
  } catch { /* best-effort */ }

  revalidatePath("/dashboard/my-team");
  revalidatePath("/dashboard/admin");
  return { ok: true };
}

export async function rejectMatchTime(
  matchId: string,
): Promise<{ ok?: boolean; error?: string }> {
  const ctx = await getCaptainContext(matchId);
  if (!ctx.ok) return { error: ctx.error };
  const { myTeamId, match } = ctx;

  if (!match.scheduled_at || !match.schedule_proposed_by_team_id)
    return { error: "No match time has been proposed." };
  if (myTeamId === match.schedule_proposed_by_team_id)
    return { error: "You cannot reject your own proposal." };

  const proposedTs = Math.floor(new Date(match.scheduled_at).getTime() / 1000);

  const { error } = await supabaseAdmin
    .from("matches")
    .update({
      scheduled_at: null,
      schedule_proposed_by_team_id: null,
      schedule_accepted: false,
      schedule_admin_required: false,
    })
    .eq("id", matchId);

  if (error) return { error: `Failed to reject: ${error.message}` };

  try {
    const proposerTeamId = match.schedule_proposed_by_team_id;
    const [{ data: myTeam }, { data: proposerTeam }] = await Promise.all([
      supabaseAdmin.from("teams").select("name").eq("id", myTeamId).single(),
      supabaseAdmin.from("teams").select("name").eq("id", proposerTeamId).single(),
    ]);
    if (myTeam?.name && proposerTeam?.name) {
      await notifyMatchChannel(matchId, timeRejectedPost({
        teamName: myTeam.name,
        proposerPing: teamPing(proposerTeam.name, await getGuildRoles()),
        ts: proposedTs,
      }));
    }
  } catch { /* best-effort */ }

  revalidatePath("/dashboard/my-team");
  revalidatePath("/dashboard/admin");
  return { ok: true };
}

// ─── Tournament check-in ────────────────────────────────────────────────────────

export async function checkInForMatch(
  matchId: string,
): Promise<{ ok?: boolean; error?: string }> {
  const ctx = await getCaptainContext(matchId);
  if (!ctx.ok) return { error: ctx.error };

  // Window rules and the started_at stamp live in checkInTeam, shared with the
  // /checkin slash command so the two surfaces can't disagree.
  const result = await checkInTeam(matchId, ctx.myTeamId);
  if (!result.ok) return { error: result.error };

  // The channel normally already exists by now — it opens with the check-in window.
  // This stays as the backstop for a window whose pinger tick hasn't landed yet, and
  // no longer waits on the pair being complete: the window being open is enough.
  await createChannelIfCheckInOpen(matchId).catch(() => {});
  await postCheckInToChannel(matchId, result).catch(() => {});

  revalidatePath("/dashboard/my-team");
  return { ok: true };
}

// Client-fired when a check-in deadline passes while someone has the page open —
// processes expired check-ins (DQs) and opens any newly-ready channels. Idempotent.
export async function processCheckInsNow(): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session?.userId) return { ok: false };
  await processExpiredCheckIns().catch(() => {});
  await openReadyMatchChannels().catch(() => {});
  revalidatePath("/dashboard/my-team");
  return { ok: true };
}

// Fired from the dashboard layout so any player on any page nudges expired check-ins
// along, instead of the DQ waiting for the daily cron when neither team has my-team
// open. openReadyMatchChannels reads every match and can hit the Discord API, so this
// is throttled per server instance — Fluid Compute reuses instances, and the stamp is
// taken before the awaits so two concurrent requests can't both slip through.
// No revalidatePath: the caller is usually on some other page, and CheckInRow already
// refreshes the one page that needs it.
let lastSweepMs = 0;
const SWEEP_INTERVAL_MS = 60_000;

export async function sweepCheckIns(): Promise<{ swept: boolean }> {
  const session = await getSession();
  if (!session?.userId) return { swept: false };
  const now = Date.now();
  if (now - lastSweepMs < SWEEP_INTERVAL_MS) return { swept: false };
  lastSweepMs = now;
  await processExpiredCheckIns().catch(() => {});
  await openReadyMatchChannels().catch(() => {});
  return { swept: true };
}
