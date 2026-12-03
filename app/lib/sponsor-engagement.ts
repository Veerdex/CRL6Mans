// Pure: the vocabulary of sponsor tracking, shared by the client tracker, the
// /api/sponsor-events route and the admin report, so all three agree on names.

import { TAB_LABELS } from "./tab-labels";

export const SPONSOR_PLACEMENTS = {
  top_bar: "Top bar",
  side_banner: "Sidebar banner",
  tab_line: "Tab \"Sponsored by\" line",
  tournament_line: "Tournament \"Sponsored by\" line",
  home_logo: "Home page tournament logo",
  join_logo: "Join card logo",
  join_promo: "Join card promo code",
  card_header: "Sponsor card logo and name",
  card_visit: "Sponsor card Visit button",
  card_link: "Sponsor card links",
  card_promo: "Sponsor card promo code",
} as const;

export type SponsorPlacement = keyof typeof SPONSOR_PLACEMENTS;
export type SponsorEventKind = "impression" | "click" | "promo_copy";
export type ViewerRegistration = "guest" | "unregistered" | "pending" | "registered";

export type SponsorEvent = {
  sponsorId: string;
  placement: SponsorPlacement;
  kind: SponsorEventKind;
  tournamentId?: string | null;
  linkLabel?: string | null;
};

export const MAX_EVENTS_PER_BATCH = 40;

export function isPlacement(v: unknown): v is SponsorPlacement {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SPONSOR_PLACEMENTS, v);
}

export function isKind(v: unknown): v is SponsorEventKind {
  return v === "impression" || v === "click" || v === "promo_copy";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

// Pages that show a sponsor but aren't in the Tab Visits list.
const EXTRA_PAGES = new Set(["sponsors", "media", "notifications", "help", "rules", "support", "subs"]);

// Fixed vocabulary, never the raw path, so a crafted request can't mint new rows.
export function pageFromLocation(pathname: string, search: string): string {
  if (pathname === "/dashboard" && new URLSearchParams(search).get("tournament")) return "tournament";
  if (pathname === "/dashboard") return "home";
  const slug = pathname.match(/^\/dashboard\/([^/?#]+)/)?.[1] ?? "";
  return slug in TAB_LABELS || EXTRA_PAGES.has(slug) ? slug : "other";
}

export function deviceFromUserAgent(ua: string): "mobile" | "desktop" {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "mobile" : "desktop";
}

export function looksLikeBot(ua: string): boolean {
  return !ua || /bot|crawl|spider|slurp|headless|preview|lighthouse|curl|wget|python|node-fetch/i.test(ua);
}
