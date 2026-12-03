// Pure: the vocabulary of tournament tracking, shared by the client tracker, the
// /api/tournament-events route and the admin report. Mirrors sponsor-engagement.ts.

export const TOURNAMENT_PLACEMENTS = {
  home_card: "Home page event card",
  join_button: "Join button",
  event_tabs: "Event page tabs",
} as const;

// The event page's tabs; "draft" reads "Teams" on a team-mode event.
export const TOURNAMENT_TAB_LABELS: Record<string, string> = {
  overview: "Overview",
  rules: "Rules",
  draft: "Draft / Teams",
  format: "Format",
  sponsor: "Sponsor",
};

export type TournamentPlacement = keyof typeof TOURNAMENT_PLACEMENTS;
export type TournamentEventKind = "impression" | "click";

export type TournamentEvent = {
  tournamentId: string;
  placement: TournamentPlacement;
  kind: TournamentEventKind;
  linkLabel?: string | null;
};

export function isTournamentPlacement(v: unknown): v is TournamentPlacement {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TOURNAMENT_PLACEMENTS, v);
}

export function isTournamentKind(v: unknown): v is TournamentEventKind {
  return v === "impression" || v === "click";
}
