"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decrypt } from "@/app/lib/session";
import { supabaseAdmin } from "@/app/lib/supabase";
import { pushToAdmins } from "@/app/lib/push";
import { deleteBlobs } from "@/app/lib/blob-cleanup";
import { sponsorDetails, sponsorIdForLogin } from "@/app/lib/sponsor-change-server";
import { readSponsorChanges, type SponsorChangeField, type SponsorChanges } from "@/app/lib/sponsor-change-request";
import { formText, httpUrl, isEmail, promoProblem, readSponsorImage, uploadSponsorImage } from "@/app/lib/sponsor-validation";

type Result = { ok: true } | { ok: false; error: string };

async function currentSponsor() {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) redirect("/login");
  return sponsorIdForLogin(session.userId);
}

export async function submitSponsorChangeRequest(form: FormData): Promise<Result> {
  const who = await currentSponsor();
  if (!who) return { ok: false, error: "Only a sponsor's own login can request changes." };
  const details = await sponsorDetails(who.sponsorId);
  if (!details) return { ok: false, error: "Your sponsorship couldn't be found." };

  const { count: waiting } = await supabaseAdmin
    .from("sponsor_change_requests")
    .select("id", { count: "exact", head: true })
    .eq("sponsor_id", who.sponsorId)
    .eq("status", "pending");
  if ((waiting ?? 0) > 0) return { ok: false, error: "You already have a request waiting for review. Withdraw it to send a new one." };

  // The same rules as the application form (app/sponsor/actions.ts).
  const name = formText(form, "name", 100);
  const websiteRaw = formText(form, "website", 300);
  const promoCode = formText(form, "promo_code", 40) || null;
  const promoDescription = promoCode ? formText(form, "promo_description", 200) || null : null;
  const note = formText(form, "note", 1000) || null;

  if (!name) return { ok: false, error: "Enter your business name." };
  const website = websiteRaw ? httpUrl(websiteRaw) : null;
  if (websiteRaw && !website) return { ok: false, error: "The website must be a valid web address." };
  const promoError = promoProblem(promoCode, promoDescription);
  if (promoError) return { ok: false, error: promoError };

  const wanted: Partial<Record<SponsorChangeField, string | null>> = {
    name,
    website,
    promo_code: promoCode,
    promo_description: promoDescription,
  };
  if (details.applicationId) {
    const contactName = formText(form, "contact_name", 100);
    const contactEmail = formText(form, "contact_email", 200).toLowerCase();
    if (!contactName) return { ok: false, error: "Enter a contact name." };
    if (!isEmail(contactEmail)) return { ok: false, error: "Enter a valid contact email." };
    wanted.contact_name = contactName;
    wanted.contact_email = contactEmail;
    wanted.contact_discord = formText(form, "contact_discord", 40) || null;
  }

  const changes: SponsorChanges = {};
  for (const [k, v] of Object.entries(wanted) as [SponsorChangeField, string | null][]) {
    if (v !== details.values[k]) changes[k] = v;
  }

  const logo = await readSponsorImage(form, "logo", "The logo");
  if (typeof logo === "string") return { ok: false, error: logo };
  const banner = await readSponsorImage(form, "banner", "The banner");
  if (typeof banner === "string") return { ok: false, error: banner };
  const removeBanner = !banner && form.get("remove_banner") === "on" && !!details.values.banner_url;

  if (Object.keys(changes).length === 0 && !logo && !banner && !removeBanner)
    return { ok: false, error: "Nothing has changed yet. Edit a field or pick a new image first." };

  const uploaded: string[] = [];
  try {
    if (logo) uploaded.push((changes.logo_url = await uploadSponsorImage("sponsor-changes", logo, "logo")));
    if (banner) uploaded.push((changes.banner_url = await uploadSponsorImage("sponsor-changes", banner, "banner")));
  } catch {
    await deleteBlobs(uploaded);
    return { ok: false, error: "Your images couldn't be uploaded. Please try again." };
  }
  if (removeBanner) changes.banner_url = null;

  const { error } = await supabaseAdmin.from("sponsor_change_requests").insert({
    sponsor_id: who.sponsorId,
    requested_by: who.accountId,
    changes,
    note,
  });
  if (error) {
    await deleteBlobs(uploaded);
    return {
      ok: false,
      error: error.code === "23505"
        ? "You already have a request waiting for review. Withdraw it to send a new one."
        : "Your request couldn't be saved. Please try again.",
    };
  }

  const fieldCount = Object.keys(changes).length;
  await pushToAdmins(
    {
      title: "Sponsor Change Request",
      body: `${details.values.name?.slice(0, 60)} asked to change ${fieldCount === 1 ? "1 detail" : `${fieldCount} details`}.`,
      url: "/dashboard/admin?section=sponsors&tab=change-requests",
      tag: "sponsor-change-request",
    },
    "sponsor_applications"
  ).catch(() => {});

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/admin");
  return { ok: true };
}

export async function withdrawSponsorChangeRequest(): Promise<Result> {
  const who = await currentSponsor();
  if (!who) return { ok: false, error: "Only a sponsor's own login can do that." };

  const { data, error } = await supabaseAdmin
    .from("sponsor_change_requests")
    .update({ status: "withdrawn" })
    .eq("sponsor_id", who.sponsorId)
    .eq("status", "pending")
    .select("changes");
  if (error) return { ok: false, error: "Your request couldn't be withdrawn. Please try again." };
  if (!data?.length) return { ok: false, error: "That request has already been reviewed." };

  const changes = readSponsorChanges(data[0].changes);
  await deleteBlobs([changes.logo_url, changes.banner_url]);

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/admin");
  return { ok: true };
}
