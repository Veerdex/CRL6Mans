import { supabaseAdmin } from "./supabase";
import { withBestOf, type BestOfFormat } from "./best-of-format";

export async function attachBestOf<T extends { stage: string; round: number }>(
  matches: T[],
): Promise<(T & { best_of: number })[]> {
  if (!matches.length) return [];
  const { data: ls } = await supabaseAdmin.from("league_settings").select("season_format").single();
  return withBestOf(matches, ls?.season_format as BestOfFormat);
}
