import "server-only";
import { supabaseAdmin } from "@/app/lib/supabase";
import { fetchAllRows } from "@/app/lib/paginate";
import { isTestEventActive } from "@/app/lib/test-tournament";
import { normalizeTeamSize, resolveTeamSize, DEFAULT_TEAM_SIZE } from "@/app/lib/team-size";
import { mvpPointsOf } from "@/app/lib/stats-math";
import { toThreeVsThree, type StatLine } from "@/app/lib/rv-adjustment";

type ScoreboardTotals = {
  games: number;
  goals: number;
  assists: number;
  saves: number;
  shots: number;
  score: number;
  demos: number;
  demoed: number;
};

export type CareerTotals = ScoreboardTotals & {
  /** Format-weighted MVP numerator — see MvpTotals in stats-math. */
  mvpPoints: number;
  /** Seeded games from events that recorded no score. Not counted in any display. */
  scorelessGames?: number;
  /**
   * The same totals with each format scaled to its 3v3 equivalent, for the RV
   * projection (rv-adjustment), which was fitted on 3v3. Never displayed.
   */
  equiv: StatLine;
};

export const ZERO_CAREER_TOTALS: CareerTotals = {
  games: 0, goals: 0, assists: 0, saves: 0, shots: 0, score: 0, demos: 0, demoed: 0, mvpPoints: 0,
  equiv: { score: 0, goals: 0, assists: 0, saves: 0, shots: 0 },
};
const ZERO = ZERO_CAREER_TOTALS;

type LiveRow = {
  player_id: string;
  goals: number; assists: number; saves: number; shots: number; score: number;
  demos: number | null; demoed: number | null;
};

type CareerRow = ScoreboardTotals & { player_id: string; team_size: number };

function addTotals(t: CareerTotals, s: ScoreboardTotals, teamSize: number) {
  t.games += s.games;
  t.goals += s.goals;
  t.assists += s.assists;
  t.saves += s.saves;
  t.shots += s.shots;
  t.score += s.score;
  t.demos += s.demos;
  t.demoed += s.demoed;
  t.mvpPoints += mvpPointsOf(s, teamSize, s.games);
  const e = toThreeVsThree(s, teamSize);
  t.equiv = {
    score: t.equiv.score + e.score,
    goals: t.equiv.goals + e.goals,
    assists: t.equiv.assists + e.assists,
    saves: t.equiv.saves + e.saves,
    shots: t.equiv.shots + e.shots,
  };
}

function fetchLiveRows() {
  return fetchAllRows<LiveRow>((from, to) =>
    supabaseAdmin
      .from("player_game_stats")
      .select("player_id, goals, assists, saves, shots, score, demos, demoed")
      .not("player_id", "is", null)
      .order("match_id")
      .order("game_number")
      .range(from, to)
  );
}

function addRow(t: CareerTotals, r: LiveRow, teamSize: number) {
  addTotals(
    t,
    {
      games: 1, goals: r.goals, assists: r.assists, saves: r.saves, shots: r.shots, score: r.score,
      demos: r.demos ?? 0, demoed: r.demoed ?? 0,
    },
    teamSize,
  );
}

/**
 * Fold every live player_game_stats row into the permanent all-time table, under
 * the live event's format — MVP weighs formats differently, so a player has one
 * row per team size.
 *
 * Must run immediately before resetSeason() deletes `matches`:
 * player_game_stats.match_id cascades on that delete, so once the matches are
 * gone the event's stats are unrecoverable. Consumed rows are deleted here so a
 * reset that throws part-way and gets retried cannot double-count them. It must
 * also run before the teardown resets league_settings.team_size.
 */
export async function rollUpCareerStats(): Promise<void> {
  const [rows, teamSize] = await Promise.all([fetchLiveRows(), resolveTeamSize()]);
  if (!rows.length) return;

  const byPlayer = new Map<string, CareerTotals>();
  for (const r of rows) {
    let t = byPlayer.get(r.player_id);
    if (!t) byPlayer.set(r.player_id, (t = { ...ZERO }));
    addRow(t, r, teamSize);
  }
  const playerIds = [...byPlayer.keys()];

  const { data: existing } = await supabaseAdmin
    .from("player_career_stats")
    .select("player_id, team_size, games, goals, assists, saves, shots, score, demos, demoed")
    .eq("team_size", teamSize)
    .in("player_id", playerIds);
  const priorById = new Map((existing ?? []).map((e: CareerRow) => [e.player_id, e]));

  const merged = [...byPlayer.entries()].map(([playerId, t]) => {
    const p = priorById.get(playerId);
    return {
      player_id: playerId,
      team_size: teamSize,
      games: (p?.games ?? 0) + t.games,
      goals: (p?.goals ?? 0) + t.goals,
      assists: (p?.assists ?? 0) + t.assists,
      saves: (p?.saves ?? 0) + t.saves,
      shots: (p?.shots ?? 0) + t.shots,
      score: (p?.score ?? 0) + t.score,
      demos: (p?.demos ?? 0) + t.demos,
      demoed: (p?.demoed ?? 0) + t.demoed,
      updated_at: new Date().toISOString(),
    };
  });

  const { error } = await supabaseAdmin
    .from("player_career_stats")
    .upsert(merged, { onConflict: "player_id,team_size" });
  if (error) throw new Error(error.message);

  await supabaseAdmin.from("player_game_stats").delete().in("player_id", playerIds);
}

type SeededRow = ScoreboardTotals & { discord_id: string };

/**
 * Scoreboard totals for seasons that finished before the site existed, seeded by
 * scripts/seed-past-season.mjs --stats and keyed on discord_id with no foreign
 * key. Rows for players who have not joined resolve to nothing and simply wait.
 */
function fetchSeededRows() {
  return fetchAllRows<SeededRow>((from, to) =>
    supabaseAdmin
      .from("seeded_player_stats")
      .select("discord_id, games, goals, assists, saves, shots, score, demos, demoed")
      .order("discord_id")
      .range(from, to)
  );
}

/**
 * Approved only, matching what the stats page renders: a seeded row belonging to
 * a banned account must not surface totals the rest of the page filters out.
 */
async function resolvePlayerIds(discordIds: string[]): Promise<Map<string, string>> {
  const byDiscordId = new Map<string, string>();
  for (let i = 0; i < discordIds.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from("players")
      .select("id, discord_id")
      .eq("status", "approved")
      .in("discord_id", discordIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const p of (data ?? []) as { id: string; discord_id: string | null }[]) {
      if (p.discord_id) byDiscordId.set(p.discord_id, p.id);
    }
  }
  return byDiscordId;
}

/**
 * All-time totals per player: the rolled-up table, the seeded past seasons, and
 * whatever the live event has produced so far, so All Time always includes the
 * event in progress.
 *
 * Unless that event is a test, whose games are discarded on reset rather than
 * rolled up — All Time is the permanent record, and showing numbers there that
 * are about to evaporate would be wrong. That exclusion covers staff too: a test
 * event's stats are real only under Current Event, which is where staff read
 * them.
 */
export async function fetchAllTimeTotals(): Promise<Map<string, CareerTotals>> {
  const includeLive = !(await isTestEventActive());
  const [career, live, seeded, liveTeamSize] = await Promise.all([
    fetchAllRows<CareerRow>((from, to) =>
      supabaseAdmin
        .from("player_career_stats")
        .select("id, player_id, team_size, games, goals, assists, saves, shots, score, demos, demoed")
        .not("player_id", "is", null)
        .order("id")
        .range(from, to)
    ),
    includeLive ? fetchLiveRows() : Promise.resolve([] as LiveRow[]),
    fetchSeededRows(),
    resolveTeamSize(),
  ]);

  const totals = new Map<string, CareerTotals>();
  const totalsOf = (playerId: string) => {
    let t = totals.get(playerId);
    if (!t) totals.set(playerId, (t = { ...ZERO }));
    return t;
  };

  for (const c of career) addTotals(totalsOf(c.player_id), c, normalizeTeamSize(c.team_size));

  // Every seeded season was a 3v3 Summer League.
  if (seeded.length) {
    const playerIds = await resolvePlayerIds([...new Set(seeded.map((s) => s.discord_id))]);
    for (const s of seeded) {
      const playerId = playerIds.get(s.discord_id);
      if (!playerId) continue;
      const t = totalsOf(playerId);
      addTotals(t, s, DEFAULT_TEAM_SIZE);
      if (s.games > 0 && s.score === 0) t.scorelessGames = (t.scorelessGames ?? 0) + s.games;
    }
  }

  for (const r of live) addRow(totalsOf(r.player_id), r, liveTeamSize);
  return totals;
}

/**
 * Whether the live event tracks per-game stats. Mirrored onto league_settings by
 * activateTournamentRuntime and reset to true when a tournament ends, so a manual
 * season (which always tracks stats) reads true without special-casing.
 */
export async function isStatsTrackingEnabled(): Promise<boolean> {
  const { data } = await supabaseAdmin.from("league_settings").select("stats_enabled").single();
  return data?.stats_enabled ?? true;
}
