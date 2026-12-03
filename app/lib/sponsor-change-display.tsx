import { SPONSOR_CHANGE_FIELDS, SPONSOR_IMAGE_FIELDS, type SponsorChangeField, type SponsorChanges } from "./sponsor-change-request";

// Drawn the same way for staff reviewing a request and for the sponsor who sent it.

function Value({ field, value }: { field: SponsorChangeField; value: string | null | undefined }) {
  if (value === null || value === undefined || value === "") return <span className="italic text-zinc-500">None</span>;
  if (SPONSOR_IMAGE_FIELDS.includes(field))
    return (
      <a href={value} target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded blob of unknown size */}
        <img src={value} alt="" className="h-16 max-w-48 rounded bg-zinc-950 object-contain p-1" />
      </a>
    );
  return <span className={`break-all ${field === "promo_code" ? "font-mono" : ""}`}>{value}</span>;
}

export function SponsorChangeTable({ changes, current }: { changes: SponsorChanges; current?: Partial<Record<SponsorChangeField, string | null>> }) {
  const fields = (Object.keys(SPONSOR_CHANGE_FIELDS) as SponsorChangeField[]).filter((f) => f in changes);
  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-800">
      <table className="w-full text-sm">
        <thead className="bg-zinc-900 text-left text-xs uppercase tracking-wide text-zinc-500">
          <tr>
            <th className="px-3 py-2 font-medium">Detail</th>
            {current && <th className="px-3 py-2 font-medium">Now</th>}
            <th className="px-3 py-2 font-medium">Requested</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {fields.map((f) => (
            <tr key={f} className="align-top">
              <td className="px-3 py-2 text-zinc-400">{SPONSOR_CHANGE_FIELDS[f]}</td>
              {current && (
                <td className="px-3 py-2 text-zinc-300">
                  <Value field={f} value={current[f]} />
                </td>
              )}
              <td className="px-3 py-2 text-white">
                <Value field={f} value={changes[f]} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
