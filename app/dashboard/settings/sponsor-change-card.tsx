"use client";

import { useState, useTransition, type ReactNode } from "react";
import { submitSponsorChangeRequest, withdrawSponsorChangeRequest } from "./sponsor-change-actions";
import { formatPromoDescription } from "@/app/lib/sponsor-promo";
import type { SponsorChangeField } from "@/app/lib/sponsor-change-request";

export type SponsorChangeCardRequest = {
  status: "pending" | "approved" | "rejected" | "withdrawn";
  rejectReason: string | null;
  when: string;
  table: ReactNode;
};

const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-zinc-300">{label}</span>
      {children}
      {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function SponsorChangeCard({
  values,
  hasContact,
  latest,
}: {
  values: Record<SponsorChangeField, string | null>;
  hasContact: boolean;
  latest: SponsorChangeCardRequest | null;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  const [promoCode, setPromoCode] = useState(values.promo_code ?? "");
  const [promoDescription, setPromoDescription] = useState(values.promo_description ?? "");
  const waiting = latest?.status === "pending";
  const promoPreview = formatPromoDescription(promoDescription.trim(), promoCode.trim() || "YOURCODE");

  const submit = (form: FormData) => {
    setError(null);
    startTransition(async () => {
      const res = await submitSponsorChangeRequest(form);
      if (res.ok) {
        setOpen(false);
        setSent(true);
      } else setError(res.error);
    });
  };

  const withdraw = () => {
    setError(null);
    startTransition(async () => {
      const res = await withdrawSponsorChangeRequest();
      if (!res.ok) setError(res.error);
      else setSent(false);
    });
  };

  return (
    <div className="mb-4 space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <div>
        <h2 className="text-sm font-semibold text-white">Your sponsorship</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Ask league staff to change the details you gave when you applied. They review each request before it goes live.
        </p>
      </div>

      {latest && (
        <div className="space-y-2">
          <p className="text-sm">
            {latest.status === "pending" && <span className="text-amber-400">Your request from {latest.when} is waiting for review.</span>}
            {latest.status === "approved" && <span className="text-emerald-400">Your request from {latest.when} was approved.</span>}
            {latest.status === "rejected" && <span className="text-red-400">Your request from {latest.when} wasn&apos;t approved.</span>}
            {latest.status === "withdrawn" && <span className="text-zinc-400">You withdrew your request from {latest.when}.</span>}
          </p>
          {latest.status === "rejected" && latest.rejectReason && <p className="text-sm text-zinc-300">Reason: {latest.rejectReason}</p>}
          {latest.status !== "withdrawn" && latest.table}
          {waiting && (
            <button
              type="button"
              disabled={pending}
              onClick={withdraw}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:border-zinc-500 hover:text-white disabled:opacity-50"
            >
              {pending ? "Withdrawing…" : "Withdraw request"}
            </button>
          )}
        </div>
      )}

      {sent && !waiting && <p className="text-sm text-emerald-400">Request sent. Staff will review it soon.</p>}

      {!waiting && !open && (
        <button
          type="button"
          onClick={() => {
            setSent(false);
            setOpen(true);
          }}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-indigo-500"
        >
          Request a change
        </button>
      )}

      {!waiting && open && (
        <form action={submit} className="space-y-4">
          <Field label="Business name">
            <input name="name" required maxLength={100} defaultValue={values.name ?? ""} className={input} />
          </Field>
          <Field label="Website" hint="Where your logo links to. Leave blank for none.">
            <input name="website" maxLength={300} defaultValue={values.website ?? ""} placeholder="https://" className={input} />
          </Field>

          <Field label="New logo" hint="PNG, JPG or WebP, up to 2 MB. Leave empty to keep your current logo.">
            <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" className="block text-sm text-zinc-400" />
          </Field>
          <Field label="New banner" hint="PNG, JPG or WebP, up to 2 MB. 16:9 (such as 1920×1080) works best. Leave empty to keep your current banner.">
            <input name="banner" type="file" accept="image/png,image/jpeg,image/webp" className="block text-sm text-zinc-400" />
          </Field>
          {values.banner_url && (
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input type="checkbox" name="remove_banner" />
              Remove my banner
            </label>
          )}

          <Field label="Promo code" hint="Letters, numbers, dashes and underscores. Leave blank for none.">
            <input name="promo_code" maxLength={40} value={promoCode} onChange={(e) => setPromoCode(e.target.value)} className={input} />
          </Field>
          {promoCode.trim() && (
            <Field label="Promo message" hint="Write {PROMO} where the code should go.">
              <input
                name="promo_description"
                maxLength={200}
                value={promoDescription}
                onChange={(e) => setPromoDescription(e.target.value)}
                placeholder="Use code {PROMO} for 10% off"
                className={input}
              />
              {promoPreview && <span className="block text-xs text-zinc-400">Players see: {promoPreview}</span>}
            </Field>
          )}

          {hasContact && (
            <>
              <Field label="Contact name">
                <input name="contact_name" required maxLength={100} defaultValue={values.contact_name ?? ""} className={input} />
              </Field>
              <Field label="Contact email" hint="Where staff reach you about your sponsorship.">
                <input name="contact_email" type="email" required maxLength={200} defaultValue={values.contact_email ?? ""} className={input} />
              </Field>
              <Field label="Contact Discord" hint="Optional.">
                <input name="contact_discord" maxLength={40} defaultValue={values.contact_discord ?? ""} className={input} />
              </Field>
            </>
          )}

          <Field label="Note to staff" hint="Optional. Anything staff should know about this change.">
            <textarea name="note" maxLength={1000} rows={2} className={input} />
          </Field>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-indigo-500 disabled:opacity-50"
            >
              {pending ? "Sending…" : "Send request"}
            </button>
            <button type="button" disabled={pending} onClick={() => setOpen(false)} className="rounded-lg px-4 py-2 text-sm text-zinc-400 hover:text-white">
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
