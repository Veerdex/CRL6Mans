// Career points model `crl-career-points-v2`.
//
// Pure and side-effect-free — no supabase, no Discord, no "server-only" — so the
// season archiver, the profile loader, and any client-side preview all interpret
// a stored result identically. Mirrors the discipline of app/lib/rating.ts.
//
// Nothing here is ever persisted. Event results are stored as *inputs*
// (placement, team count, prize pool, kind) and points are recomputed on read,
// because the constants below are hand-tuned and will be retuned; a points value
// frozen into a row at event-completion time could never be corrected.

export const CAREER_POINTS_MODEL = "crl-career-points-v2";

// Points lost stepping from 1st to 2nd in a 20-team event. The 38 normalises the
// curve at N=20 (38 / (2*20-2) === 1), so K0 is literally dp/dr at r=1 there.
const K0 = 16.1045061696;

// log2 of this is the prize multiplier at f=0 (~0.0401), so a no-prize event
// still awards ~4% of what a 500-coin event does rather than nothing.
const PRIZE_OFFSET = 1.028185056;

const SEASON_MULTIPLIER = 2;

// The 6mans half enters the career total at half weight. season_score is on its
// own scale (100 for first) and is summed across every closed season, so at full
// weight it outgrows the event half.
const SIX_MANS_WEIGHT = 0.5;

export type EventKind = "tournament" | "season";

export type EventPointsInput = {
  /** 1-based team placement. Fractional for tied bands (3rd-4th is 3.5). */
  placement: number;
  /** N — number of *teams* in the event, not players. */
  teamCount: number;
  /** f — total prize pool in CRL coins. */
  prizePool: number;
  kind: EventKind;
  /**
   * Prize values of the hand-awarded accolades this player holds for the event.
   * Seasons only; see app/lib/accolades.ts.
   */
  accoladePrizes?: number[];
};

// An accolade pays on its own prize rather than riding the placement curve, so
// the term is additive and independent of where the player's team finished —
// the season MVP need not have won. Base 1.3 is a slow log: it separates a $10
// accolade from a $50 one far more than it separates $500 from $1000, which is
// the range these are actually set in.
const ACCOLADE_LOG_BASE = 1.3;

/** Points earned by holding one accolade worth `prize` CRL coins. Zero at $0. */
export function accoladePoints(prize: number | null | undefined): number {
  return (5 * Math.log(Math.max(0, prize ?? 0) + 1)) / Math.log(ACCOLADE_LOG_BASE);
}

export function accoladeTotal(prizes: number[] | null | undefined): number {
  return (prizes ?? []).reduce((sum, p) => sum + accoladePoints(p), 0);
}

/**
 * The prize pool a points calculation sees: 3rd-4th pays two teams, so its
 * payout counts twice.
 */
export function prizePoolTotal(
  first: number | null | undefined,
  second: number | null | undefined,
  thirdFourth: number | null | undefined,
): number {
  return (first ?? 0) + (second ?? 0) + 2 * (thirdFourth ?? 0);
}

export type PrizeRow = {
  prize_1st?: number | null;
  prize_2nd?: number | null;
  prize_3rd4th?: number | null;
  sponsor_prize_1st?: number | null;
  sponsor_prize_2nd?: number | null;
  sponsor_prize_3rd4th?: number | null;
};

const addPrize = (a: number | null | undefined, b: number | null | undefined) => (a ?? 0) + (b ?? 0) || null;

/**
 * Sponsor money is added on top of the league's own per placement. Players only
 * ever see the combined amounts, and the archive (so career points) records them.
 */
export function combinedPrizes(row: PrizeRow): { prize_1st: number | null; prize_2nd: number | null; prize_3rd4th: number | null } {
  return {
    prize_1st: addPrize(row.prize_1st, row.sponsor_prize_1st),
    prize_2nd: addPrize(row.prize_2nd, row.sponsor_prize_2nd),
    prize_3rd4th: addPrize(row.prize_3rd4th, row.sponsor_prize_3rd4th),
  };
}

/**
 * Raw placement score p, always spanning exactly 100 (1st) down to 1 (last)
 * whatever N is. The curve's steepness is what N changes: a < 1 is steeper than
 * a pure exponential, a > 1 gentler, with the crossover near N=36.
 */
export function placementScore(placement: number, teamCount: number): number {
  if (teamCount < 2) return 0;
  const r = clampPlacement(placement, teamCount);
  const b = (r - 1) / (teamCount - 1);
  const k = K0 * Math.pow(38 / (2 * teamCount - 2), 0.25);
  const a = (100 * Math.log(100)) / (k * (teamCount - 1));
  return Math.pow(100, 1 - b / (a + (1 - a) * b));
}

/**
 * Field-size multiplier: winning a big event is worth more than winning a small one.
 *
 * sqrt(N + 1/4) - 1/2 is the k solving k(k+1) = N. Square-root growth means each
 * doubling of the field keeps paying ~x1.45 rather than fading the way a log
 * does. Scaled so a 32-team event scores exactly what it did under v1's
 * log2(2N), which keeps events in balance with the 6mans and accolade terms.
 */
const SCALE_ANCHOR_TEAMS = 32;
const SCALE_ANCHOR_VALUE = 6;

const rootScale = (n: number) => Math.sqrt(n + 0.25) - 0.5;

export function scaleMultiplier(teamCount: number): number {
  if (teamCount < 2) return 0;
  return (SCALE_ANCHOR_VALUE * rootScale(teamCount)) / rootScale(SCALE_ANCHOR_TEAMS);
}

/** Prize-pool multiplier, in CRL coins. */
export function prizeMultiplier(prizePool: number): number {
  return Math.log2(Math.max(0, prizePool) / 500 + PRIZE_OFFSET);
}

export function eventPoints(input: EventPointsInput): number {
  if (input.teamCount < 2) return 0;
  const p = placementScore(input.placement, input.teamCount);
  const kind = input.kind === "season" ? SEASON_MULTIPLIER : 1;
  return (p / 2) * scaleMultiplier(input.teamCount) * prizeMultiplier(input.prizePool) * kind;
}

/**
 * Career points = half the 6mans points + event points + accolade points. The
 * 6mans half is the sum of season_score across closed queue-bot seasons, so it
 * only moves when a season closes; null means the player has never appeared in
 * one (distinct from a measured zero).
 */
export function careerPoints(
  sixMansPoints: number | null,
  events: EventPointsInput[],
): number {
  return (
    (sixMansPoints ?? 0) * SIX_MANS_WEIGHT +
    events.reduce((sum, e) => sum + eventPoints(e) + accoladeTotal(e.accoladePrizes), 0)
  );
}

/**
 * The placement r for every team in a tied band: the midpoint of the ranks the
 * band spans. A two-team band starting at rank 3 is 3.5; an eight-team band
 * starting at 9 is 12.5. b = (r-1)/(N-1) takes the fraction as-is.
 */
export function tierPlacement(startRank: number, tierSize: number): number {
  return startRank + (tierSize - 1) / 2;
}

/**
 * Human-readable form of a placement. The midpoint alone can't recover the band
 * (12.5 is both 12th-13th and 9th-16th), so the tier size has to come with it.
 */
export function formatPlacement(placement: number, tierSize = 1): string {
  if (tierSize <= 1) return ordinal(placement);
  const start = placement - (tierSize - 1) / 2;
  return `${ordinal(start)}-${ordinal(start + tierSize - 1)}`;
}

function ordinal(n: number): string {
  const v = Math.round(n);
  const rem100 = v % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${v}th`;
  switch (v % 10) {
    case 1: return `${v}st`;
    case 2: return `${v}nd`;
    case 3: return `${v}rd`;
    default: return `${v}th`;
  }
}

function clampPlacement(placement: number, teamCount: number): number {
  return Math.min(Math.max(placement, 1), teamCount);
}
