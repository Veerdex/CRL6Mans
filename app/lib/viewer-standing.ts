import { supabaseAdmin } from "@/app/lib/supabase";
import type { ViewerRegistration } from "@/app/lib/sponsor-engagement";

// Standing, not identity: whether the viewer is registered, and whether they're
// signed up for (or rostered in) a tournament that hasn't finished.
export async function viewerStanding(discordId: string): Promise<{ registration: ViewerRegistration; inTournament: boolean }> {
  const { data: account } = await supabaseAdmin
    .from("accounts")
    .select("id, status, is_guest")
    .eq("discord_id", discordId)
    .maybeSingle();
  if (!account) return { registration: "unregistered", inTournament: false };

  const registration: ViewerRegistration = account.is_guest
    ? "guest"
    : account.status === "approved"
      ? "registered"
      : account.status === "pending"
        ? "pending"
        : "unregistered";
  if (registration !== "registered") return { registration, inTournament: false };

  const [{ data: entries }, { data: memberships }, { data: player }] = await Promise.all([
    supabaseAdmin.from("tournament_entries").select("tournament_id").eq("player_id", account.id),
    supabaseAdmin
      .from("team_signup_members")
      .select("team_signups(tournament_id)")
      .eq("player_id", account.id)
      .eq("status", "accepted"),
    supabaseAdmin.from("players").select("team_id").eq("id", account.id).maybeSingle(),
  ]);
  // A team only exists while an event runs, so being on one counts.
  if (player?.team_id) return { registration, inTournament: true };

  const ids = new Set<string>((entries ?? []).map((e) => e.tournament_id as string));
  for (const m of memberships ?? []) {
    const ts = m.team_signups as { tournament_id?: string } | { tournament_id?: string }[] | null;
    for (const t of Array.isArray(ts) ? ts : ts ? [ts] : []) if (t.tournament_id) ids.add(t.tournament_id);
  }
  if (ids.size === 0) return { registration, inTournament: false };

  const { count } = await supabaseAdmin
    .from("tournaments")
    .select("id", { count: "exact", head: true })
    .in("id", [...ids])
    .in("status", ["scheduled", "active"]);
  return { registration, inTournament: (count ?? 0) > 0 };
}
