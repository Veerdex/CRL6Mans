// What a sponsor may ask to change: exactly the fields the public application
// collects that approval carries onto the sponsor, plus the application's
// contact details. Everything else on a sponsor (video, nav images, crops,
// theme, links, phrase, overview) is staff-set and not requestable.
//
// A request stores only the fields that differ from the live values when it
// was sent, so approving it can't undo an edit staff made in the meantime. A
// key holding null asks for that optional value to be removed.

export const SPONSOR_CHANGE_FIELDS = {
  name: "Business name",
  website: "Website",
  logo_url: "Logo",
  banner_url: "Banner",
  promo_code: "Promo code",
  promo_description: "Promo message",
  contact_name: "Contact name",
  contact_email: "Contact email",
  contact_discord: "Contact Discord",
} as const;

export type SponsorChangeField = keyof typeof SPONSOR_CHANGE_FIELDS;
export type SponsorChanges = Partial<Record<SponsorChangeField, string | null>>;

export const SPONSOR_CONTACT_FIELDS: readonly SponsorChangeField[] = ["contact_name", "contact_email", "contact_discord"];
export const SPONSOR_IMAGE_FIELDS: readonly SponsorChangeField[] = ["logo_url", "banner_url"];

export function isSponsorChangeField(k: string): k is SponsorChangeField {
  return k in SPONSOR_CHANGE_FIELDS;
}

// Rows are read from jsonb, so anything unexpected in one is dropped rather than applied.
export function readSponsorChanges(raw: unknown): SponsorChanges {
  const out: SponsorChanges = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (isSponsorChangeField(k) && (v === null || typeof v === "string")) out[k] = v;
  }
  return out;
}
