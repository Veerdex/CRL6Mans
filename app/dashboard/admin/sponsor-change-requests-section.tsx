import { cookies } from "next/headers";
import { decrypt } from "@/app/lib/session";
import { isDirectorVerified } from "@/app/lib/players";
import { supabaseAdmin } from "@/app/lib/supabase";
import { readSponsorChanges } from "@/app/lib/sponsor-change-request";
import { sponsorDetails } from "@/app/lib/sponsor-change-server";
import { SponsorChangeTable } from "@/app/lib/sponsor-change-display";
import { AdminSubSection } from "./admin-sub-section";
import { ChangeRequestReviewButtons } from "./sponsor-change-review";

const RECENT_REVIEWED = 20;

type RequestRow = {
  id: string;
  sponsor_id: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  changes: unknown;
  note: string | null;
  reject_reason: string | null;
  reviewed_at: string | null;
  created_at: string;
};

const COLUMNS = "id, sponsor_id, status, changes, note, reject_reason, reviewed_at, created_at";

const STATUS_STYLE: Record<RequestRow["status"], [string, string]> = {
  pending: ["Waiting", "text-amber-400"],
  approved: ["Approved", "text-emerald-400"],
  rejected: ["Rejected", "text-red-400"],
  withdrawn: ["Withdrawn", "text-zinc-500"],
};

export async function SponsorChangeRequestsSection() {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId || !(await isDirectorVerified(session.userId))) return null;

  const [{ data: pending }, { data: reviewed }, { data: sponsors }] = await Promise.all([
    supabaseAdmin.from("sponsor_change_requests").select(COLUMNS).eq("status", "pending").order("created_at"),
    supabaseAdmin
      .from("sponsor_change_requests")
      .select(COLUMNS)
      .neq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(RECENT_REVIEWED),
    supabaseAdmin.from("sponsors").select("id, name"),
  ]);
  const nameById = new Map((sponsors ?? []).map((s) => [s.id as string, s.name as string]));
  const pendingRows = (pending ?? []) as RequestRow[];
  const reviewedRows = (reviewed ?? []) as RequestRow[];

  return (
    <AdminSubSection
      sectionId="sponsors"
      tabId="change-requests"
      title="Change Requests"
      notification={pendingRows.length || undefined}
      description="Sponsors can ask to change the details they gave on their application: business name, website, logo, banner, promo code and message, and their contact details. A request lists only what they changed. Approving one applies it straight away; rejecting one deletes any images it uploaded, and the sponsor sees your reason on their sponsor page."
    >
      <div className="space-y-6">
        {pendingRows.length === 0 ? (
          <p className="text-sm text-zinc-500">No change requests waiting.</p>
        ) : (
          pendingRows.map((r) => <PendingRequest key={r.id} row={r} name={nameById.get(r.sponsor_id) ?? "Removed sponsor"} />)
        )}

        {reviewedRows.length > 0 && (
          <details className="rounded-xl border border-zinc-800">
            <summary className="cursor-pointer px-4 py-3 text-sm text-zinc-300">Recent requests ({reviewedRows.length})</summary>
            <ul className="divide-y divide-zinc-800 border-t border-zinc-800">
              {reviewedRows.map((r) => {
                const [label, style] = STATUS_STYLE[r.status];
                return (
                  <li key={r.id} className="space-y-2 px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-medium text-white">{nameById.get(r.sponsor_id) ?? "Removed sponsor"}</span>
                      <span className={style}>{label}</span>
                      <span className="text-zinc-500">{new Date(r.reviewed_at ?? r.created_at).toLocaleDateString()}</span>
                    </div>
                    <SponsorChangeTable changes={readSponsorChanges(r.changes)} />
                    {r.reject_reason && <p className="text-zinc-400">Reason: {r.reject_reason}</p>}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    </AdminSubSection>
  );
}

async function PendingRequest({ row, name }: { row: RequestRow; name: string }) {
  const details = await sponsorDetails(row.sponsor_id);
  return (
    <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <div>
        <h3 className="text-lg font-semibold text-white">{name}</h3>
        <p className="text-xs text-zinc-500">Requested {new Date(row.created_at).toLocaleString()}</p>
      </div>
      <SponsorChangeTable changes={readSponsorChanges(row.changes)} current={details?.values} />
      {row.note && (
        <div className="text-sm">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Note from the sponsor</p>
          <p className="whitespace-pre-wrap text-zinc-300">{row.note}</p>
        </div>
      )}
      <ChangeRequestReviewButtons requestId={row.id} />
    </div>
  );
}
