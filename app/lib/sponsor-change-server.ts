import { supabaseAdmin } from "@/app/lib/supabase";
import type { SponsorChangeField } from "@/app/lib/sponsor-change-request";

export type SponsorDetailValues = Record<SponsorChangeField, string | null>;

export type SponsorDetails = {
  sponsorId: string;
  values: SponsorDetailValues;
  // Contact details live on the application a sponsor was approved from. A
  // sponsor staff created by hand has none, so there is nothing to change.
  applicationId: string | null;
};

// The sponsor a login belongs to, through sponsor_members, which is what makes
// an account a sponsor's (is_guest alone doesn't say which sponsor).
export async function sponsorIdForLogin(discordId: string): Promise<{ accountId: string; sponsorId: string } | null> {
  const { data: account } = await supabaseAdmin.from("accounts").select("id").eq("discord_id", discordId).maybeSingle();
  if (!account) return null;
  const { data: member } = await supabaseAdmin
    .from("sponsor_members")
    .select("sponsor_id")
    .eq("account_id", account.id)
    .maybeSingle();
  return member ? { accountId: account.id as string, sponsorId: member.sponsor_id as string } : null;
}

export async function sponsorDetails(sponsorId: string): Promise<SponsorDetails | null> {
  const [{ data: s }, { data: apps }] = await Promise.all([
    supabaseAdmin
      .from("sponsors")
      .select("name, click_url, logo_url, background_image_url, promo_code, promo_description")
      .eq("id", sponsorId)
      .maybeSingle(),
    supabaseAdmin
      .from("sponsor_applications")
      .select("id, contact_name, contact_email, contact_discord")
      .eq("sponsor_id", sponsorId)
      .eq("status", "approved")
      .order("reviewed_at", { ascending: false })
      .limit(1),
  ]);
  if (!s) return null;
  const app = apps?.[0] ?? null;
  return {
    sponsorId,
    applicationId: (app?.id as string | undefined) ?? null,
    values: {
      name: s.name as string,
      website: (s.click_url as string | null) ?? null,
      logo_url: (s.logo_url as string | null) ?? null,
      banner_url: (s.background_image_url as string | null) ?? null,
      promo_code: (s.promo_code as string | null) ?? null,
      promo_description: (s.promo_description as string | null) ?? null,
      contact_name: (app?.contact_name as string | null) ?? null,
      contact_email: (app?.contact_email as string | null) ?? null,
      contact_discord: (app?.contact_discord as string | null) ?? null,
    },
  };
}
