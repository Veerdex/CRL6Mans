import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { decrypt } from "@/app/lib/session";
import { supabaseAdmin } from "@/app/lib/supabase";
import { type Player } from "@/app/lib/players";
import { displayRatingFromRow } from "@/app/lib/rating";
import { hidesActiveTestTournament } from "@/app/lib/test-tournament";
import { resolveTeamSize } from "@/app/lib/team-size";
import { mvpPointsOf } from "@/app/lib/stats-math";
import PlayersList from "./players-list";
import type { StatAgg } from "./player-stats-modal";
import { SponsoredByLine } from "@/app/dashboard/sponsored-by-line";
export default async function PlayersPage() {
  const cookieStore = await cookies();
  const session = await decrypt(cookieStore.get("session")?.value);
  if (!session?.userId) redirect("/login");

  // Players is not an event tab, so it stays visible while a test tournament
  // runs — but everything on it is the live event's: the list is the draft pool
  // (activateTournamentRuntime sets draft_entered for the test roster) and the
  // columns are the live scoreboard. For a player who can't see that tournament
  // the page has to read as it does between events, or the test's roster and its
  // stats are on a tab nobody thought to hide.
  const hidden = await hidesActiveTestTournament(session.userId);

  const [{ data: playersRaw }, { data: teams }, { data: statsRaw }, teamSize] = await Promise.all([
    supabaseAdmin
      .from("players")
      .select(
        "id, discord_id, username, display_name, avatar, peak_3v3, current_3v3, rv_adjustment, peak_2v2, current_2v2, peak_1v1, current_1v1, tracker_url, team_id, created_at, status, draft_entered"
      )
      .eq("status", "approved")
      .eq("draft_entered", true),
    supabaseAdmin.from("teams").select("id, name"),
    supabaseAdmin
      .from("player_game_stats")
      .select("player_id, goals, assists, saves, shots, score")
      .not("player_id", "is", null),
    resolveTeamSize(),
  ]);

  const ratingOf = (p: Player) => displayRatingFromRow(p);
  const players = hidden ? [] : ((playersRaw ?? []) as Player[]).sort((a, b) => ratingOf(b) - ratingOf(a));

  const teamNames: Record<string, string> = {};
  teams?.forEach((t) => { teamNames[t.id] = t.name; });

  const statsByPlayer: Record<string, StatAgg> = {};
  for (const r of (hidden ? [] : (statsRaw ?? [])) as { player_id: string; goals: number; assists: number; saves: number; shots: number; score: number }[]) {
    if (!r.player_id) continue;
    const prev = statsByPlayer[r.player_id] ?? { games: 0, totalGoals: 0, totalAssists: 0, totalSaves: 0, totalShots: 0, totalScore: 0, mvpPoints: 0 };
    statsByPlayer[r.player_id] = {
      games:        prev.games        + 1,
      totalGoals:   prev.totalGoals   + r.goals,
      totalAssists: prev.totalAssists + r.assists,
      totalSaves:   prev.totalSaves   + r.saves,
      totalShots:   prev.totalShots   + r.shots,
      totalScore:   prev.totalScore   + r.score,
      mvpPoints:    prev.mvpPoints    + mvpPointsOf(r, teamSize),
    };
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="flex items-center gap-2 flex-wrap mb-6">
        <h1 className="text-2xl font-bold text-white">Players</h1>
        <SponsoredByLine tabKey="players" />
      </div>
      {players.length === 0 ? (
        <p className="text-zinc-500 text-sm">No players have entered the draft pool yet.</p>
      ) : (
        <PlayersList players={players} teamNames={teamNames} statsByPlayer={statsByPlayer} />
      )}
    </div>
  );
}
