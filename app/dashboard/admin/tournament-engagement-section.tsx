import { supabaseAdmin } from "@/app/lib/supabase";
import { TOURNAMENT_PLACEMENTS, TOURNAMENT_TAB_LABELS, type TournamentPlacement } from "@/app/lib/tournament-engagement";
import { AdminSubSection } from "./admin-sub-section";
import {
  addTally,
  AUDIENCE_LABELS,
  clickRate,
  deviceLabel,
  emptyTally,
  fetchEngagementSince,
  sortedTallies,
  TallyTable,
  windowStart,
  WINDOW_DAYS,
  type EngagementRow,
  type Tally,
} from "./engagement-report";

type Row = EngagementRow & { tournament_id: string };

const KEY = ["day", "tournament_id", "placement", "kind", "page", "link_label", "device", "registration", "in_tournament"];

export async function TournamentEngagementSection() {
  const rows = await fetchEngagementSince<Row>(
    "tournament_engagement",
    "tournament_id, placement, kind, device, registration, in_tournament, link_label, count",
    KEY,
    windowStart()
  );
  const byTournament = new Map<string, Row[]>();
  for (const r of rows) byTournament.set(r.tournament_id, [...(byTournament.get(r.tournament_id) ?? []), r]);

  const { data: tournaments } = byTournament.size
    ? await supabaseAdmin.from("tournaments").select("id, name").in("id", [...byTournament.keys()])
    : { data: [] };
  const nameById = new Map((tournaments ?? []).map((t) => [t.id as string, t.name as string]));
  const views = (rs: Row[]) => rs.reduce((n, r) => n + (r.kind === "impression" ? r.count : 0), 0);

  return (
    <AdminSubSection
      sectionId="data"
      tabId="tournament-clicks"
      title="Tournament Clicks"
      description={`How often each tournament was seen and clicked over the last ${WINDOW_DAYS} days (UTC): its home page card, its Join button, and the tabs on its event page. A view counts when at least half of the card or tab bar is on screen, once per page. Test tournaments aren't recorded. Counts are totals only; nothing records who viewed or clicked.`}
    >
      {byTournament.size === 0 ? (
        <p className="text-sm text-zinc-500">Nothing recorded yet.</p>
      ) : (
        <div className="space-y-8">
          {[...byTournament.entries()]
            .sort((a, b) => views(b[1]) - views(a[1]))
            .map(([id, tRows]) => (
              <TournamentReport key={id} name={nameById.get(id) ?? "Removed tournament"} rows={tRows} />
            ))}
        </div>
      )}
    </AdminSubSection>
  );
}

function TournamentReport({ name, rows }: { name: string; rows: Row[] }) {
  const byPlacement = new Map<string, Tally>();
  const byTab = new Map<string, Tally>();
  const byAudience = new Map<string, Tally>();
  const byDevice = new Map<string, Tally>();
  for (const r of rows) {
    addTally(byPlacement, r.placement, r);
    if (r.link_label) addTally(byTab, r.link_label, r);
    addTally(byAudience, `${r.registration}|${r.in_tournament}`, r);
    addTally(byDevice, r.device, r);
  }
  const card = byPlacement.get("home_card") ?? emptyTally();
  const joins = byPlacement.get("join_button")?.clicked ?? 0;
  const placementLabel = (p: string) => TOURNAMENT_PLACEMENTS[p as TournamentPlacement] ?? p;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h3 className="text-lg font-semibold text-white">{name}</h3>
        <span className="text-sm text-zinc-400">
          {card.shown.toLocaleString()} card views · {card.clicked.toLocaleString()} opened · {clickRate(card)} click rate ·{" "}
          {joins.toLocaleString()} Join presses
        </span>
      </div>
      <TallyTable heading="Where" rows={sortedTallies(byPlacement).map(([k, v]) => [placementLabel(k), v])} />
      {byTab.size > 0 && (
        <TallyTable heading="Event page tab" rows={sortedTallies(byTab).map(([k, v]) => [TOURNAMENT_TAB_LABELS[k] ?? k, v])} />
      )}
      <TallyTable heading="Who" rows={sortedTallies(byAudience).map(([k, v]) => [AUDIENCE_LABELS[k] ?? k, v])} />
      <TallyTable heading="Device" rows={sortedTallies(byDevice).map(([k, v]) => [deviceLabel(k), v])} />
    </div>
  );
}
