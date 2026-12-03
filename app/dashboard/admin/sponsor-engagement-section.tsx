import { supabaseAdmin } from "@/app/lib/supabase";
import { SPONSOR_PLACEMENTS, type SponsorPlacement } from "@/app/lib/sponsor-engagement";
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

type Row = EngagementRow & { sponsor_id: string };

const KEY = ["day", "sponsor_id", "placement", "kind", "page", "device", "registration", "in_tournament", "tournament_id", "link_label"];

export async function SponsorEngagementSection() {
  const [rows, { data: sponsors }] = await Promise.all([
    fetchEngagementSince<Row>(
      "sponsor_engagement",
      "sponsor_id, placement, kind, device, registration, in_tournament, link_label, count",
      KEY,
      windowStart()
    ),
    supabaseAdmin.from("sponsors").select("id, name"),
  ]);
  const nameById = new Map((sponsors ?? []).map((s) => [s.id as string, s.name as string]));

  const bySponsor = new Map<string, Row[]>();
  for (const r of rows) bySponsor.set(r.sponsor_id, [...(bySponsor.get(r.sponsor_id) ?? []), r]);

  return (
    <AdminSubSection
      sectionId="sponsors"
      tabId="engagement"
      title="Engagement"
      description={`How often each sponsor was seen and clicked over the last ${WINDOW_DAYS} days (UTC). A view counts when at least half of a sponsor spot is on screen, once per page. Counts are totals only; nothing records who viewed or clicked.`}
    >
      {bySponsor.size === 0 ? (
        <p className="text-sm text-zinc-500">Nothing recorded yet.</p>
      ) : (
        <div className="space-y-8">
          {[...bySponsor.entries()]
            .sort((a, b) => (nameById.get(a[0]) ?? "").localeCompare(nameById.get(b[0]) ?? ""))
            .map(([sponsorId, sRows]) => (
              <SponsorReport key={sponsorId} name={nameById.get(sponsorId) ?? "Removed sponsor"} rows={sRows} />
            ))}
        </div>
      )}
    </AdminSubSection>
  );
}

function SponsorReport({ name, rows }: { name: string; rows: Row[] }) {
  const total = new Map<string, Tally>();
  const byPlacement = new Map<string, Tally>();
  const byLink = new Map<string, Tally>();
  const byAudience = new Map<string, Tally>();
  const byDevice = new Map<string, Tally>();
  for (const r of rows) {
    addTally(total, "all", r);
    addTally(byPlacement, r.placement, r);
    if (r.link_label) addTally(byLink, r.link_label, r);
    addTally(byAudience, `${r.registration}|${r.in_tournament}`, r);
    addTally(byDevice, r.device, r);
  }
  const t = total.get("all") ?? emptyTally();
  const placementLabel = (p: string) => SPONSOR_PLACEMENTS[p as SponsorPlacement] ?? p;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h3 className="text-lg font-semibold text-white">{name}</h3>
        <span className="text-sm text-zinc-400">
          {t.shown.toLocaleString()} views · {t.clicked.toLocaleString()} clicks · {clickRate(t)} click rate
          {t.copied > 0 && <> · {t.copied.toLocaleString()} promo code copies</>}
        </span>
      </div>
      <TallyTable heading="Where" rows={sortedTallies(byPlacement).map(([k, v]) => [placementLabel(k), v])} />
      {byLink.size > 0 && <TallyTable heading="Link" rows={sortedTallies(byLink)} />}
      <TallyTable heading="Who" rows={sortedTallies(byAudience).map(([k, v]) => [AUDIENCE_LABELS[k] ?? k, v])} />
      <TallyTable heading="Device" rows={sortedTallies(byDevice).map(([k, v]) => [deviceLabel(k), v])} />
    </div>
  );
}
