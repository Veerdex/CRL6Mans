import { supabaseAdmin } from "@/app/lib/supabase";
import { SPONSOR_PLACEMENTS, type SponsorPlacement } from "@/app/lib/sponsor-engagement";
import { AdminSubSection } from "./admin-sub-section";

const WINDOW_DAYS = 30;

type Row = {
  sponsor_id: string;
  placement: string;
  kind: "impression" | "click" | "promo_copy";
  device: string;
  registration: string;
  in_tournament: boolean;
  link_label: string | null;
  count: number;
};

type Tally = { shown: number; clicked: number; copied: number };
const empty = (): Tally => ({ shown: 0, clicked: 0, copied: 0 });

function add(map: Map<string, Tally>, key: string, r: Row) {
  const t = map.get(key) ?? empty();
  if (r.kind === "impression") t.shown += r.count;
  else if (r.kind === "click") t.clicked += r.count;
  else t.copied += r.count;
  map.set(key, t);
}

const AUDIENCE_LABELS: Record<string, string> = {
  "registered|true": "Registered, signed up for an event",
  "registered|false": "Registered, not signed up",
  "pending|false": "Registration pending",
  "unregistered|false": "Logged in, not registered",
  "guest|false": "Guest account",
};

function windowStart(): string {
  return new Date(Date.now() - (WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
}

// PostgREST returns at most 1000 rows per request.
async function fetchSince(since: string): Promise<Row[]> {
  const PAGE = 1000;
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await supabaseAdmin
      .from("sponsor_engagement")
      .select("sponsor_id, placement, kind, device, registration, in_tournament, link_label, count")
      .gte("day", since)
      .order("day")
      .order("sponsor_id")
      .order("placement")
      .order("kind")
      .order("page")
      .order("device")
      .order("registration")
      .order("in_tournament")
      .order("tournament_id", { nullsFirst: true })
      .order("link_label", { nullsFirst: true })
      .range(from, from + PAGE - 1);
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) return out;
  }
}

export async function SponsorEngagementSection() {
  const since = windowStart();
  const [rows, { data: sponsors }] = await Promise.all([
    fetchSince(since),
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
    add(total, "all", r);
    add(byPlacement, r.placement, r);
    if (r.link_label) add(byLink, r.link_label, r);
    add(byAudience, `${r.registration}|${r.in_tournament}`, r);
    add(byDevice, r.device, r);
  }
  const t = total.get("all") ?? empty();
  const placementLabel = (p: string) => SPONSOR_PLACEMENTS[p as SponsorPlacement] ?? p;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h3 className="text-lg font-semibold text-white">{name}</h3>
        <span className="text-sm text-zinc-400">
          {t.shown.toLocaleString()} views · {t.clicked.toLocaleString()} clicks · {rate(t)} click rate
          {t.copied > 0 && <> · {t.copied.toLocaleString()} promo code copies</>}
        </span>
      </div>
      <TallyTable heading="Where" rows={sorted(byPlacement).map(([k, v]) => [placementLabel(k), v])} />
      {byLink.size > 0 && <TallyTable heading="Link" rows={sorted(byLink)} />}
      <TallyTable heading="Who" rows={sorted(byAudience).map(([k, v]) => [AUDIENCE_LABELS[k] ?? k, v])} />
      <TallyTable heading="Device" rows={sorted(byDevice).map(([k, v]) => [k === "mobile" ? "Phone or tablet" : "Computer", v])} />
    </div>
  );
}

function sorted(map: Map<string, Tally>): [string, Tally][] {
  return [...map.entries()].sort((a, b) => b[1].shown - a[1].shown || b[1].clicked - a[1].clicked);
}

// A spot nobody saw (a click with no view, say a promo copy before the
// observer fired) has no meaningful rate.
function rate(t: Tally): string {
  return t.shown > 0 ? `${((t.clicked / t.shown) * 100).toFixed(1)}%` : "—";
}

function TallyTable({ heading, rows }: { heading: string; rows: [string, Tally][] }) {
  const showCopies = rows.some(([, t]) => t.copied > 0);
  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-800">
      <table className="w-full text-sm">
        <thead className="bg-zinc-900 text-left text-xs uppercase tracking-wide text-zinc-500">
          <tr>
            <th className="px-3 py-2 font-medium">{heading}</th>
            <th className="px-3 py-2 font-medium text-right">Views</th>
            <th className="px-3 py-2 font-medium text-right">Clicks</th>
            <th className="px-3 py-2 font-medium text-right">Click rate</th>
            {showCopies && <th className="px-3 py-2 font-medium text-right">Promo copies</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {rows.map(([label, t]) => (
            <tr key={label}>
              <td className="px-3 py-2 text-zinc-200">{label}</td>
              <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{t.shown.toLocaleString()}</td>
              <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{t.clicked.toLocaleString()}</td>
              <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{rate(t)}</td>
              {showCopies && <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{t.copied.toLocaleString()}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
