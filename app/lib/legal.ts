import { APP_NAME } from "@/app/lib/constants";

// Every fact the Terms and Privacy Policy state about who runs the league lives
// here, so each placeholder is filled in exactly once. A value still in
// [BRACKETS] makes both pages render a "draft" banner.
export const LEGAL = {
  league: APP_NAME,
  // The person or entity legally responsible for the Service — not the league's
  // name, which is a brand rather than someone a player or sponsor can deal with.
  operator: "[OPERATOR LEGAL NAME]",
  contactEmail: "[CONTACT EMAIL]",
  governingState: "[STATE]",
  minimumAge: 18,
  termsEffective: "[EFFECTIVE DATE]",
  privacyEffective: "[EFFECTIVE DATE]",
} as const;

export function legalPlaceholdersRemaining(): string[] {
  const unfilled = Object.values(LEGAL)
    .map(String)
    .filter((v) => /^\[.*\]$/.test(v));
  return [...new Set(unfilled)];
}
