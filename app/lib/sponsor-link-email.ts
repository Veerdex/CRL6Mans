import { supabaseAdmin } from "@/app/lib/supabase";
import { sponsorDetails } from "@/app/lib/sponsor-change-server";
import { sendSponsorLinkEmail, type EmailResult } from "@/app/lib/sponsor-email";

// Emails a sponsor's manage link to the contact on the application it was
// approved from. A sponsor staff created by hand has no contact to send to.
export async function emailSponsorLink(sponsorId: string): Promise<EmailResult | { sent: false; reason: "no-contact" }> {
  const [details, { data: sponsor }] = await Promise.all([
    sponsorDetails(sponsorId),
    supabaseAdmin.from("sponsors").select("manage_token").eq("id", sponsorId).maybeSingle(),
  ]);
  const to = details?.values.contact_email;
  const token = sponsor?.manage_token as string | undefined;
  if (!details || !to || !token) return { sent: false, reason: "no-contact" };
  return sendSponsorLinkEmail({
    to,
    contactName: details.values.contact_name,
    businessName: details.values.name ?? "your business",
    token,
  });
}
