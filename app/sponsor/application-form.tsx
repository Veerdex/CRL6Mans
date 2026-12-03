"use client";

import { useState, useTransition, type ReactNode } from "react";
import { submitSponsorApplication } from "./actions";
import { formatPromoDescription } from "@/app/lib/sponsor-promo";
import {
  SPONSOR_MAX_MONTHLY,
  SPONSOR_MAX_MONTHS_PER_APPLICATION,
  SPONSOR_MIN_MONTHLY,
  SUMMER_LEAGUE_MONTHS,
} from "@/app/lib/sponsor-months";

type MonthOption = { key: string; label: string; booked: boolean };
type SummerOption = { year: number; booked: boolean };

const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none";

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    // A floated legend sits inside the box; by default it straddles the top
    // border, which the opaque background cuts in half.
    <fieldset className="relative z-10 space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5 [&>legend+*]:clear-both">
      <legend className="float-left w-full text-sm font-semibold text-white">
        {n}. {title}
      </legend>
      {children}
    </fieldset>
  );
}

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-zinc-300">
        {label}
        {required && <span className="text-orange-400"> *</span>}
      </span>
      {children}
      {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function SponsorApplicationForm({ months, summer }: { months: MonthOption[]; summer: SummerOption }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [summerPicked, setSummerPicked] = useState(false);
  const [amount, setAmount] = useState(String(SPONSOR_MIN_MONTHLY));
  const totalMonths = picked.length + (summerPicked ? SUMMER_LEAGUE_MONTHS.length : 0);
  const amountValue = Number(amount);
  const amountOk = Number.isInteger(amountValue) && amountValue >= SPONSOR_MIN_MONTHLY && amountValue <= SPONSOR_MAX_MONTHLY;
  const [brandColor, setBrandColor] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [promoDescription, setPromoDescription] = useState("");
  const promoPreview = formatPromoDescription(promoDescription.trim(), promoCode.trim() || "YOURCODE");
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);

  // Advice only: an admin crops whatever arrives, so an off-shape banner still submits.
  const checkBannerShape = (file: File | undefined) => {
    setBannerWarning(null);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth / img.naturalHeight;
      if (ratio < 1.5 || ratio > 2.1)
        setBannerWarning(`This image is ${img.naturalWidth}×${img.naturalHeight}. A 16:9 image (such as 1920×1080) will crop better.`);
      else if (img.naturalWidth < 1280)
        setBannerWarning(`This image is only ${img.naturalWidth} pixels wide, so it may look blurry. 1920×1080 is ideal.`);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  if (done) {
    return (
      <div className="relative z-10 rounded-xl border border-emerald-800 bg-emerald-950 p-6 text-emerald-200">
        <p className="font-semibold text-white">Application received. Thank you!</p>
        <p className="mt-2 text-sm">
          We&apos;ll review it and reply to the email you gave us. Nothing is booked or charged until we approve it and send
          an invoice.
        </p>
      </div>
    );
  }

  const toggle = (key: string) =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= SPONSOR_MAX_MONTHS_PER_APPLICATION ? p : [...p, key]));

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (picked.length === 0 && !summerPicked) {
          setError("Pick at least one month or the Summer League.");
          return;
        }
        setError(null);
        startTransition(async () => {
          const res = await submitSponsorApplication(form);
          if (res.ok) setDone(true);
          else setError(res.message);
        });
      }}
    >
      <Section n={1} title="Business">
        <Field label="Business name" required>
          <input name="business_name" required maxLength={100} className={input} />
        </Field>
        <Field label="Website">
          <input name="website" maxLength={300} placeholder="https://example.com" className={input} />
        </Field>
        <Field label="About your business" required hint="What you do, and why you'd like to reach college Rocket League players.">
          <textarea name="business_description" required maxLength={1000} rows={4} className={input} />
        </Field>
      </Section>

      <Section n={2} title="Contact">
        <Field label="Your name" required>
          <input name="contact_name" required maxLength={100} autoComplete="name" className={input} />
        </Field>
        <Field label="Email" required hint="We reply here and send invoices here.">
          <input name="contact_email" type="email" required maxLength={200} autoComplete="email" className={input} />
        </Field>
        <Field label="Discord username">
          <input name="contact_discord" maxLength={40} className={input} />
        </Field>
      </Section>

      <Section n={3} title="Promo code (optional)">
        <p className="text-sm text-zinc-400">
          Offer players a discount. It&apos;s shown on your Sponsors page card with a one-click copy button.
        </p>
        <Field label="Code" hint="Letters, numbers, dashes and underscores.">
          <input
            name="promo_code"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            maxLength={40}
            pattern="[A-Za-z0-9_\-]+"
            title="Letters, numbers, dashes and underscores only"
            placeholder="CRLWEST15"
            className={`${input} font-mono`}
          />
        </Field>
        <Field
          label="Promo message"
          required={!!promoCode.trim()}
          hint="Write {PROMO} where the code should go; it is replaced with your code wherever the message is shown."
        >
          <input
            name="promo_description"
            value={promoDescription}
            onChange={(e) => setPromoDescription(e.target.value)}
            maxLength={200}
            required={!!promoCode.trim()}
            pattern={String.raw`.*\{PROMO\}.*`}
            title="Include {PROMO} where the code should appear"
            placeholder="Use {PROMO} for 15% off your first order"
            className={input}
          />
        </Field>
        {promoPreview && promoDescription.includes("{PROMO}") && (
          <p className="text-sm text-zinc-400">
            Players will see: <span className="text-amber-300">{promoPreview}</span>
          </p>
        )}
      </Section>

      <Section n={4} title="Assets">
        <Field label="Logo" required hint="Any shape: it is shown as it is, never cropped. A PNG with a transparent background looks best on our dark pages. At least 200 pixels tall; PNG, JPG or WebP, up to 2 MB.">
          <input name="logo" type="file" required accept="image/png,image/jpeg,image/webp" className="block text-sm text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-zinc-200" />
        </Field>
        <Field
          label="Banner"
          hint="Optional background for your tournament's card and page. 16:9, ideally 1920×1080. Keep text and logos near the center, since the edges are cropped on wide cards. PNG, JPG or WebP, up to 2 MB."
        >
          <input
            name="banner"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => checkBannerShape(e.target.files?.[0])}
            className="block text-sm text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-zinc-200"
          />
          {bannerWarning && <span className="block text-xs text-amber-400">{bannerWarning}</span>}
        </Field>
        {/* A color input can't be empty, so the value lives in a text field that starts
            blank and the swatch only fills it in. */}
        <div className="space-y-1.5">
          <label htmlFor="brand_color" className="text-sm text-zinc-300">Brand color</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick a brand color"
              value={brandColor || "#888888"}
              onChange={(e) => setBrandColor(e.target.value)}
              className="h-9 w-12 shrink-0 cursor-pointer rounded border border-zinc-700 bg-zinc-950"
            />
            <input
              id="brand_color"
              name="brand_color"
              value={brandColor}
              onChange={(e) => setBrandColor(e.target.value.trim().slice(0, 7))}
              placeholder="#3366ff"
              pattern="#[0-9a-fA-F]{6}"
              title="A hex color such as #3366ff"
              className={`${input} max-w-36 font-mono`}
            />
            {brandColor && (
              <button type="button" onClick={() => setBrandColor("")} className="text-sm text-zinc-400 hover:text-white">
                Clear
              </button>
            )}
          </div>
          <span className="block text-xs text-zinc-500">Optional. Leave blank if you don&apos;t have one.</span>
        </div>
      </Section>

      <Section n={5} title="Tournament">
        <label
          className={`flex items-start gap-3 rounded-lg border px-3 py-3 text-sm ${
            summer.booked
              ? "cursor-not-allowed border-zinc-800 text-zinc-600"
              : summerPicked
                ? "cursor-pointer border-orange-500 bg-orange-950 text-white"
                : "cursor-pointer border-zinc-700 text-zinc-300 hover:border-zinc-500"
          }`}
        >
          <input
            type="checkbox"
            name="summer_league"
            disabled={summer.booked}
            checked={summerPicked}
            onChange={(e) => setSummerPicked(e.target.checked)}
            className="mt-0.5 accent-orange-500"
          />
          <span>
            <span className="font-semibold">Summer League {summer.year}</span> · May–August
            <span className="block text-xs text-zinc-500">
              {summer.booked
                ? "Already sponsored."
                : `The whole season: your amount per month for each of its ${SUMMER_LEAGUE_MONTHS.length} months goes into its prize pool.`}
            </span>
          </span>
        </label>
        <div className="space-y-2">
          <p className="text-sm text-zinc-300">
            Monthly tournaments{!summerPicked && <span className="text-orange-400"> *</span>}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {months.map((m) => {
              const on = picked.includes(m.key);
              return (
                <label
                  key={m.key}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                    m.booked
                      ? "cursor-not-allowed border-zinc-800 text-zinc-600"
                      : on
                        ? "cursor-pointer border-indigo-500 bg-indigo-950 text-white"
                        : "cursor-pointer border-zinc-700 text-zinc-300 hover:border-zinc-500"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="months"
                    value={m.key}
                    disabled={m.booked}
                    checked={on}
                    onChange={() => toggle(m.key)}
                    className="accent-indigo-500"
                  />
                  <span>
                    {m.label}
                    {m.booked && <span className="block text-xs">Booked</span>}
                  </span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-zinc-500">
            Up to {SPONSOR_MAX_MONTHS_PER_APPLICATION} months per application. Optional if you picked the Summer League.
          </p>
        </div>
        {totalMonths > 0 && (
        <Field
          label="Prize pool per month"
          required
          hint={`At least $${SPONSOR_MIN_MONTHLY}. All of it goes into the prize pool of each month you sponsor.`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative max-w-36">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-zinc-500">$</span>
              <input
                type="number"
                name="monthly_amount"
                required
                min={SPONSOR_MIN_MONTHLY}
                max={SPONSOR_MAX_MONTHLY}
                step={1}
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`${input} pl-7`}
              />
            </div>
            {amountOk && (
              <span className="text-sm text-zinc-400">
                {totalMonths} {totalMonths === 1 ? "month" : "months"} · <span className="text-white">${amountValue * totalMonths}</span>{" "}
                total
              </span>
            )}
          </div>
        </Field>
        )}
        <Field label="Tournament name" hint="Optional. Leave blank and we'll name it after your business.">
          <input name="tournament_name" maxLength={80} placeholder="e.g. Acme Cup" className={input} />
        </Field>
        <Field label="Anything else we should know?">
          <textarea name="notes" maxLength={1000} rows={3} className={input} />
        </Field>
      </Section>

      <Section n={6} title="Agreement">
        <label className="flex items-start gap-3 text-sm text-zinc-300">
          <input type="checkbox" name="agree" required className="mt-1 accent-indigo-500" />
          <span>
            I have read and accept the{" "}
            <a href="/sponsor/terms" target="_blank" rel="noopener noreferrer" className="text-indigo-400 hover:text-indigo-300 underline">
              Sponsorship Terms
            </a>
            , and I confirm I have the right to use the logo and images I&apos;m submitting.
          </span>
        </label>
      </Section>

      {/* Honeypot: off-screen for people, filled in by form bots. */}
      <input name="company_fax" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />

      {error && <p className="relative z-10 text-sm text-red-400">{error}</p>}

      <button
        type="submit"
        disabled={pending}
        className="relative z-10 w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-on-accent hover:bg-indigo-500 disabled:opacity-50"
      >
        {pending ? "Submitting…" : "Submit application"}
      </button>
    </form>
  );
}
