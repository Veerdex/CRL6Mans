import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { decrypt } from "@/app/lib/session";
import { supabaseAdmin } from "@/app/lib/supabase";
import {
  deviceFromUserAgent,
  isKind,
  isPlacement,
  isUuid,
  looksLikeBot,
  MAX_EVENTS_PER_BATCH,
  pageFromLocation,
  type ViewerRegistration,
} from "@/app/lib/sponsor-engagement";

// Sent by the sponsor tracker (sendBeacon) with a batch of impressions and
// clicks. Sponsors only appear behind login, so a session is required, which
// also stops anonymous scripts inflating a sponsor's numbers. Best-effort: a
// failure here must never surface to the player.
export async function POST(request: Request) {
  const ua = request.headers.get("user-agent") ?? "";
  if (looksLikeBot(ua)) return new NextResponse(null, { status: 204 });

  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) return new NextResponse(null, { status: 204 });

  const body = await request.json().catch(() => null);
  const rawEvents: unknown[] = Array.isArray(body?.events) ? body.events.slice(0, MAX_EVENTS_PER_BATCH) : [];

  type Clean = { page: string; sponsorId: string; placement: string; kind: string; tournamentId: string | null; linkLabel: string | null };
  const events: Clean[] = [];
  for (const e of rawEvents) {
    const ev = e as Record<string, unknown>;
    if (!isUuid(ev.sponsorId) || !isPlacement(ev.placement) || !isKind(ev.kind)) continue;
    events.push({
      page: pageFromLocation(String(ev.path ?? ""), String(ev.search ?? "")),
      sponsorId: ev.sponsorId,
      placement: ev.placement,
      kind: ev.kind,
      tournamentId: isUuid(ev.tournamentId) ? ev.tournamentId : null,
      linkLabel: ev.placement === "card_link" && typeof ev.linkLabel === "string" ? ev.linkLabel.slice(0, 60) : null,
    });
  }
  if (events.length === 0) return new NextResponse(null, { status: 204 });

  try {
    const sponsorIds = [...new Set(events.map((e) => e.sponsorId))];
    const [{ data: sponsors }, viewer] = await Promise.all([
      supabaseAdmin.from("sponsors").select("id, links").in("id", sponsorIds),
      viewerStanding(session.userId),
    ]);
    // Only real sponsors, and only link labels the sponsor actually has.
    const labelsBySponsor = new Map(
      (sponsors ?? []).map((s) => [
        s.id as string,
        new Set(((s.links as { label?: string }[] | null) ?? []).map((l) => l.label ?? "")),
      ])
    );

    const day = new Date().toISOString().slice(0, 10);
    const device = deviceFromUserAgent(ua);
    // Merged by key first: one statement can't update the same row twice.
    const rows = new Map<string, Record<string, unknown>>();
    for (const e of events) {
      const labels = labelsBySponsor.get(e.sponsorId);
      if (!labels) continue;
      const linkLabel = e.linkLabel && labels.has(e.linkLabel) ? e.linkLabel : null;
      const key = [e.page, e.sponsorId, e.placement, e.kind, e.tournamentId, linkLabel].join("|");
      const row = rows.get(key);
      if (row) row.count = (row.count as number) + 1;
      else
        rows.set(key, {
          day,
          sponsor_id: e.sponsorId,
          placement: e.placement,
          kind: e.kind,
          page: e.page,
          tournament_id: e.tournamentId,
          link_label: linkLabel,
          device,
          registration: viewer.registration,
          in_tournament: viewer.inTournament,
          count: 1,
        });
    }
    if (rows.size > 0) await supabaseAdmin.rpc("bump_sponsor_engagement", { rows: [...rows.values()] });
  } catch {
    /* best-effort */
  }
  return new NextResponse(null, { status: 204 });
}

// Standing, not identity: whether the viewer is registered, and whether they're
// signed up for (or rostered in) a tournament that hasn't finished.
async function viewerStanding(discordId: string): Promise<{ registration: ViewerRegistration; inTournament: boolean }> {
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
