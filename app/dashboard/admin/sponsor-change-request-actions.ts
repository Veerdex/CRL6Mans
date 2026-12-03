"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { deleteBlobs, deleteDroppedBlobs } from "@/app/lib/blob-cleanup";
import { readSponsorChanges } from "@/app/lib/sponsor-change-request";
import { sponsorDetails } from "@/app/lib/sponsor-change-server";

type Result = { ok: true } | { ok: false; error: string };

async function directorId(): Promise<string | null> {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) redirect("/login");
  return (await isDirectorVerified(session.userId)) ? session.userId : null;
}

function revalidateSponsorPages() {
  revalidatePath("/dashboard/admin");
  revalidatePath("/sponsor/manage/[token]", "page");
  revalidatePath("/dashboard/sponsors");
  revalidatePath("/dashboard", "layout");
}

export async function approveSponsorChangeRequest(requestId: string): Promise<Result> {
  const reviewer = await directorId();
  if (!reviewer) return { ok: false, error: "Only Directors can review sponsor change requests." };

  // Claimed first, conditional on pending, so two reviewers can't both apply it.
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from("sponsor_change_requests")
    .update({ status: "approved", reviewed_by: reviewer, reviewed_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("status", "pending")
    .select("sponsor_id, changes");
  if (claimError) return { ok: false, error: "The request couldn't be approved. Please try again." };
  if (!claimed?.length) return { ok: false, error: "Someone has already reviewed this request." };

  const sponsorId = claimed[0].sponsor_id as string;
  const c = readSponsorChanges(claimed[0].changes);
  const before = await sponsorDetails(sponsorId);
  const unclaim = () =>
    supabaseAdmin
      .from("sponsor_change_requests")
      .update({ status: "pending", reviewed_by: null, reviewed_at: null })
      .eq("id", requestId);
  if (!before) {
    await unclaim();
    return { ok: false, error: "This sponsor no longer exists." };
  }

  const sponsorUpdate: Record<string, string | null> = {};
  if ("name" in c && c.name) sponsorUpdate.name = c.name;
  if ("website" in c) sponsorUpdate.click_url = c.website ?? null;
  if ("logo_url" in c && c.logo_url) sponsorUpdate.logo_url = c.logo_url;
  if ("banner_url" in c) sponsorUpdate.background_image_url = c.banner_url ?? null;
  if ("promo_code" in c) sponsorUpdate.promo_code = c.promo_code ?? null;
  if ("promo_description" in c) sponsorUpdate.promo_description = c.promo_description ?? null;

  if (Object.keys(sponsorUpdate).length > 0) {
    const { error } = await supabaseAdmin
      .from("sponsors")
      .update({ ...sponsorUpdate, updated_at: new Date().toISOString() })
      .eq("id", sponsorId);
    if (error) {
      await unclaim();
      return { ok: false, error: "The sponsor couldn't be updated. Please try again." };
    }
  }

  const contactUpdate: Record<string, string | null> = {};
  if (c.contact_name) contactUpdate.contact_name = c.contact_name;
  if (c.contact_email) contactUpdate.contact_email = c.contact_email;
  if ("contact_discord" in c) contactUpdate.contact_discord = c.contact_discord ?? null;
  if (before.applicationId && Object.keys(contactUpdate).length > 0) {
    await supabaseAdmin.from("sponsor_applications").update(contactUpdate).eq("id", before.applicationId);
  }

  // A sponsor's login is named after the business when it joins, so a rename
  // follows it there too.
  if (sponsorUpdate.name) {
    const { data: members } = await supabaseAdmin.from("sponsor_members").select("account_id").eq("sponsor_id", sponsorId);
    const ids = (members ?? []).map((m) => m.account_id as string);
    if (ids.length > 0) {
      await supabaseAdmin
        .from("accounts")
        .update({ username: sponsorUpdate.name, display_name: sponsorUpdate.name })
        .in("id", ids)
        .eq("is_guest", true);
    }
  }

  await deleteDroppedBlobs(
    [before.values.logo_url, before.values.banner_url],
    [sponsorUpdate.logo_url ?? before.values.logo_url, "background_image_url" in sponsorUpdate ? sponsorUpdate.background_image_url : before.values.banner_url]
  );

  revalidateSponsorPages();
  return { ok: true };
}

export async function rejectSponsorChangeRequest(requestId: string, reason: string): Promise<Result> {
  const reviewer = await directorId();
  if (!reviewer) return { ok: false, error: "Only Directors can review sponsor change requests." };

  const trimmed = reason.trim().slice(0, 500);
  if (!trimmed) return { ok: false, error: "Give a reason for rejecting it." };

  const { data, error } = await supabaseAdmin
    .from("sponsor_change_requests")
    .update({ status: "rejected", reject_reason: trimmed, reviewed_by: reviewer, reviewed_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("status", "pending")
    .select("changes");
  if (error) return { ok: false, error: "The request couldn't be rejected. Please try again." };
  if (!data?.length) return { ok: false, error: "Someone has already reviewed this request." };

  // Images uploaded with the request were never used, so they go with it.
  const c = readSponsorChanges(data[0].changes);
  await deleteBlobs([c.logo_url, c.banner_url]);

  revalidateSponsorPages();
  return { ok: true };
}
