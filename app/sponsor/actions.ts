"use server";

import { put } from "@vercel/blob";
import { supabaseAdmin } from "@/app/lib/supabase";
import { deleteBlobs } from "@/app/lib/blob-cleanup";
import { pushToAdmins } from "@/app/lib/push";
import { bookableMonths, isMonthKey, SPONSOR_MAX_MONTHS_PER_APPLICATION } from "@/app/lib/sponsor-months";

export type ApplyResult = { ok: true } | { ok: false; message: string };

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// The form is public and unauthenticated, so these bound what a script could pile up.
const MAX_PENDING_PER_EMAIL = 2;
const MAX_PENDING_TOTAL = 40;

// Sniffed rather than trusted from file.type. SVG stays out: it can carry
// script and these blobs are served public.
function imageExtension(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "webp";
  return null;
}

const CONTENT_TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

function text(form: FormData, key: string, max: number): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function httpUrl(v: string): string | null {
  try {
    const u = new URL(v.includes("://") ? v : `https://${v}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

async function readImage(form: FormData, key: string, label: string): Promise<{ bytes: Uint8Array; ext: string } | string | null> {
  const file = form.get(key);
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > MAX_IMAGE_BYTES) return `${label} must be 2 MB or smaller.`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = imageExtension(bytes);
  return ext ? { bytes, ext } : `${label} must be a PNG, JPG or WebP image.`;
}

export async function submitSponsorApplication(form: FormData): Promise<ApplyResult> {
  // Honeypot: hidden from people, filled in by form-spamming bots. Look successful.
  if (text(form, "company_fax", 100)) return { ok: true };

  const businessName = text(form, "business_name", 100);
  const description = text(form, "business_description", 1000);
  const contactName = text(form, "contact_name", 100);
  const contactEmail = text(form, "contact_email", 200).toLowerCase();
  const contactDiscord = text(form, "contact_discord", 40) || null;
  const websiteRaw = text(form, "website", 300);
  const brandColorRaw = text(form, "brand_color", 7);
  const tournamentName = text(form, "tournament_name", 80) || null;
  const notes = text(form, "notes", 1000) || null;
  const promoCode = text(form, "promo_code", 40) || null;
  const promoDescription = promoCode ? text(form, "promo_description", 200) || null : null;

  if (!businessName) return { ok: false, message: "Enter your business name." };
  if (!description) return { ok: false, message: "Tell us a little about your business." };
  if (!contactName) return { ok: false, message: "Enter a contact name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return { ok: false, message: "Enter a valid contact email." };
  const website = websiteRaw ? httpUrl(websiteRaw) : null;
  if (websiteRaw && !website) return { ok: false, message: "The website must be a valid web address." };
  const brandColor = /^#[0-9a-fA-F]{6}$/.test(brandColorRaw) ? brandColorRaw.toLowerCase() : null;
  // Shown with a copy button, so a code a player can't type as written is no use to them.
  if (promoCode && !/^[A-Za-z0-9_-]+$/.test(promoCode))
    return { ok: false, message: "The promo code can only use letters, numbers, dashes and underscores." };
  if (promoCode && !promoDescription) return { ok: false, message: "Say what the promo code gets players." };
  if (promoDescription && !promoDescription.includes("{PROMO}"))
    return { ok: false, message: "Write {PROMO} in the promo message where the code should go." };

  const open = new Set(bookableMonths(new Date()));
  const months = [...new Set(form.getAll("months").filter((m): m is string => typeof m === "string"))].sort();
  if (months.length === 0) return { ok: false, message: "Pick at least one month." };
  if (months.length > SPONSOR_MAX_MONTHS_PER_APPLICATION)
    return { ok: false, message: `Pick at most ${SPONSOR_MAX_MONTHS_PER_APPLICATION} months per application.` };
  if (months.some((m) => !isMonthKey(m) || !open.has(m))) return { ok: false, message: "One of the months picked can't be booked." };

  if (form.get("agree") !== "on") return { ok: false, message: "You need to accept the Sponsorship Terms." };

  const { data: booked } = await supabaseAdmin.from("sponsor_bookings").select("month").in("month", months);
  if (booked && booked.length > 0) return { ok: false, message: "One of the months you picked was just booked. Please choose again." };

  const [{ count: byEmail }, { count: total }] = await Promise.all([
    supabaseAdmin.from("sponsor_applications").select("id", { count: "exact", head: true }).eq("status", "pending").eq("contact_email", contactEmail),
    supabaseAdmin.from("sponsor_applications").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);
  if ((byEmail ?? 0) >= MAX_PENDING_PER_EMAIL)
    return { ok: false, message: "You already have an application waiting for review. We'll be in touch by email." };
  if ((total ?? 0) >= MAX_PENDING_TOTAL)
    return { ok: false, message: "We're not taking new applications right now. Please try again in a few days." };

  const logo = await readImage(form, "logo", "The logo");
  if (logo === null) return { ok: false, message: "Upload your logo." };
  if (typeof logo === "string") return { ok: false, message: logo };
  const banner = await readImage(form, "banner", "The banner");
  if (typeof banner === "string") return { ok: false, message: banner };

  const upload = (img: { bytes: Uint8Array; ext: string }, name: string) =>
    put(`sponsor-applications/${name}.${img.ext}`, Buffer.from(img.bytes), {
      access: "public",
      addRandomSuffix: true,
      contentType: CONTENT_TYPE[img.ext],
    }).then((b) => b.url);

  let logoUrl: string;
  let bannerUrl: string | null = null;
  try {
    logoUrl = await upload(logo, "logo");
    if (banner) bannerUrl = await upload(banner, "banner");
  } catch {
    return { ok: false, message: "Your images couldn't be uploaded. Please try again." };
  }

  const { error } = await supabaseAdmin.from("sponsor_applications").insert({
    business_name: businessName,
    website,
    business_description: description,
    contact_name: contactName,
    contact_email: contactEmail,
    contact_discord: contactDiscord,
    logo_url: logoUrl,
    banner_url: bannerUrl,
    brand_color: brandColor,
    months,
    tournament_name: tournamentName,
    notes,
    promo_code: promoCode,
    promo_description: promoDescription,
    agreed_at: new Date().toISOString(),
  });
  if (error) {
    await deleteBlobs([logoUrl, bannerUrl]);
    return { ok: false, message: "Your application couldn't be saved. Please try again." };
  }
  // The business name is the applicant's own text, and this form is public; push
  // bodies render as plain text, so length is the only thing to bound.
  const monthCount = months.length === 1 ? "1 month" : `${months.length} months`;
  await pushToAdmins(
    {
      title: "New Sponsor Application",
      body: `${businessName.slice(0, 60)} applied to sponsor ${monthCount}.`,
      url: "/dashboard/admin?section=sponsors&tab=applications",
      tag: "sponsor-application",
    },
    "sponsor_applications"
  ).catch(() => {});
  return { ok: true };
}
