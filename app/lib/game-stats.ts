import { supabaseAdmin } from "@/app/lib/supabase";
import { isCurrentlyKicked } from "@/app/lib/players";
import { fetchAllRows } from "@/app/lib/paginate";
import { mvpPointsOf, mvpScore } from "@/app/lib/stats-math";
import { resolveTeamSize } from "@/app/lib/team-size";

export type TopStatAccolade = { label: string; playerName: string; value: string; isMvp: boolean };
// mvpPlayerId is what consumers should join on; mvpUsername is kept because
// events archived before it existed have nothing else to go on.
export type TopStats = { accolades: TopStatAccolade[]; mvpUsername: string | null; mvpPlayerId: string | null };

type Agg = {
  username: string;
  games: number;
  goals: number;
  assists: number;
  saves: number;
  shots: number;
  score: number;
  demos: number;
  demoed: number;
};

/**
 * Every row here is the live event's, so they share one format, and
 * league_settings.team_size is still the event's own until the teardown after
 * resetSeason() puts it back.
 */
function aggMvp(a: Agg, teamSize: number): number {
  return mvpScore({ games: a.games, mvpPoints: mvpPointsOf(a, teamSize, a.games) });
}

/**
 * Stat leaders from every player_game_stats row currently live. Must be called
 * before resetSeason() deletes matches — player_game_stats.match_id cascades on
 * delete, so this data is unrecoverable once a season/tournament wipe runs.
 * Since only one season/tournament is ever live at a time, every row present
 * here belongs to the event that's completing.
 */
export async function computeTopStats(): Promise<TopStats> {
  const [statsRaw, players, teamSize] = await Promise.all([
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from("player_game_stats")
        .select("player_id, goals, assists, saves, shots, score, demos, demoed")
        .not("player_id", "is", null)
        .order("match_id")
        .order("game_number")
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from("players")
        .select("id, username, display_name, status, kick_reason, kicked_until")
        .eq("status", "approved")
        .order("id")
        .range(from, to)
    ),
    resolveTeamSize(),
  ]);

  const eligible = players.filter((p) => !isCurrentlyKicked(p.kick_reason, p.kicked_until));
  const nameById = Object.fromEntries(eligible.map((p) => [p.id, p.display_name ?? p.username]));
  const usernameById = Object.fromEntries(eligible.map((p) => [p.id, p.username]));

  const agg = new Map<string, Agg>();
  for (const r of statsRaw as {
    player_id: string; goals: number; assists: number; saves: number; shots: number; score: number;
    demos: number; demoed: number;
  }[]) {
    if (!r.player_id || !nameById[r.player_id]) continue;
    const prev = agg.get(r.player_id) ?? { username: nameById[r.player_id], games: 0, goals: 0, assists: 0, saves: 0, shots: 0, score: 0, demos: 0, demoed: 0 };
    agg.set(r.player_id, {
      username: prev.username,
      games: prev.games + 1,
      goals: prev.goals + (r.goals ?? 0),
      assists: prev.assists + (r.assists ?? 0),
      saves: prev.saves + (r.saves ?? 0),
      shots: prev.shots + (r.shots ?? 0),
      score: prev.score + (r.score ?? 0),
      demos: prev.demos + (r.demos ?? 0),
      demoed: prev.demoed + (r.demoed ?? 0),
    });
  }

  const entries = [...agg.entries()];
  // Starting at 0 rather than -Infinity means a stat nobody recorded has no leader
  // at all. Demos are the live case: they only populate when a replay's network
  // stream parses, so a score-sheet-only event would otherwise hand "Demos Per
  // Game — 0.00" to whichever player happened to aggregate first.
  const leader = (valueFn: (a: Agg) => number) => {
    let bestId: string | null = null;
    let bestVal = 0;
    for (const [id, a] of entries) {
      const v = valueFn(a);
      if (v > bestVal) { bestVal = v; bestId = id; }
    }
    return bestId ? { id: bestId, agg: agg.get(bestId)!, value: bestVal } : null;
  };

  if (entries.length === 0) return { accolades: [], mvpUsername: null, mvpPlayerId: null };

  const mvp = leader((a) => aggMvp(a, teamSize));
  const points = leader((a) => (a.games > 0 ? a.score / a.games : 0));
  const goals = leader((a) => (a.games > 0 ? a.goals / a.games : 0));
  const assists = leader((a) => (a.games > 0 ? a.assists / a.games : 0));
  const saves = leader((a) => (a.games > 0 ? a.saves / a.games : 0));
  const shots = leader((a) => (a.games > 0 ? a.shots / a.games : 0));
  const demos = leader((a) => (a.games > 0 ? a.demos / a.games : 0));

  const accolades: TopStatAccolade[] = [];
  let mvpUsername: string | null = null;
  let mvpPlayerId: string | null = null;

  if (mvp) {
    mvpUsername = usernameById[mvp.id] ?? null;
    mvpPlayerId = mvp.id;
    accolades.push({ label: "MVP", playerName: mvp.agg.username, value: mvp.value.toFixed(3), isMvp: true });
  }
  if (points) accolades.push({ label: "Points Per Game", playerName: points.agg.username, value: Math.round(points.value).toString(), isMvp: false });
  if (goals) accolades.push({ label: "Goals Per Game", playerName: goals.agg.username, value: goals.value.toFixed(2), isMvp: false });
  if (assists) accolades.push({ label: "Assists Per Game", playerName: assists.agg.username, value: assists.value.toFixed(2), isMvp: false });
  if (saves) accolades.push({ label: "Saves Per Game", playerName: saves.agg.username, value: saves.value.toFixed(2), isMvp: false });
  if (shots) accolades.push({ label: "Shots Per Game", playerName: shots.agg.username, value: shots.value.toFixed(2), isMvp: false });
  if (demos) accolades.push({ label: "Demos Per Game", playerName: demos.agg.username, value: demos.value.toFixed(2), isMvp: false });

  return { accolades, mvpUsername, mvpPlayerId };
}
