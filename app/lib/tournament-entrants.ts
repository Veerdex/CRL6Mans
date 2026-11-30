import { supabaseAdmin } from "./supabase";

/**
 * Who is in a tournament. A teams-mode tournament's players sign up through
 * team_signup_members, so a tournament_entries read alone finds nobody — but
 * enrollInEvent (teams/actions.ts) still writes an entry row for a player an
 * admin rosters mid-event, so teams mode reads both.
 */
export async function tournamentEntrantPlayerIds(
  tournamentId: string,
  joinMode: string | null | undefined
): Promise<string[]> {
  const [{ data: entries }, signupIds] = await Promise.all([
    supabaseAdmin.from("tournament_entries").select("player_id").eq("tournament_id", tournamentId),
    joinMode === "teams" ? acceptedSignupMemberIds(tournamentId) : Promise.resolve([]),
  ]);
  return [...new Set([...(entries ?? []).map((e) => e.player_id as string), ...signupIds])];
}

async function acceptedSignupMemberIds(tournamentId: string): Promise<string[]> {
  const { data: signups } = await supabaseAdmin
    .from("team_signups")
    .select("team_signup_members(player_id, status)")
    .eq("tournament_id", tournamentId);
  return (signups ?? []).flatMap((s) =>
    ((s.team_signup_members as { player_id: string; status: string }[] | null) ?? [])
      .filter((m) => m.status === "accepted")
      .map((m) => m.player_id)
  );
}
