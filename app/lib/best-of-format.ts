import { resolveBestOf, type RoundBestOfConfig, type BestOf } from "@/app/dashboard/season/format-constants";

export type BestOfFormat = { roundBestOf?: RoundBestOfConfig; best_of?: number } | null | undefined;

// Shared by the server views and the live bracket's client-side refresh, so a
// card's series length can't drift between the first render and a live update.
// The caller must pass every match of each stage it shows, since a tiered
// stage's best-of depends on how many rounds the whole stage has.
export function withBestOf<T extends { stage: string; round: number }>(
  matches: T[],
  format: BestOfFormat,
): (T & { best_of: number })[] {
  const fallback = (format?.best_of ?? 3) as BestOf;
  const maxRoundByStage: Record<string, number> = {};
  for (const m of matches) maxRoundByStage[m.stage] = Math.max(maxRoundByStage[m.stage] ?? 0, m.round);
  return matches.map((m) => ({
    ...m,
    best_of: resolveBestOf(m.stage, m.round, maxRoundByStage, format?.roundBestOf, fallback),
  }));
}
