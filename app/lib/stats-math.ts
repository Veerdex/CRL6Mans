// The derived figures the stats table sorts by. A pure leaf with no imports, so
// the "use client" stats table and the Discord bot can share one definition —
// a second copy of mvpScore would let /stats and the website disagree about who
// the best player is.

/** The totals both formulas need. Any row carrying these fields satisfies it. */
export type StatTotals = {
  games: number;
  totalGoals: number;
  totalAssists: number;
  totalSaves: number;
  totalShots: number;
  totalScore: number;
};

/**
 * What mvpScore divides by games played: the sum of every game's MVP points,
 * each weighed by the format it was played in. Summed rather than recomputed
 * from totals because a career can mix 2v2 and 3v3, and totals added across
 * formats can no longer be told apart. Additive, so rows aggregate by adding it.
 */
export type MvpTotals = { games: number; mvpPoints: number };

type FormatWeights = { goal: number; divisor: number };

// A 2v2 player takes a bigger share of the team's play, so every stat runs about
// 1.5× its 3v3 level: dividing by 1500 instead of 1000 is that ⅔ scale. Goals
// inflate further still with one fewer defender, so their bonus drops to 400.
// Calibrated on Summer League 2025–26 (3v3, 7,638 player-games) against the
// November 2026 2v2 tournament (21 games) — the 400 is provisional on that
// small sample. 1v1 has no data and takes the ⅓ scale on the 3v3 weights.
const FORMAT_WEIGHTS: Record<number, FormatWeights> = {
  3: { goal: 500, divisor: 1000 },
  2: { goal: 400, divisor: 1500 },
  1: { goal: 500, divisor: 3000 },
};

const weightsFor = (teamSize: number) => FORMAT_WEIGHTS[teamSize] ?? FORMAT_WEIGHTS[3];

type MvpFormula = {
  /** One format's totals → their MVP points. Must be linear in the totals. */
  points: (row: StatTotals, teamSize: number) => number;
  /** Shown under the Stats table, one line per entry. */
  equation: string[];
  /** The Help page's plain-language answer. */
  explanation: string;
};

const MVP_FORMULAS = {
  // The original. Goals, assists and saves count equally, which made saves
  // the biggest share of an average player's MVP. Predates format weighting, so
  // it takes only the team-share scale.
  v1: {
    points: (r, teamSize) =>
      ((r.totalGoals + r.totalAssists + r.totalSaves + r.totalShots / 10) / 4 + r.totalScore / 1000) *
      (teamSize / 3),
    equation: ["MVP = ((G+A+Sv+Sh÷10)÷(GP×4)) + Sc÷GP÷1000, scaled by team size ÷ 3"],
    explanation:
      "Your goals, assists and saves per game count equally, shots count a tenth as much, and your in-game score per game adds a small bonus on top.",
  },
  // In-game score plus bonuses that halve from goal to assist to save.
  // Tracks RV more closely than v1 and weights finishing over shot-stopping.
  v2: {
    points: (r, teamSize) => {
      const w = weightsFor(teamSize);
      return (
        (r.totalScore + w.goal * r.totalGoals + 250 * r.totalAssists + 125 * r.totalSaves + 25 * r.totalShots) /
        w.divisor
      );
    },
    equation: [
      "MVP is your average per game of:",
      "3v3 game: (Score + 500×Goals + 250×Assists + 125×Saves + 25×Shots) ÷ 1000",
      "2v2 game: (Score + 400×Goals + 250×Assists + 125×Saves + 25×Shots) ÷ 1500",
      "2v2 is scaled down because each player gets more of the ball, so a typical player scores about 1.1 in either format.",
    ],
    explanation:
      "Your average in-game score per game, plus bonuses — +500 per goal, +250 per assist, +125 per save and +25 per shot — divided by 1000. A typical player lands around 1.1. A 2v2 game counts goals at +400 and divides by 1500 instead, because with one fewer teammate every player racks up more of every stat; that keeps a 2v2 MVP comparable to a 3v3 one.",
  },
} satisfies Record<string, MvpFormula>;

/** Switch back to the original formula by setting this to "v1". */
const ACTIVE_MVP_FORMULA: keyof typeof MVP_FORMULAS = "v2";

const active: MvpFormula = MVP_FORMULAS[ACTIVE_MVP_FORMULA];

export const MVP_EQUATION_LINES = active.equation;
export const MVP_EXPLANATION = active.explanation;

/** MVP points for totals that all come from games of one format. */
export function mvpPoints(row: StatTotals, teamSize: number): number {
  return active.points(row, teamSize);
}

/** mvpPoints for a single game's (or one format's) raw stat columns. */
export function mvpPointsOf(
  s: { goals: number; assists: number; saves: number; shots: number; score: number },
  teamSize: number,
  games = 1,
): number {
  return mvpPoints(
    {
      games,
      totalGoals: s.goals,
      totalAssists: s.assists,
      totalSaves: s.saves,
      totalShots: s.shots,
      totalScore: s.score,
    },
    teamSize,
  );
}

export function mvpScore(row: MvpTotals): number {
  if (row.games === 0) return 0;
  return row.mvpPoints / row.games;
}

export function shootingPct(row: Pick<StatTotals, "totalGoals" | "totalShots">): number {
  if (row.totalShots === 0) return 0;
  return (row.totalGoals / row.totalShots) * 100;
}
