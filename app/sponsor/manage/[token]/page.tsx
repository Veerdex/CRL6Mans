import type { Metadata } from "next";
import type { ReactNode } from "react";
import { supabaseAdmin } from "@/app/lib/supabase";
import { sponsorDetails, sponsorIdForToken } from "@/app/lib/sponsor-change-server";
import { readSponsorChanges } from "@/app/lib/sponsor-change-request";
import { SponsorChangeTable } from "@/app/lib/sponsor-change-display";
import { formatPromoDescription } from "@/app/lib/sponsor-promo";
import { monthLabel } from "@/app/lib/sponsor-months";
import { LEGAL } from "@/app/lib/legal";
import { SponsorChangeCard, type SponsorChangeCardRequest } from "./sponsor-change-card";

// The token in the URL is the sponsor's only credential: keep the page out of
// search results and out of the Referer header sent to linked sites and images.
export const metadata: Metadata = {
  title: "Your sponsorship",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="min-w-0 break-words text-zinc-200">{children}</dd>
    </div>
  );
}

const none = <span className="italic text-zinc-500">None</span>;

export default async function SponsorManagePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const sponsorId = await sponsorIdForToken(token);
  const details = sponsorId ? await sponsorDetails(sponsorId) : null;

  if (!sponsorId || !details) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-6">
        <div className="max-w-md space-y-2 text-center">
          <h1 className="text-2xl font-bold text-white">Link not found</h1>
          <p className="text-sm text-zinc-400">
            This sponsor link is invalid or has been replaced. Email {LEGAL.contactEmail} for a new one.
          </p>
        </div>
      </div>
    );
  }

  const [{ data: bookings }, { data: latestRows }] = await Promise.all([
    supabaseAdmin.from("sponsor_bookings").select("month, paid").eq("sponsor_id", sponsorId).order("month"),
    supabaseAdmin
      .from("sponsor_change_requests")
      .select("status, changes, reject_reason, created_at")
      .eq("sponsor_id", sponsorId)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  const v = details.values;
  const row = latestRows?.[0];
  const latest: SponsorChangeCardRequest | null = row
    ? {
        status: row.status as SponsorChangeCardRequest["status"],
        rejectReason: (row.reject_reason as string | null) ?? null,
        when: new Date(row.created_at as string).toLocaleDateString("en-US", { dateStyle: "medium" }),
        table: <SponsorChangeTable changes={readSponsorChanges(row.changes)} />,
      }
    : null;

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-10">
      <div className="mx-auto max-w-xl space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{LEGAL.league} sponsorship</p>
          <h1 className="mt-1 text-2xl font-bold text-white">{v.name}</h1>
          <p className="mt-1 text-xs text-zinc-500">Keep this page&apos;s link private. Anyone who has it can send change requests for you.</p>
        </div>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="mb-2 text-sm font-semibold text-white">Your details</h2>
          <dl className="divide-y divide-zinc-800">
            <Row label="Logo">
              {v.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- an uploaded blob of unknown size
                <img src={v.logo_url} alt="" className="h-16 max-w-48 rounded bg-zinc-950 object-contain p-1" />
              ) : (
                none
              )}
            </Row>
            <Row label="Banner">
              {v.banner_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- an uploaded blob of unknown size
                <img src={v.banner_url} alt="" className="aspect-video w-full max-w-64 rounded bg-zinc-950 object-cover" />
              ) : (
                none
              )}
            </Row>
            <Row label="Website">
              {v.website ? (
                <a href={v.website} target="_blank" rel="noopener noreferrer" className="text-indigo-400 hover:text-indigo-300">
                  {v.website}
                </a>
              ) : (
                none
              )}
            </Row>
            <Row label="Promo code">{v.promo_code ? <span className="font-mono">{v.promo_code}</span> : none}</Row>
            {v.promo_code && (
              <Row label="Promo message">
                {v.promo_description ? formatPromoDescription(v.promo_description, v.promo_code) : none}
              </Row>
            )}
            {details.applicationId && (
              <>
                <Row label="Contact">{v.contact_name ?? none}</Row>
                <Row label="Email">{v.contact_email ?? none}</Row>
                <Row label="Discord">{v.contact_discord ?? none}</Row>
              </>
            )}
          </dl>
        </section>

        {bookings && bookings.length > 0 && (
          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="mb-2 text-sm font-semibold text-white">Your months</h2>
            <ul className="divide-y divide-zinc-800 text-sm">
              {bookings.map((b) => (
                <li key={b.month as string} className="flex justify-between py-2">
                  <span className="text-zinc-200">{monthLabel(b.month as string)}</span>
                  {b.paid ? <span className="text-emerald-400">Paid</span> : <span className="text-amber-400">Awaiting payment</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-zinc-500">Your sponsorship is shown to players during each paid month.</p>
          </section>
        )}

        <SponsorChangeCard token={token} values={v} hasContact={!!details.applicationId} latest={latest} />

        <p className="text-center text-xs text-zinc-500">
          Questions? Email <a href={`mailto:${LEGAL.contactEmail}`} className="text-indigo-400 hover:text-indigo-300">{LEGAL.contactEmail}</a>.
        </p>
      </div>
    </div>
  );
}
