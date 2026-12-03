// Each month's share of a Nov–Oct year's 6 Mans queue matches, averaged over
// the four complete years Nov 2022 – Oct 2026. Fixed rather than queried: the
// queue bot's own tables only reach back to August 2026, so the earlier years
// exist only in the export these were computed from (CRL6MansQueueBot's
// monthly-match-distribution.csv). Each year is weighted equally.
const MONTHLY_SHARE: [string, number][] = [
  ["Jan", 7.11], ["Feb", 5.58], ["Mar", 9.48], ["Apr", 6.95], ["May", 18.41], ["Jun", 8.78],
  ["Jul", 9.32], ["Aug", 9.98], ["Sep", 7.55], ["Oct", 7.49], ["Nov", 5.5], ["Dec", 3.84],
];

const pct = (v: number) => `${v.toFixed(1)}%`;

export function ActivityChart() {
  const max = Math.max(...MONTHLY_SHARE.map(([, v]) => v));
  const [peakMonth, peak] = MONTHLY_SHARE.find(([, v]) => v === max)!;
  const summary = MONTHLY_SHARE.map(([m, v]) => `${m} ${pct(v)}`).join(", ");

  return (
    <section className="mt-8">
      <h2 className="text-xl font-bold text-white mb-1">When the server is busiest</h2>
      <p className="mb-3 text-sm text-zinc-500">
        Share of a year&apos;s matches in our Discord&apos;s 6 Mans queue played each month, averaged over 2022–2026.
      </p>
      <div className="relative z-10 rounded-xl border border-zinc-800 bg-zinc-900 px-4 pt-5 pb-3">
        <div
          role="img"
          aria-label={`Bar chart of each month's share of a year's matches: ${summary}. ${peakMonth} is the busiest.`}
          className="flex h-24 items-end gap-1 sm:gap-1.5"
        >
          {MONTHLY_SHARE.map(([month, share]) => (
            <div key={month} className="relative flex h-full flex-1 items-end" title={`${month}: ${pct(share)}`}>
              {share === peak && (
                <span className="absolute inset-x-0 -top-5 text-center text-xs font-semibold text-white tabular-nums">
                  {pct(share)}
                </span>
              )}
              <div
                className="w-full rounded-t bg-indigo-500"
                style={{ height: `${(share / max) * 100}%` }}
              />
            </div>
          ))}
        </div>
        <div aria-hidden className="mt-1.5 flex gap-1 sm:gap-1.5 text-center text-[11px] text-zinc-500">
          {MONTHLY_SHARE.map(([month]) => (
            <span key={month} className="flex-1">
              <span className="sm:hidden">{month[0]}</span>
              <span className="hidden sm:inline">{month}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
