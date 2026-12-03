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

/** The months an applicant may pick: next month onward, so there is time to set the event up. */
export function bookableMonths(now: Date, count = SPONSOR_MONTHS_AHEAD): string[] {
  return Array.from({ length: count }, (_, i) => monthKey(now.getUTCFullYear(), now.getUTCMonth() + 1 + i));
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
