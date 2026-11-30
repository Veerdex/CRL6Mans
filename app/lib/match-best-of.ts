import { supabaseAdmin } from "./supabase";
import { resolveBestOf, type RoundBestOfConfig, type BestOf } from "@/app/dashboard/season/format-constants";

// The caller must pass every match of each stage it shows, since a tiered
// stage's best-of depends on how many rounds the whole stage has.
export async function attachBestOf<T extends { stage: string; round: number }>(
  matches: T[],
): Promise<(T & { best_of: number })[]> {
  if (!matches.length) return [];
  const { data: ls } = await supabaseAdmin.from("league_settings").select("season_format").single();
  const format = ls?.season_format as { roundBestOf?: RoundBestOfConfig; best_of?: number } | null;
  const fallback = (format?.best_of ?? 3) as BestOf;
  const maxRoundByStage: Record<string, number> = {};
  for (const m of matches) maxRoundByStage[m.stage] = Math.max(maxRoundByStage[m.stage] ?? 0, m.round);
  return matches.map((m) => ({
    ...m,
    best_of: resolveBestOf(m.stage, m.round, maxRoundByStage, format?.roundBestOf, fallback),
  }));
}
