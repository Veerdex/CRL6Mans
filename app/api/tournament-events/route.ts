import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { decrypt } from "@/app/lib/session";
import { supabaseAdmin } from "@/app/lib/supabase";
import {
  deviceFromUserAgent,
  isUuid,
  looksLikeBot,
  MAX_EVENTS_PER_BATCH,
  pageFromLocation,
} from "@/app/lib/sponsor-engagement";
import { isTournamentKind, isTournamentPlacement, TOURNAMENT_TAB_LABELS } from "@/app/lib/tournament-engagement";
import { viewerStanding } from "@/app/lib/viewer-standing";

// Sent by the tournament tracker (sendBeacon), the counterpart of
// /api/sponsor-events. A session is required, and a test tournament is never
// recorded: a test event leaves nothing permanent behind. Best-effort.
export async function POST(request: Request) {
  const ua = request.headers.get("user-agent") ?? "";
  if (looksLikeBot(ua)) return new NextResponse(null, { status: 204 });

  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) return new NextResponse(null, { status: 204 });

  const body = await request.json().catch(() => null);
  const rawEvents: unknown[] = Array.isArray(body?.events) ? body.events.slice(0, MAX_EVENTS_PER_BATCH) : [];

  type Clean = { page: string; tournamentId: string; placement: string; kind: string; linkLabel: string | null };
  const events: Clean[] = [];
  for (const e of rawEvents) {
    const ev = e as Record<string, unknown>;
    if (!isUuid(ev.tournamentId) || !isTournamentPlacement(ev.placement) || !isTournamentKind(ev.kind)) continue;
    const label = typeof ev.linkLabel === "string" && ev.linkLabel in TOURNAMENT_TAB_LABELS ? ev.linkLabel : null;
    events.push({
      page: pageFromLocation(String(ev.path ?? ""), String(ev.search ?? "")),
      tournamentId: ev.tournamentId,
      placement: ev.placement,
      kind: ev.kind,
      linkLabel: ev.placement === "event_tabs" ? label : null,
    });
  }
  if (events.length === 0) return new NextResponse(null, { status: 204 });

  try {
    const ids = [...new Set(events.map((e) => e.tournamentId))];
    const [{ data: tournaments }, viewer] = await Promise.all([
      supabaseAdmin.from("tournaments").select("id").in("id", ids).not("is_test", "is", true),
      viewerStanding(session.userId),
    ]);
    const real = new Set((tournaments ?? []).map((t) => t.id as string));

    const day = new Date().toISOString().slice(0, 10);
    const device = deviceFromUserAgent(ua);
    // Merged by key first: one statement can't update the same row twice.
    const rows = new Map<string, Record<string, unknown>>();
    for (const e of events) {
      if (!real.has(e.tournamentId)) continue;
      const key = [e.page, e.tournamentId, e.placement, e.kind, e.linkLabel].join("|");
      const row = rows.get(key);
      if (row) row.count = (row.count as number) + 1;
      else
        rows.set(key, {
          day,
          tournament_id: e.tournamentId,
          placement: e.placement,
          kind: e.kind,
          page: e.page,
          link_label: e.linkLabel,
          device,
          registration: viewer.registration,
          in_tournament: viewer.inTournament,
          count: 1,
        });
    }
    if (rows.size > 0) await supabaseAdmin.rpc("bump_tournament_engagement", { rows: [...rows.values()] });
  } catch {
    /* best-effort */
  }
  return new NextResponse(null, { status: 204 });
}
