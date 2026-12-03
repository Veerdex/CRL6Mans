import { cookies } from "next/headers";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { formatPromoDescription } from "@/app/lib/sponsor-promo";
import { monthLabel, summerLeagueMonthKeys } from "@/app/lib/sponsor-months";
import { AdminSubSection } from "./admin-sub-section";
import { ApplicationReviewButtons } from "./sponsor-application-review";
import { SponsorContactLines } from "./sponsor-contact";

const RECENT_REVIEWED = 20;

type Application = {
  id: string;
  status: "pending" | "approved" | "rejected";
  business_name: string;
  website: string | null;
  business_description: string;
  contact_name: string;
  contact_email: string;
  contact_discord: string | null;
  logo_url: string;
  banner_url: string | null;
  brand_color: string | null;
  months: string[];
  monthly_amount: number;
  summer_league_year: number | null;
  tournament_name: string | null;
  notes: string | null;
  promo_code: string | null;
  promo_description: string | null;
  reviewed_at: string | null;
  reject_reason: string | null;
  created_at: string;
};

const COLUMNS =
  "id, status, business_name, website, business_description, contact_name, contact_email, contact_discord, logo_url, banner_url, brand_color, months, monthly_amount, summer_league_year, tournament_name, notes, promo_code, promo_description, reviewed_at, reject_reason, created_at";

export async function SponsorApplicationsSection() {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId || !(await isDirectorVerified(session.userId))) return null;

  const [{ data: pending }, { data: reviewed }, { data: bookings }] = await Promise.all([
    supabaseAdmin.from("sponsor_applications").select(COLUMNS).eq("status", "pending").order("created_at"),
    supabaseAdmin
      .from("sponsor_applications")
      .select(COLUMNS)
      .neq("status", "pending")
      .order("reviewed_at", { ascending: false })
      .limit(RECENT_REVIEWED),
    supabaseAdmin.from("sponsor_bookings").select("month"),
  ]);
  const booked = new Set((bookings ?? []).map((b) => b.month as string));
  const pendingApps = (pending ?? []) as Application[];
  const reviewedApps = (reviewed ?? []) as Application[];

  return (
    <AdminSubSection
      sectionId="sponsors"
      tabId="applications"
      title="Applications"
      notification={pendingApps.length || undefined}
      description="Applications from the public sponsor form. Approving one creates its sponsor, books its months so no one else can pick them, and emails the applicant their private sponsor page link (if that fails, copy it from their card in Sponsors). Reply to the applicant by email with an invoice. The sponsor is shown to players automatically during each month that is marked paid. Rejecting one deletes its uploaded images."
    >
      <div className="space-y-6">
        {pendingApps.length === 0 ? (
          <p className="text-sm text-zinc-500">No applications waiting.</p>
        ) : (
          pendingApps.map((a) => <ApplicationCard key={a.id} app={a} booked={booked} />)
        )}

        {reviewedApps.length > 0 && (
          <details className="rounded-xl border border-zinc-800">
            <summary className="cursor-pointer px-4 py-3 text-sm text-zinc-300">
              Recently reviewed ({reviewedApps.length})
            </summary>
            <ul className="divide-y divide-zinc-800 border-t border-zinc-800">
              {reviewedApps.map((a) => (
                <li key={a.id} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-medium text-white">{a.business_name}</span>
                    <span className={a.status === "approved" ? "text-emerald-400" : "text-red-400"}>
                      {a.status === "approved" ? "Approved" : "Rejected"}
                    </span>
                    <span className="text-zinc-500">
                      {[a.summer_league_year && `Summer League ${a.summer_league_year}`, ...a.months.map(monthLabel)]
                        .filter(Boolean)
                        .join(", ")}
                      {a.reviewed_at && <> · {new Date(a.reviewed_at).toLocaleDateString()}</>}
                    </span>
                  </div>
                  <div className="mt-1 text-zinc-400">
                    <SponsorContactLines name={a.contact_name} email={a.contact_email} discord={a.contact_discord} />
                  </div>
                  {a.reject_reason && <p className="mt-1 text-zinc-400">Reason: {a.reject_reason}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </AdminSubSection>
  );
}

function ApplicationCard({ app, booked }: { app: Application; booked: Set<string> }) {
  const summerMonths = app.summer_league_year ? summerLeagueMonthKeys(app.summer_league_year) : [];
  const summerClash = summerMonths.some((m) => booked.has(m));
  const clashes = [...app.months, ...summerMonths].filter((m) => booked.has(m));
  const promo = formatPromoDescription(app.promo_description, app.promo_code);

  return (
    <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <div className="flex flex-wrap items-start gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded blob of unknown size */}
        <img src={app.logo_url} alt={`${app.business_name} logo`} className="h-16 max-w-40 rounded bg-zinc-950 object-contain p-1" />
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold text-white">{app.business_name}</h3>
          {app.website && (
            <a href={app.website} target="_blank" rel="noopener noreferrer" className="break-all text-sm text-indigo-400 hover:text-indigo-300">
              {app.website}
            </a>
          )}
          <p className="text-xs text-zinc-500">Applied {new Date(app.created_at).toLocaleString()}</p>
        </div>
      </div>

      <p className="whitespace-pre-wrap text-sm text-zinc-300">{app.business_description}</p>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Item label="Contact">
          <SponsorContactLines name={app.contact_name} email={app.contact_email} discord={app.contact_discord} />
        </Item>
        {app.summer_league_year && (
          <Item label="Summer League">
            <span className={summerClash ? "text-red-400" : ""}>
              {app.summer_league_year} (May–August){summerClash && " (booked)"}
            </span>
            <span className="text-zinc-500">
              {" "}
              · ${app.monthly_amount}/month, ${app.monthly_amount * summerMonths.length} total
            </span>
          </Item>
        )}
        {app.months.length > 0 && (
          <Item label="Months">
            {app.months.map((m) => (
              <span key={m} className={`mr-2 ${booked.has(m) ? "text-red-400" : ""}`}>
                {monthLabel(m)}
                {booked.has(m) && " (booked)"}
              </span>
            ))}
            <span className="text-zinc-500">
              · ${app.monthly_amount}/month, ${app.monthly_amount * app.months.length} total
            </span>
          </Item>
        )}
        {app.tournament_name && <Item label="Tournament name">{app.tournament_name}</Item>}
        {app.brand_color && (
          <Item label="Brand color">
            <span className="mr-2 inline-block h-3 w-3 rounded-sm align-middle" style={{ background: app.brand_color }} />
            <span className="font-mono">{app.brand_color}</span>
          </Item>
        )}
        {app.promo_code && (
          <Item label="Promo">
            <span className="font-mono">{app.promo_code}</span>
            {promo && <> · {promo}</>}
          </Item>
        )}
      </dl>

      {app.notes && (
        <div className="text-sm">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Notes</p>
          <p className="whitespace-pre-wrap text-zinc-300">{app.notes}</p>
        </div>
      )}

      {app.banner_url && (
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-zinc-500">Banner</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded blob of unknown size */}
          <img src={app.banner_url} alt={`${app.business_name} banner`} className="aspect-video w-full max-w-md rounded object-cover" />
        </div>
      )}

      <ApplicationReviewButtons applicationId={app.id} blocked={clashes.length > 0} />
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className="text-zinc-300">{children}</dd>
    </div>
  );
}
