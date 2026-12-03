"use server";

import { supabaseAdmin } from "@/app/lib/supabase";
import { deleteBlobs } from "@/app/lib/blob-cleanup";
import { formText as text, httpUrl, isEmail, promoProblem, readSponsorImage as readImage, uploadSponsorImage, type SponsorImage } from "@/app/lib/sponsor-validation";
import { pushToAdmins } from "@/app/lib/push";
import {
  bookableMonths,
  isMonthKey,
  nextSummerLeagueYear,
  summerLeagueMonthKeys,
  SPONSOR_MAX_MONTHLY,
  SPONSOR_MAX_MONTHS_PER_APPLICATION,
  SPONSOR_MIN_MONTHLY,
} from "@/app/lib/sponsor-months";

export type ApplyResult = { ok: true } | { ok: false; message: string };

// The form is public and unauthenticated, so these bound what a script could pile up.
const MAX_PENDING_PER_EMAIL = 2;
const MAX_PENDING_TOTAL = 40;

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
  if (!isEmail(contactEmail)) return { ok: false, message: "Enter a valid contact email." };
  const website = websiteRaw ? httpUrl(websiteRaw) : null;
  if (websiteRaw && !website) return { ok: false, message: "The website must be a valid web address." };
  const brandColor = /^#[0-9a-fA-F]{6}$/.test(brandColorRaw) ? brandColorRaw.toLowerCase() : null;
  const promoError = promoProblem(promoCode, promoDescription);
  if (promoError) return { ok: false, message: promoError };

  const now = new Date();
  const open = new Set(bookableMonths(now));
  const months = [...new Set(form.getAll("months").filter((m): m is string => typeof m === "string"))].sort();
  const summerYear = form.get("summer_league") === "on" ? nextSummerLeagueYear(now) : null;
  if (months.length === 0 && summerYear === null) return { ok: false, message: "Pick at least one month or the Summer League." };
  if (months.length > SPONSOR_MAX_MONTHS_PER_APPLICATION)
    return { ok: false, message: `Pick at most ${SPONSOR_MAX_MONTHS_PER_APPLICATION} months per application.` };
  if (months.some((m) => !isMonthKey(m) || !open.has(m))) return { ok: false, message: "One of the months picked can't be booked." };

  let monthlyAmount: number | null = null;
  if (months.length > 0) {
    monthlyAmount = Number(text(form, "monthly_amount", 10));
    if (!Number.isInteger(monthlyAmount) || monthlyAmount < SPONSOR_MIN_MONTHLY || monthlyAmount > SPONSOR_MAX_MONTHLY)
      return { ok: false, message: `The monthly amount must be a whole number of dollars from $${SPONSOR_MIN_MONTHLY} to $${SPONSOR_MAX_MONTHLY}.` };
  }

  if (form.get("agree") !== "on") return { ok: false, message: "You need to accept the Sponsorship Terms." };

  const wanted = summerYear === null ? months : [...months, ...summerLeagueMonthKeys(summerYear)];
  const { data: booked } = await supabaseAdmin.from("sponsor_bookings").select("month").in("month", wanted);
  if (booked && booked.length > 0) return { ok: false, message: "Something you picked was just booked. Please choose again." };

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

  const upload = (img: SponsorImage, name: string) => uploadSponsorImage("sponsor-applications", img, name);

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
    monthly_amount: monthlyAmount,
    summer_league_year: summerYear,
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
  const what = [
    summerYear !== null ? `the ${summerYear} Summer League` : null,
    months.length === 0 ? null : months.length === 1 ? "1 month" : `${months.length} months`,
  ]
    .filter(Boolean)
    .join(" and ");
  await pushToAdmins(
    {
      title: "New Sponsor Application",
      body: `${businessName.slice(0, 60)} applied to sponsor ${what}.`,
      url: "/dashboard/admin?section=sponsors&tab=applications",
      tag: "sponsor-application",
    },
    "sponsor_applications"
  ).catch(() => {});
  return { ok: true };
}
