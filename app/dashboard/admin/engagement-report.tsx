import { supabaseAdmin } from "@/app/lib/supabase";

// Shared by the sponsor and tournament engagement reports, which read tables of
// the same shape: daily counters split by kind, device and viewer standing.

export const WINDOW_DAYS = 30;

export type EngagementRow = {
  kind: "impression" | "click" | "promo_copy";
  placement: string;
  device: string;
  registration: string;
  in_tournament: boolean;
  link_label: string | null;
  count: number;
};

export type Tally = { shown: number; clicked: number; copied: number };
export const emptyTally = (): Tally => ({ shown: 0, clicked: 0, copied: 0 });

export function addTally(map: Map<string, Tally>, key: string, r: EngagementRow) {
  const t = map.get(key) ?? emptyTally();
  if (r.kind === "impression") t.shown += r.count;
  else if (r.kind === "click") t.clicked += r.count;
  else t.copied += r.count;
  map.set(key, t);
}

export const AUDIENCE_LABELS: Record<string, string> = {
  "registered|true": "Registered, signed up for an event",
  "registered|false": "Registered, not signed up",
  "pending|false": "Registration pending",
  "unregistered|false": "Logged in, not registered",
  "guest|false": "Guest account",
};

export const deviceLabel = (d: string) => (d === "mobile" ? "Phone or tablet" : "Computer");

export function windowStart(): string {
  return new Date(Date.now() - (WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
}

// PostgREST returns at most 1000 rows per request, so this pages through,
// ordered by every column of the table's unique key so no row is skipped.
export async function fetchEngagementSince<T>(table: string, columns: string, keyColumns: string[], since: string): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabaseAdmin.from(table).select(columns).gte("day", since);
    for (const c of keyColumns) q = q.order(c, { nullsFirst: true });
    const { data } = await q.range(from, from + PAGE - 1);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

export function sortedTallies(map: Map<string, Tally>): [string, Tally][] {
  return [...map.entries()].sort((a, b) => b[1].shown - a[1].shown || b[1].clicked - a[1].clicked);
}

// A spot nobody saw (a click with no view, say a Join press counted separately
// from its card) has no meaningful rate.
export function clickRate(t: Tally): string {
  return t.shown > 0 ? `${((t.clicked / t.shown) * 100).toFixed(1)}%` : "—";
}

export function TallyTable({ heading, rows }: { heading: string; rows: [string, Tally][] }) {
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
              <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{clickRate(t)}</td>
              {showCopies && <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{t.copied.toLocaleString()}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
