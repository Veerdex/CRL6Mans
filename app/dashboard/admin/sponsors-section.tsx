"use client";

import { useState, useTransition } from "react";
import { upload } from "@vercel/blob/client";
import type { Sponsor, SponsorLink, TabPlacement, TabSponsors } from "./sponsor-actions";
import { monthLabel } from "@/app/lib/sponsor-months";
import { SponsorContactLines } from "./sponsor-contact";
import type { Design } from "./design-actions";
import {
  createSponsor,
  updateSponsorMaxUses,
  updateSponsorDetails,
  updateContentCrop,
  toggleSponsorStatus,
  deleteSponsor,
  removeSponsorMember,
  updateTabPlacement,
  updateSeasonSponsor,
  setNavTabOverride,
  setTabSponsor,
  setAllTabSponsors,
  emailSponsorManageLink,
  replaceSponsorManageLink,
} from "./sponsor-actions";
import { savePatreonUrl } from "./league-actions";
import { MediaCropModal } from "./media-crop-modal";
import type { CropKind } from "@/app/lib/media-crop";
import { SponsorLogo } from "@/app/lib/sponsor-logo";
import { NAV_TAB_OPTIONS, type NavTabOverrides, type NavTabVisibility } from "@/app/lib/nav-tabs";
import type { Theme } from "./theme-actions";

function PatreonLinkCard({ patreonUrl }: { patreonUrl: string | null }) {
  const [isPending, startTransition] = useTransition();
  const [urlInput, setUrlInput] = useState(patreonUrl ?? "");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const handleSave = () => startTransition(async () => {
    const result = await savePatreonUrl(urlInput);
    setMessage({ text: result.message, ok: result.ok });
  });

  return (
    <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
      <div>
        <p className="text-sm font-medium text-white">Patreon Link</p>
        <p className="text-xs text-zinc-500 mt-0.5">
          Powers the &quot;Become a Patron&quot; button on the public Support Us page. A general league setting, not tied to any one sponsor. Leave blank to hide the button.
        </p>
      </div>
      <input
        type="url"
        value={urlInput}
        onChange={e => setUrlInput(e.target.value)}
        placeholder="https://patreon.com/your-page"
        className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-indigo-500"
      />
      <div className="flex items-center gap-3">
        <button
          onClick={handleSave}
          disabled={isPending || urlInput === (patreonUrl ?? "")}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
        >
          Save Patreon Link
        </button>
        {message && (
          <span className={`text-xs ${message.ok ? "text-emerald-400" : "text-red-400"}`}>{message.text}</span>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: "active" | "disabled" }) {
  return status === "active" ? (
    <span className="text-[11px] font-semibold px-2 py-0.5 rounded border text-emerald-400 bg-emerald-950/40 border-emerald-800/60">
      Active
    </span>
  ) : (
    <span className="text-[11px] font-semibold px-2 py-0.5 rounded border text-zinc-400 bg-zinc-800 border-zinc-700">
      Disabled
    </span>
  );
}

function LinksEditor({ links, onChange }: { links: SponsorLink[]; onChange: (links: SponsorLink[]) => void }) {
  function updateLink(i: number, field: "label" | "url", value: string) {
    onChange(links.map((l, idx) => (idx === i ? { ...l, [field]: value } : l)));
  }
  function removeLink(i: number) {
    onChange(links.filter((_, idx) => idx !== i));
  }
  function addLink() {
    onChange([...links, { label: "", url: "" }]);
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs text-zinc-500">Links</span>
      {links.map((l, i) => (
        <div key={i} className="flex gap-2">
          <input
            value={l.label}
            onChange={(e) => updateLink(i, "label", e.target.value)}
            placeholder="Label"
            className="w-28 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
          />
          <input
            value={l.url}
            onChange={(e) => updateLink(i, "url", e.target.value)}
            placeholder="https://..."
            className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
          />
          <button onClick={() => removeLink(i)} className="text-xs text-red-500 hover:text-red-400 transition-colors">
            Remove
          </button>
        </div>
      ))}
      <button onClick={addLink} className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors">
        + Add link
      </button>
    </div>
  );
}

type ContentKind = "video" | "topNav" | "sideNav" | "background" | "theme" | "link";
type ContentItem = {
  kind: ContentKind | "";
  url: string;
  themeId?: string;
};

const ALL_CONTENT_KINDS: ContentKind[] = ["video", "topNav", "sideNav", "background", "theme", "link"];
const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
  video: "Video",
  topNav: "Top nav image",
  sideNav: "Side nav image",
  background: "Tournament card background",
  theme: "Theme",
  link: "Click-through link",
};

function SponsorPreview({
  name,
  logoUrl,
  promoCode,
  links,
}: {
  name: string;
  logoUrl: string;
  promoCode: string;
  links: SponsorLink[];
}) {
  return (
    <div className="border border-zinc-800 rounded-xl p-4 bg-zinc-950 space-y-2">
      <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">Preview</p>
      <div className="flex items-center gap-3">
        {logoUrl ? (
          <img src={logoUrl} alt="" className="w-10 h-10 rounded-lg object-cover border border-zinc-800" />
        ) : (
          <div className="w-10 h-10 rounded-lg bg-zinc-800" />
        )}
        <div className="flex-1">
          <p className="text-sm font-semibold text-white">{name || "Sponsor name"}</p>
        </div>
      </div>
      {links.filter((l) => l.label && l.url).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links
            .filter((l) => l.label && l.url)
            .map((l, i) => (
              <span key={i} className="text-xs text-indigo-400">
                {l.label}
              </span>
            ))}
        </div>
      )}
      {promoCode && (
        <p className="text-xs text-zinc-400 font-mono">
          Code: <span className="text-white">{promoCode}</span>
        </p>
      )}
    </div>
  );
}

function SponsorManageLink({ sponsor }: { sponsor: Sponsor }) {
  const [isPending, startTransition] = useTransition();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const url = sponsor.manage_url;
  if (!url) return null;

  const run = (action: () => Promise<{ ok?: boolean; error?: string }>, done: string) => {
    setMessage(null);
    startTransition(async () => {
      const res = await action();
      setMessage(res.error ? { text: res.error, ok: false } : { text: done, ok: true });
    });
  };

  return (
    <div className="space-y-2 rounded-lg border border-zinc-800 px-3 py-2">
      <div>
        <p className="text-xs font-medium text-white">Sponsor page</p>
        <p className="text-xs text-zinc-500">
          The sponsor&apos;s private link for seeing their details and requesting changes. No login needed, so anyone with it can send requests. Replace it if it leaks.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          value={url}
          className="flex-1 min-w-[200px] bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-zinc-400 font-mono"
        />
        <button
          onClick={() => navigator.clipboard.writeText(url).then(() => setMessage({ text: "Copied.", ok: true }))}
          className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors"
        >
          Copy
        </button>
        {sponsor.application && (
          <button
            disabled={isPending}
            onClick={() => run(() => emailSponsorManageLink(sponsor.id), `Emailed to ${sponsor.application!.contact_email}.`)}
            className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 transition-colors"
          >
            Email to sponsor
          </button>
        )}
        {confirmReplace ? (
          <>
            <button
              disabled={isPending}
              onClick={() => {
                setConfirmReplace(false);
                run(() => replaceSponsorManageLink(sponsor.id), "Replaced. The old link no longer works; send the sponsor the new one.");
              }}
              className="text-xs px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-500 disabled:opacity-40"
            >
              Replace link
            </button>
            <button onClick={() => setConfirmReplace(false)} className="text-xs text-zinc-400 hover:text-white">
              Cancel
            </button>
          </>
        ) : (
          <button onClick={() => setConfirmReplace(true)} className="text-xs text-zinc-500 hover:text-zinc-300">
            New link
          </button>
        )}
      </div>
      {message && <p className={`text-xs ${message.ok ? "text-emerald-400" : "text-red-400"}`}>{message.text}</p>}
    </div>
  );
}

function SponsorApplicationInfo({ sponsor }: { sponsor: Sponsor }) {
  const app = sponsor.application;
  return (
    <div className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
      {app && <SponsorContactLines name={app.contact_name} email={app.contact_email} discord={app.contact_discord} />}
      {sponsor.bookings.length > 0 && (
        <p>
          <span className="text-zinc-500">Shown to players: </span>
          {sponsor.shownNow ? (
            <span className="text-emerald-400">Yes, during this paid month</span>
          ) : sponsor.status === "active" ? (
            <span className="text-amber-400">Not now. It appears automatically during a paid month.</span>
          ) : (
            <span className="text-zinc-300">No, switched off</span>
          )}
        </p>
      )}
      {sponsor.bookings.length > 0 && (
        <p>
          <span className="text-zinc-500">Booked: </span>
          {sponsor.bookings.map((b, i) => (
            <span key={b.month}>
              {i > 0 && ", "}
              <span className="text-zinc-200">{monthLabel(b.month)}</span>{" "}
              <span className={b.paid ? "text-emerald-400" : "text-amber-400"}>({b.paid ? "paid" : "unpaid"})</span>
            </span>
          ))}
        </p>
      )}
      {app?.tournament_name && (
        <p>
          <span className="text-zinc-500">Asked for tournament name: </span>
          <span className="text-zinc-200">{app.tournament_name}</span>
        </p>
      )}
      {app?.brand_color && (
        <p>
          <span className="text-zinc-500">Brand color: </span>
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: app.brand_color }} />
          <span className="font-mono text-zinc-200">{app.brand_color}</span>
        </p>
      )}
      {app?.reviewed_at && <p className="text-zinc-500">Approved from an application on {new Date(app.reviewed_at).toLocaleDateString()}</p>}
    </div>
  );
}

function SponsorCard({ sponsor, themes }: { sponsor: Sponsor; themes: Theme[] }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [promoCopied, setPromoCopied] = useState(false);
  const [maxUsesInput, setMaxUsesInput] = useState(String(sponsor.max_uses));
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [logoUrl, setLogoUrl] = useState(sponsor.logo_url ?? "");
  const [contentItems, setContentItems] = useState<ContentItem[]>(() => {
    const items: ContentItem[] = [];
    if (sponsor.video_url) items.push({ kind: "video", url: sponsor.video_url });
    if (sponsor.top_nav_image_url) items.push({ kind: "topNav", url: sponsor.top_nav_image_url });
    if (sponsor.side_nav_image_url) items.push({ kind: "sideNav", url: sponsor.side_nav_image_url });
    if (sponsor.background_image_url) items.push({ kind: "background", url: sponsor.background_image_url });
    if (sponsor.click_url) items.push({ kind: "link", url: sponsor.click_url });
    if (sponsor.theme_id) {
      items.push({ kind: "theme", url: "", themeId: sponsor.theme_id });
    }
    return items;
  });
  const [links, setLinks] = useState<SponsorLink[]>(sponsor.links);
  const [promoCode, setPromoCode] = useState(sponsor.promo_code ?? "");
  const [phrase, setPhrase] = useState(sponsor.phrase ?? "");
  const [overview, setOverview] = useState(sponsor.overview ?? "");
  const [promoDescription, setPromoDescription] = useState(sponsor.promo_description ?? "");
  const [uploading, setUploading] = useState<"logo" | ContentKind | null>(null);
  const [cropModalKind, setCropModalKind] = useState<CropKind | null>(null);

  const inviteUrl =
    typeof window !== "undefined" ? `${window.location.origin}/sponsor/join/${sponsor.invite_token}` : "";

  function urlForKind(kind: ContentKind, items: ContentItem[] = contentItems): string {
    return items.find((c) => c.kind === kind)?.url ?? "";
  }
  function themeItem(items: ContentItem[] = contentItems) {
    return items.find((c) => c.kind === "theme");
  }
  function themeFields(items: ContentItem[] = contentItems) {
    const t = themeItem(items);
    return { themeId: t?.themeId || null };
  }

  const hasDetailsChanges =
    logoUrl !== (sponsor.logo_url ?? "") ||
    urlForKind("video") !== (sponsor.video_url ?? "") ||
    urlForKind("topNav") !== (sponsor.top_nav_image_url ?? "") ||
    urlForKind("sideNav") !== (sponsor.side_nav_image_url ?? "") ||
    urlForKind("background") !== (sponsor.background_image_url ?? "") ||
    urlForKind("link") !== (sponsor.click_url ?? "") ||
    promoCode !== (sponsor.promo_code ?? "") ||
    phrase !== (sponsor.phrase ?? "") ||
    overview !== (sponsor.overview ?? "") ||
    promoDescription !== (sponsor.promo_description ?? "") ||
    (themeItem()?.themeId || null) !== (sponsor.theme_id ?? null) ||
    JSON.stringify(links) !== JSON.stringify(sponsor.links);

  function handleCopy() {
    navigator.clipboard.writeText(inviteUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleCopyPromo() {
    if (!promoCode) return;
    navigator.clipboard.writeText(promoCode).then(() => {
      setPromoCopied(true);
      setTimeout(() => setPromoCopied(false), 2000);
    });
  }

  function handleSaveMaxUses() {
    setError(null);
    const parsed = Number(maxUsesInput);
    startTransition(async () => {
      const res = await updateSponsorMaxUses(sponsor.id, parsed);
      if (res.error) setError(res.error);
    });
  }

  function handleSaveDetails() {
    setError(null);
    startTransition(async () => {
      const res = await updateSponsorDetails(sponsor.id, {
        logoUrl,
        videoUrl: urlForKind("video"),
        topNavImageUrl: urlForKind("topNav"),
        sideNavImageUrl: urlForKind("sideNav"),
        backgroundImageUrl: urlForKind("background"),
        clickUrl: urlForKind("link"),
        links,
        promoCode,
        phrase,
        overview,
        promoDescription,
        ...themeFields(),
      });
      if (res.error) setError(res.error);
    });
  }

  function addContentItem() {
    setContentItems((items) => [...items, { kind: "", url: "" }]);
  }
  function updateContentItem(index: number, patch: Partial<ContentItem>) {
    setContentItems((items) => items.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }
  function removeContentItem(index: number) {
    setContentItems((items) => items.filter((_, i) => i !== index));
  }

  async function handleLogoUpload(file: File) {
    setError(null);
    setUploading("logo");
    try {
      const blob = await upload(`sponsors/${sponsor.id}-logo-${file.name}`, file, {
        access: "public",
        handleUploadUrl: "/api/sponsors/upload-handler",
      });
      setLogoUrl(blob.url);
      const res = await updateSponsorDetails(sponsor.id, {
        logoUrl: blob.url,
        videoUrl: urlForKind("video"),
        topNavImageUrl: urlForKind("topNav"),
        sideNavImageUrl: urlForKind("sideNav"),
        backgroundImageUrl: urlForKind("background"),
        clickUrl: urlForKind("link"),
        links,
        promoCode,
        phrase,
        overview,
        promoDescription,
        ...themeFields(),
      });
      if (res.error) setError(res.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  }

  async function handleContentUpload(index: number, kind: ContentKind, file: File) {
    setError(null);
    setUploading(kind);
    try {
      const blob = await upload(`sponsors/${sponsor.id}-${kind}-${file.name}`, file, {
        access: "public",
        handleUploadUrl: "/api/sponsors/upload-handler",
      });
      const nextItems = contentItems.map((c, i) => (i === index ? { ...c, url: blob.url } : c));
      setContentItems(nextItems);
      const res = await updateSponsorDetails(sponsor.id, {
        logoUrl,
        videoUrl: urlForKind("video", nextItems),
        topNavImageUrl: urlForKind("topNav", nextItems),
        sideNavImageUrl: urlForKind("sideNav", nextItems),
        backgroundImageUrl: urlForKind("background", nextItems),
        clickUrl: urlForKind("link", nextItems),
        links,
        promoCode,
        phrase,
        overview,
        promoDescription,
        ...themeFields(nextItems),
      });
      if (res.error) setError(res.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  }

  function cropUrlFor(kind: CropKind): string {
    return kind === "logo" ? logoUrl : urlForKind(kind);
  }

  async function handleSaveCrop(kind: CropKind, crop: { x: number; y: number; zoom: number }) {
    return updateContentCrop(sponsor.id, kind, crop);
  }

  function handleToggleStatus() {
    setError(null);
    startTransition(async () => {
      const res = await toggleSponsorStatus(sponsor.id);
      if (res.error) setError(res.error);
    });
  }

  function handleRemoveMember(memberId: string) {
    setError(null);
    startTransition(async () => {
      const res = await removeSponsorMember(memberId);
      if (res.error) setError(res.error);
      else setConfirmRemoveId(null);
    });
  }

  function handleDelete() {
    setError(null);
    startTransition(async () => {
      const res = await deleteSponsor(sponsor.id, sponsor.members.length);
      if (res.error) setError(res.error);
    });
  }

  return (
    <div className="border border-zinc-800 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex-1 text-sm font-semibold text-white">{sponsor.name}</span>
        <StatusBadge status={sponsor.status} />
        <span className="text-xs text-zinc-500">
          {sponsor.members.length} / {sponsor.max_uses} used
        </span>
        <button
          onClick={handleToggleStatus}
          disabled={isPending}
          className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors disabled:opacity-40"
        >
          {sponsor.status === "active" ? "Disable" : "Enable"}
        </button>
        {confirmDelete ? (
          <>
            <span className="text-xs text-red-400">
              {sponsor.members.length > 0
                ? `Delete sponsor and remove ${sponsor.members.length} member${sponsor.members.length === 1 ? "" : "s"}?`
                : "Delete this sponsor?"}
            </span>
            <button onClick={handleDelete} disabled={isPending} className="text-xs text-red-400 underline">
              Confirm delete
            </button>
            <button onClick={() => setConfirmDelete(false)} className="text-xs text-zinc-500 underline">
              Cancel
            </button>
          </>
        ) : (
          <button
            onClick={() => setConfirmDelete(true)}
            className="text-xs text-red-500 hover:text-red-400 transition-colors"
          >
            Delete
          </button>
        )}
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      {(sponsor.application || sponsor.bookings.length > 0) && <SponsorApplicationInfo sponsor={sponsor} />}

      <SponsorManageLink sponsor={sponsor} />

      <p className="text-xs text-zinc-500">Guest login invite: lets someone sign in to the site as this sponsor.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          value={inviteUrl}
          className="flex-1 min-w-[200px] bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-zinc-400 font-mono"
        />
        <button
          onClick={handleCopy}
          className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors"
        >
          {copied ? "Copied!" : "Copy link"}
        </button>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-xs text-zinc-500">Max uses</span>
        <input
          value={maxUsesInput}
          onChange={(e) => setMaxUsesInput(e.target.value)}
          className="w-20 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-white"
        />
        <button
          onClick={handleSaveMaxUses}
          disabled={isPending || maxUsesInput === String(sponsor.max_uses)}
          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition-colors"
        >
          Save
        </button>
      </div>

      <div className="border-t border-zinc-800 pt-4 space-y-3">
        <div className="space-y-1.5">
          <span className="text-xs text-zinc-500">Logo</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://..."
              className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
            />
            <label className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 cursor-pointer transition-colors">
              {uploading === "logo" ? "Uploading…" : "Upload"}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploading !== null}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLogoUpload(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {/* Shown as the site shows it: its own shape, no crop. */}
          {logoUrl && (
            <div className="flex items-center gap-3 rounded-lg bg-zinc-900 px-3 py-2">
              <SponsorLogo src={logoUrl} alt="" height={40} />
              <SponsorLogo src={logoUrl} alt="" height={16} />
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-zinc-500">Content</span>
          {contentItems.map((item, i) => {
            const usedKinds = new Set(contentItems.map((c) => c.kind).filter(Boolean));
            const availableKinds = ALL_CONTENT_KINDS.filter((k) => k === item.kind || !usedKinds.has(k));
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select
                  value={item.kind}
                  onChange={(e) => {
                    const kind = e.target.value as ContentKind | "";
                    updateContentItem(i, kind === "theme" ? { kind, url: "", themeId: "" } : { kind, url: "" });
                  }}
                  className="w-36 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  <option value="">Select label</option>
                  {availableKinds.map((k) => (
                    <option key={k} value={k}>
                      {CONTENT_KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
                {item.kind === "theme" && (
                  <select
                    value={item.themeId ?? ""}
                    onChange={(e) => updateContentItem(i, { themeId: e.target.value })}
                    className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  >
                    <option value="">Select a saved theme…</option>
                    {themes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
                {item.kind === "link" && (
                  <input
                    value={item.url}
                    onChange={(e) => updateContentItem(i, { url: e.target.value })}
                    placeholder="https://..."
                    className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
                  />
                )}
                {item.kind && item.kind !== "theme" && item.kind !== "link" && (
                  <>
                    <input
                      value={item.url}
                      onChange={(e) => updateContentItem(i, { url: e.target.value })}
                      placeholder={item.kind === "video" ? "https://youtube.com/... or https://..." : "https://..."}
                      className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
                    />
                    <label className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 cursor-pointer transition-colors">
                      {uploading === item.kind ? "Uploading…" : "Upload"}
                      <input
                        type="file"
                        accept={item.kind === "video" ? "video/*" : "image/*"}
                        className="hidden"
                        disabled={uploading !== null}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f && item.kind && item.kind !== "theme") handleContentUpload(i, item.kind, f);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {(item.kind === "topNav" || item.kind === "sideNav" || item.kind === "background") && (
                      <button
                        type="button"
                        onClick={() => setCropModalKind(item.kind as CropKind)}
                        disabled={!item.url}
                        className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Preview
                      </button>
                    )}
                  </>
                )}
                <button onClick={() => removeContentItem(i)} className="text-xs text-red-500 hover:text-red-400 transition-colors">
                  Remove
                </button>
              </div>
            );
          })}
          {contentItems.some((c) => c.kind === "theme") && (
            <p className="text-[11px] text-zinc-600">
              Design and save themes in the Theme Designer tab, then pick one here. Sidebar text is always white — pick a reasonably dark sidebar color for it to stay readable.
            </p>
          )}
          {contentItems.some((c) => c.kind === "topNav" || c.kind === "sideNav") && (
            <p className="text-[11px] text-zinc-600">
              Top/side nav images render full-bleed as the bar&apos;s background (with a dark overlay for legibility), not as a small logo — pick a wide/tall photo, not an icon.
            </p>
          )}
          {contentItems.some((c) => c.kind === "background") && (
            <p className="text-[11px] text-zinc-600">
              Tournament card background is used on the home page for any tournament this sponsor is attached to (with a dark overlay for legibility) — pick a wide photo, not an icon.
            </p>
          )}
          {contentItems.some((c) => c.kind === "link") && (
            <p className="text-[11px] text-zinc-600">
              Click-through link is where the sponsor&apos;s logo/branding takes people when clicked — separate from the named Links list below.
            </p>
          )}
          <button
            onClick={addContentItem}
            disabled={contentItems.length >= ALL_CONTENT_KINDS.length}
            className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            + Add content
          </button>
        </div>

        <LinksEditor links={links} onChange={setLinks} />

        <div className="space-y-1.5">
          <span className="text-xs text-zinc-500">Phrase (short tagline)</span>
          <input
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="Powering the next generation of Rocket League"
            maxLength={120}
            className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600"
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-zinc-500">Overview (paragraph)</span>
          <textarea
            value={overview}
            onChange={(e) => setOverview(e.target.value)}
            placeholder="A short paragraph about the sponsor — who they are, what they do."
            rows={3}
            className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600 resize-y"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500">Promo code</span>
          <input
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            placeholder="CODE10"
            className="w-32 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-white placeholder:text-zinc-600"
          />
          <button
            onClick={handleCopyPromo}
            disabled={!promoCode}
            className="text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors disabled:opacity-40"
          >
            {promoCopied ? "Copied!" : "Copy"}
          </button>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-zinc-500">Promo code description</span>
          <textarea
            value={promoDescription}
            onChange={(e) => setPromoDescription(e.target.value)}
            placeholder="Use {PROMO} for 10% off your next order"
            rows={2}
            className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-zinc-600 resize-y"
          />
          <p className="text-[11px] text-zinc-600">
            Keep the <code className="bg-zinc-800 px-1 rounded">{"{PROMO}"}</code> token somewhere in the
            description — it&apos;s replaced with the actual promo code above wherever this is shown.
          </p>
        </div>

        <button
          onClick={handleSaveDetails}
          disabled={isPending || !hasDetailsChanges}
          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition-colors"
        >
          Save details
        </button>

        <SponsorPreview name={sponsor.name} logoUrl={logoUrl} promoCode={promoCode} links={links} />
      </div>

      {sponsor.members.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Members</p>
          {sponsor.members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2">
              <span className="flex-1 text-sm text-white">{m.display_name ?? m.username}</span>
              <span className="text-xs text-zinc-500 font-mono">{m.discord_id}</span>
              {confirmRemoveId === m.id ? (
                <>
                  <button onClick={() => handleRemoveMember(m.id)} className="text-xs text-red-400 underline">
                    Confirm
                  </button>
                  <button onClick={() => setConfirmRemoveId(null)} className="text-xs text-zinc-500 underline">
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setConfirmRemoveId(m.id)}
                  className="text-xs text-red-500 hover:text-red-400 transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {cropModalKind && (
        <MediaCropModal
          kind={cropModalKind}
          url={cropUrlFor(cropModalKind)}
          initialCrop={sponsor.content_crop?.[cropModalKind]}
          onClose={() => setCropModalKind(null)}
          onSave={(crop) => handleSaveCrop(cropModalKind, crop)}
        />
      )}
    </div>
  );
}

const VISIBILITY_STYLES: Record<NavTabVisibility, string> = {
  hidden: "bg-red-950/40 border-red-800/60 text-red-300",
  auto: "bg-zinc-800 border-zinc-700 text-zinc-400",
  shown: "bg-emerald-950/40 border-emerald-800/60 text-emerald-300",
};

export function NavTabVisibilityGrid({ overrides }: { overrides: NavTabOverrides }) {
  const [isPending, startTransition] = useTransition();
  const [localOverrides, setLocalOverrides] = useState<NavTabOverrides>(overrides);
  const [error, setError] = useState<string | null>(null);

  function handleChange(key: string, value: NavTabVisibility) {
    setError(null);
    setLocalOverrides((prev) => {
      const next = { ...prev };
      if (value === "auto") delete next[key];
      else next[key] = value;
      return next;
    });
    startTransition(async () => {
      const res = await setNavTabOverride(key, value);
      if (res.error) setError(res.error);
    });
  }

  return (
    <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
      <div>
        <p className="text-sm font-medium text-white">Tab Visibility</p>
        <p className="text-xs text-zinc-500 mt-0.5">
          Force a nav tab to always show or always hide, overriding the normal automatic rules. Auto is the default — it&apos;s what determines visibility today.
        </p>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
        {NAV_TAB_OPTIONS.map(({ key, label }) => {
          const value = localOverrides[key] ?? "auto";
          return (
            <div
              key={key}
              className="flex items-center justify-between gap-2 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1.5"
            >
              <span className="text-xs text-zinc-300 truncate">{label}</span>
              <select
                value={value}
                onChange={(e) => handleChange(key, e.target.value as NavTabVisibility)}
                disabled={isPending}
                className={`text-[11px] rounded border px-1.5 py-0.5 focus:outline-none disabled:opacity-50 ${VISIBILITY_STYLES[value]}`}
              >
                <option value="hidden">Hidden</option>
                <option value="auto">Auto</option>
                <option value="shown">Shown</option>
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Each configurable placement is a "tab" an admin can assign a sponsor (or,
// for the nav placements, a design) to. An entity only appears as an option
// for a placement once it actually has that content filled in, so picking
// one always has something to show.
const NAV_PLACEMENTS = [
  { key: "topNav", label: "Top nav", noContent: "image", hasSponsorContent: (s: Sponsor) => !!s.top_nav_image_url, hasDesignContent: (d: Design) => !!d.top_nav_image_url },
  { key: "sideNav", label: "Side nav", noContent: "image", hasSponsorContent: (s: Sponsor) => !!s.side_nav_image_url, hasDesignContent: (d: Design) => !!d.side_nav_image_url },
] as const;

function encodeVisual(type: "sponsor" | "design", id: string): string {
  return `${type}:${id}`;
}
function decodeVisual(value: string): { type: "sponsor" | "design"; id: string } | null {
  if (!value) return null;
  const [type, id] = value.split(":");
  return type === "sponsor" || type === "design" ? { type, id } : null;
}

export function TabManagerSection({
  sponsors,
  designs,
  tabPlacement,
}: {
  sponsors: Sponsor[];
  designs: Design[];
  tabPlacement: TabPlacement;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [topNav, setTopNav] = useState(
    tabPlacement.topNavSponsorId ? encodeVisual("sponsor", tabPlacement.topNavSponsorId)
    : tabPlacement.topNavDesignId ? encodeVisual("design", tabPlacement.topNavDesignId)
    : ""
  );
  const [sideNav, setSideNav] = useState(
    tabPlacement.sideNavSponsorId ? encodeVisual("sponsor", tabPlacement.sideNavSponsorId)
    : tabPlacement.sideNavDesignId ? encodeVisual("design", tabPlacement.sideNavDesignId)
    : ""
  );
  const [settingsTabSponsorId, setSettingsTabSponsorId] = useState(tabPlacement.settingsTabSponsorId ?? "");

  const navSelected: Record<(typeof NAV_PLACEMENTS)[number]["key"], string> = { topNav, sideNav };
  const navSetters: Record<(typeof NAV_PLACEMENTS)[number]["key"], (v: string) => void> = {
    topNav: setTopNav,
    sideNav: setSideNav,
  };

  const activeSponsors = sponsors.filter((s) => s.status === "active");
  const activeDesigns = designs.filter((d) => d.status === "active");

  const eligibleByKey: Record<(typeof NAV_PLACEMENTS)[number]["key"], { sponsors: Sponsor[]; designs: Design[] }> = {
    topNav: { sponsors: activeSponsors.filter(NAV_PLACEMENTS[0].hasSponsorContent), designs: activeDesigns.filter(NAV_PLACEMENTS[0].hasDesignContent) },
    sideNav: { sponsors: activeSponsors.filter(NAV_PLACEMENTS[1].hasSponsorContent), designs: activeDesigns.filter(NAV_PLACEMENTS[1].hasDesignContent) },
  };

  const settingsEligible = activeSponsors.filter((s) => !!s.theme_id);

  // A previously-picked entity can lose eligibility (e.g. its image/theme was
  // cleared) without the stored placement ID being cleared along with it. Treat
  // that as "None" everywhere — display, dirty-check, and save — so the admin
  // can actually see and clear the stale pointer instead of Save staying disabled.
  function effectiveNav(key: (typeof NAV_PLACEMENTS)[number]["key"]): string {
    const decoded = decodeVisual(navSelected[key]);
    if (!decoded) return "";
    const eligible = eligibleByKey[key];
    const stillEligible =
      decoded.type === "sponsor"
        ? eligible.sponsors.some((s) => s.id === decoded.id)
        : eligible.designs.some((d) => d.id === decoded.id);
    return stillEligible ? navSelected[key] : "";
  }
  const effectiveTopNav = effectiveNav("topNav");
  const effectiveSideNav = effectiveNav("sideNav");
  const effectiveSettingsTabSponsorId = settingsEligible.some((s) => s.id === settingsTabSponsorId) ? settingsTabSponsorId : "";

  const storedTopNav = tabPlacement.topNavSponsorId
    ? encodeVisual("sponsor", tabPlacement.topNavSponsorId)
    : tabPlacement.topNavDesignId
    ? encodeVisual("design", tabPlacement.topNavDesignId)
    : "";
  const storedSideNav = tabPlacement.sideNavSponsorId
    ? encodeVisual("sponsor", tabPlacement.sideNavSponsorId)
    : tabPlacement.sideNavDesignId
    ? encodeVisual("design", tabPlacement.sideNavDesignId)
    : "";

  const hasChanges =
    effectiveTopNav !== storedTopNav ||
    effectiveSideNav !== storedSideNav ||
    effectiveSettingsTabSponsorId !== (tabPlacement.settingsTabSponsorId ?? "");

  function handleSave() {
    setError(null);
    const decodedTopNav = decodeVisual(effectiveTopNav);
    const decodedSideNav = decodeVisual(effectiveSideNav);
    startTransition(async () => {
      const res = await updateTabPlacement(
        decodedTopNav?.type === "sponsor" ? decodedTopNav.id : null,
        decodedSideNav?.type === "sponsor" ? decodedSideNav.id : null,
        effectiveSettingsTabSponsorId || null,
        decodedTopNav?.type === "design" ? decodedTopNav.id : null,
        decodedSideNav?.type === "design" ? decodedSideNav.id : null
      );
      if (res.error) setError(res.error);
    });
  }

  return (
    <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
      <p className="text-xs text-zinc-500">
        More tabs will get their own placement here over time.
      </p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-3">
        {NAV_PLACEMENTS.map((placement) => {
          const eligible = eligibleByKey[placement.key];
          return (
            <div key={placement.key} className="flex-1 min-w-[160px] space-y-1">
              <span className="text-xs text-zinc-500">{placement.label}</span>
              <select
                value={placement.key === "topNav" ? effectiveTopNav : effectiveSideNav}
                onChange={(e) => navSetters[placement.key](e.target.value)}
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="">None</option>
                {eligible.sponsors.length > 0 && (
                  <optgroup label="Sponsors">
                    {eligible.sponsors.map((s) => (
                      <option key={s.id} value={encodeVisual("sponsor", s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {eligible.designs.length > 0 && (
                  <optgroup label="Designs">
                    {eligible.designs.map((d) => (
                      <option key={d.id} value={encodeVisual("design", d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {eligible.sponsors.length === 0 && eligible.designs.length === 0 && (
                <p className="text-[11px] text-zinc-600">No active sponsor or design has a {placement.label.toLowerCase()} {placement.noContent} set yet.</p>
              )}
            </div>
          );
        })}
        <div className="flex-1 min-w-[160px] space-y-1">
          <span className="text-xs text-zinc-500">Settings theme sponsor</span>
          <select
            value={effectiveSettingsTabSponsorId}
            onChange={(e) => setSettingsTabSponsorId(e.target.value)}
            className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white"
          >
            <option value="">None</option>
            {settingsEligible.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {settingsEligible.length === 0 && (
            <p className="text-[11px] text-zinc-600">No active sponsor has a theme set yet.</p>
          )}
        </div>
      </div>
      <button
        onClick={handleSave}
        disabled={isPending || !hasChanges}
        className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition-colors"
      >
        Save
      </button>
    </div>
  );
}

export function TabSponsorGrid({ sponsors, tabSponsors }: { sponsors: Sponsor[]; tabSponsors: TabSponsors }) {
  const [isPending, startTransition] = useTransition();
  const [localTabSponsors, setLocalTabSponsors] = useState<TabSponsors>(tabSponsors);
  const [error, setError] = useState<string | null>(null);
  const [applyAllValue, setApplyAllValue] = useState("");

  const activeSponsors = sponsors.filter((s) => s.status === "active");

  function handleChange(key: string, sponsorId: string) {
    setError(null);
    setLocalTabSponsors((prev) => {
      const next = { ...prev };
      if (sponsorId) next[key] = sponsorId;
      else delete next[key];
      return next;
    });
    startTransition(async () => {
      const res = await setTabSponsor(key, sponsorId || null);
      if (res.error) setError(res.error);
    });
  }

  function handleApplyAll() {
    setError(null);
    setLocalTabSponsors(
      applyAllValue ? Object.fromEntries(NAV_TAB_OPTIONS.map(({ key }) => [key, applyAllValue])) : {}
    );
    startTransition(async () => {
      const res = await setAllTabSponsors(applyAllValue || null);
      if (res.error) setError(res.error);
    });
  }

  return (
    <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
      <div>
        <p className="text-sm font-medium text-white">Tab Sponsors</p>
        <p className="text-xs text-zinc-500 mt-0.5">
          Shows a &quot;Sponsored by ___&quot; line on each tab&apos;s page. Independent of the placements above — any active sponsor is eligible, no image/theme required.
        </p>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {activeSponsors.length === 0 ? (
        <p className="text-xs text-zinc-600">No active sponsors yet.</p>
      ) : (
        <>
          <div className="flex items-center gap-2 pb-1">
            <select
              value={applyAllValue}
              onChange={(e) => setApplyAllValue(e.target.value)}
              disabled={isPending}
              className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white disabled:opacity-50"
            >
              <option value="">None</option>
              {activeSponsors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              onClick={handleApplyAll}
              disabled={isPending}
              className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition-colors whitespace-nowrap"
            >
              Apply to all
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
          {NAV_TAB_OPTIONS.map(({ key, label }) => {
            const value = localTabSponsors[key] ?? "";
            return (
              <div key={key} className="space-y-1">
                <span className="text-xs text-zinc-500">{label}</span>
                <select
                  value={value}
                  onChange={(e) => handleChange(key, e.target.value)}
                  disabled={isPending}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white disabled:opacity-50"
                >
                  <option value="">None</option>
                  {activeSponsors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          </div>
        </>
      )}
    </div>
  );
}

export function SeasonSponsorPicker({
  sponsors,
  designs,
  initialSponsorId,
  initialDesignId,
}: {
  sponsors: { id: string; name: string }[];
  designs: { id: string; name: string }[];
  initialSponsorId: string | null;
  initialDesignId: string | null;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const initialValue = initialSponsorId ? encodeVisual("sponsor", initialSponsorId) : initialDesignId ? encodeVisual("design", initialDesignId) : "";
  const [value, setValue] = useState(initialValue);

  const hasChanges = value !== initialValue;

  function handleSave() {
    setError(null);
    const decoded = decodeVisual(value);
    startTransition(async () => {
      const res = await updateSeasonSponsor(
        decoded?.type === "sponsor" ? decoded.id : null,
        decoded?.type === "design" ? decoded.id : null
      );
      if (res.error) setError(res.error);
    });
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs text-zinc-500">Season visual</span>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-white"
        >
          <option value="">None</option>
          {sponsors.length > 0 && (
            <optgroup label="Sponsors">
              {sponsors.map((s) => (
                <option key={s.id} value={encodeVisual("sponsor", s.id)}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          )}
          {designs.length > 0 && (
            <optgroup label="Designs">
              {designs.map((d) => (
                <option key={d.id} value={encodeVisual("design", d.id)}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button
          onClick={handleSave}
          disabled={isPending || !hasChanges}
          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition-colors"
        >
          Save
        </button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

export function SponsorsManager({
  sponsors,
  themes,
  patreonUrl,
}: {
  sponsors: Sponsor[];
  themes: Theme[];
  patreonUrl: string | null;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [logoUrl, setLogoUrl] = useState("");
  const [selectedSponsorId, setSelectedSponsorId] = useState<string | null>(sponsors[0]?.id ?? null);

  const selectedSponsor = sponsors.find((s) => s.id === selectedSponsorId) ?? sponsors[0] ?? null;

  function handleCreate() {
    setError(null);
    startTransition(async () => {
      const res = await createSponsor(name, Number(maxUses), logoUrl);
      if (res.error) setError(res.error);
      else {
        setName("");
        setMaxUses("1");
        setLogoUrl("");
      }
    });
  }

  return (
    <div className="space-y-6">
      <PatreonLinkCard patreonUrl={patreonUrl} />

      {error && <p className="text-sm text-red-400 bg-red-950/30 border border-red-800/50 rounded-lg px-4 py-2">{error}</p>}

      {sponsors.length === 0 ? (
        <p className="text-sm text-zinc-500">No sponsors yet.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {sponsors.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelectedSponsorId(s.id)}
                className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  selectedSponsor?.id === s.id
                    ? "bg-indigo-600 border-indigo-500 text-white"
                    : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700"
                }`}
              >
                {s.status === "disabled" && <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />}
                {s.name}
              </button>
            ))}
          </div>

          {selectedSponsor && <SponsorCard key={selectedSponsor.id} sponsor={selectedSponsor} themes={themes} />}
        </div>
      )}

      <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
        <p className="text-sm font-medium text-zinc-300">Add Sponsor</p>
        <div className="flex flex-wrap gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Sponsor name"
            className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-zinc-600"
          />
          <input
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder="Max uses"
            className="w-28 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-zinc-600"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
            placeholder="Logo URL (optional)"
            className="flex-1 min-w-[160px] bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-zinc-600"
          />
        </div>
        <button
          onClick={handleCreate}
          disabled={isPending || !name.trim()}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
        >
          Add
        </button>
      </div>
    </div>
  );
}
