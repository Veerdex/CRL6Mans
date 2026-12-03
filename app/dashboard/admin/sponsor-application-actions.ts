"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { randomUUID } from "crypto";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { deleteBlobs } from "@/app/lib/blob-cleanup";
import { monthLabel } from "@/app/lib/sponsor-months";
import { emailSponsorLink } from "@/app/lib/sponsor-link-email";

type Result = { ok: true } | { ok: false; error: string };

async function directorId(): Promise<string | null> {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) redirect("/login");
  return (await isDirectorVerified(session.userId)) ? session.userId : null;
}

export async function approveSponsorApplication(
  applicationId: string
): Promise<{ ok: true; emailed: boolean } | { ok: false; error: string }> {
  const reviewer = await directorId();
  if (!reviewer) return { ok: false, error: "Only Directors can review sponsor applications." };

  const { data, error } = await supabaseAdmin.rpc("approve_sponsor_application", {
    p_application_id: applicationId,
    p_reviewer: reviewer,
    p_invite_token: randomUUID(),
  });
  if (error) return { ok: false, error: "The application couldn't be approved. Please try again." };

  const res = data as { sponsor_id?: string; error?: string; months?: string[] };
  if (res.error === "already_reviewed") return { ok: false, error: "Someone has already reviewed this application." };
  if (res.error === "not_found") return { ok: false, error: "This application no longer exists." };
  if (res.error === "months_taken") {
    const which = res.months?.length ? res.months.map(monthLabel).join(", ") : "One of its months";
    return {
      ok: false,
      error: `${which} ${res.months && res.months.length > 1 ? "are" : "is"} already booked. Reply to the applicant to pick other months, or reject it.`,
    };
  }

  // The approval stands whether or not the email goes out; staff can resend it
  // or copy the link from the sponsor's card.
  const emailed = res.sponsor_id ? (await emailSponsorLink(res.sponsor_id)).sent : false;

  revalidatePath("/dashboard/admin");
  revalidatePath("/sponsor");
  return { ok: true, emailed };
}

export async function rejectSponsorApplication(applicationId: string, reason: string): Promise<Result> {
  const reviewer = await directorId();
  if (!reviewer) return { ok: false, error: "Only Directors can review sponsor applications." };

  const trimmed = reason.trim().slice(0, 500);
  if (!trimmed) return { ok: false, error: "Give a reason for rejecting it." };

  // Conditional on pending, so a rejection can't land on an application someone
  // else approved a moment ago and delete the logo its new sponsor now uses.
  const { data, error } = await supabaseAdmin
    .from("sponsor_applications")
    .update({ status: "rejected", reject_reason: trimmed, reviewed_by: reviewer, reviewed_at: new Date().toISOString() })
    .eq("id", applicationId)
    .eq("status", "pending")
    .select("logo_url, banner_url");
  if (error) return { ok: false, error: "The application couldn't be rejected. Please try again." };
  if (!data?.length) return { ok: false, error: "Someone has already reviewed this application." };

  // The uploads are public blobs, so a rejected application shouldn't leave them behind.
  await deleteBlobs([data[0].logo_url, data[0].banner_url]);

  revalidatePath("/dashboard/admin");
  return { ok: true };
}
