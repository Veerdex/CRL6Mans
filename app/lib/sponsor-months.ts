// Sponsorship months are calendar labels, keyed "YYYY-MM-01" to match the
// `date` columns. There is no canonical league timezone, so these are never
// turned into instants — a month is a month for every viewer.

// The sponsor chooses how much goes into each month's prize pool, in whole dollars.
// The ceiling only stops a typo from turning into a five-figure invoice.
export const SPONSOR_MIN_MONTHLY = 50;
export const SPONSOR_MAX_MONTHLY = 5000;
export const SPONSOR_MONTHS_AHEAD = 12;
export const SPONSOR_MAX_MONTHS_PER_APPLICATION = 6;

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])-01$/;

export function monthKey(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

// The Summer League holds the event runtime from May through August, so no
// monthly tournament can run then. Those months are sold only as the season
// package, which approval books as these four months
// (scripts/sponsor-summer-league-migration.sql mirrors the range). The season
// is priced like the monthly tournaments: the chosen amount, for each month.
export const SUMMER_LEAGUE_MONTHS = [4, 5, 6, 7]; // month indexes: May–August

/** The months an applicant may pick: next month onward, so there is time to set the event up. */
export function bookableMonths(now: Date, count = SPONSOR_MONTHS_AHEAD): string[] {
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1 + i, 1)))
    .filter((d) => !SUMMER_LEAGUE_MONTHS.includes(d.getUTCMonth()))
    .map((d) => monthKey(d.getUTCFullYear(), d.getUTCMonth()));
}

/** Applications for a season close on May 1, when it starts; after that the next year's is offered. */
export function nextSummerLeagueYear(now: Date): number {
  return now.getUTCMonth() < SUMMER_LEAGUE_MONTHS[0] ? now.getUTCFullYear() : now.getUTCFullYear() + 1;
}

export function summerLeagueMonthKeys(year: number): string[] {
  return SUMMER_LEAGUE_MONTHS.map((m) => monthKey(year, m));
}

export function isMonthKey(v: string): boolean {
  return MONTH_KEY.test(v);
}

export function monthLabel(key: string): string {
  const m = MONTH_KEY.exec(key);
  if (!m) return key;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
