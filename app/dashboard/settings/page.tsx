import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { decrypt } from "@/app/lib/session";
import { supabaseAdmin } from "@/app/lib/supabase";
import { SettingsForm, type PendingRequest, type RejectedRequest } from "./settings-form";
import { ThemeToggle } from "./theme-toggle";
import { NavLayoutToggle } from "./nav-layout-toggle";
import { NotificationButton } from "@/app/dashboard/notification-button";
import { NotificationPrefsForm } from "./notification-prefs-form";
import { DisplayNameForm } from "./display-name-form";
import { PlatformAccountsSection, type ClaimablePlatform, type PlatformAccountRecord } from "./platform-accounts-form";
import { needsPlatformAccountClaim } from "@/app/lib/platform-account-gate";
import { PatreonConnectCard, type PatreonInfo, type PatreonBenefitRow } from "./patreon-connect-card";
import { PATREON_BENEFITS } from "@/app/lib/patreon-benefits";
import { normalizeGlintColors } from "@/app/lib/name-glint";
import { benefitEnabled, benefitsForTier, getBenefitsByTier, type BenefitPrefRow } from "@/app/lib/patreon-entitlements";
import { getSettingsTabTheme } from "@/app/lib/sponsors-public";
import { fantasyTradesEnabled } from "@/app/lib/fantasy-trades-server";
import { sponsorDetails, sponsorIdForLogin } from "@/app/lib/sponsor-change-server";
import { readSponsorChanges } from "@/app/lib/sponsor-change-request";
import { SponsorChangeTable } from "@/app/lib/sponsor-change-display";
import { SponsorChangeCard, type SponsorChangeCardRequest } from "./sponsor-change-card";

async function loadSponsorCard(discordId: string) {
  const who = await sponsorIdForLogin(discordId);
  if (!who) return null;
  const [details, { data: latestRows }] = await Promise.all([
    sponsorDetails(who.sponsorId),
    supabaseAdmin
      .from("sponsor_change_requests")
      .select("status, changes, reject_reason, created_at")
      .eq("sponsor_id", who.sponsorId)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  if (!details) return null;
  const row = latestRows?.[0];
  const latest: SponsorChangeCardRequest | null = row
    ? {
        status: row.status as SponsorChangeCardRequest["status"],
        rejectReason: (row.reject_reason as string | null) ?? null,
        when: new Date(row.created_at as string).toLocaleDateString(),
        table: <SponsorChangeTable changes={readSponsorChanges(row.changes)} />,
      }
    : null;
  return <SponsorChangeCard values={details.values} hasContact={!!details.applicationId} latest={latest} />;
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ patreon?: string }>;
}) {
  const cookieStore = await cookies();
  const session = await decrypt(cookieStore.get("session")?.value);
  if (!session?.userId) redirect("/login");

  const { patreon: patreonBanner } = await searchParams;

  // status/theme/nav_layout/display_name are account-level (Tier 1) and exist
  // for every login; tracker/MMR/notification prefs only exist once someone has
  // a roster row, so those still come off `players`.
  const [{ data: player }, sponsorTheme, { data: account }, tradesEnabled] = await Promise.all([
    supabaseAdmin
      .from("players")
      .select("id, tracker_url, peak_3v3, current_3v3, rv_adjustment, peak_2v2, current_2v2, sub_willing, notification_prefs")
      .eq("discord_id", session.userId)
      .single(),
    getSettingsTabTheme(),
    supabaseAdmin
      .from("accounts")
      .select("status, is_guest, theme, nav_layout, display_name, patreon_status, patreon_tier_title, patreon_entitled_cents, patreon_public, patreon_benefit_prefs, patreon_name_color, patreon_name_outline, patreon_name_glint, patreon_connected_at, patreon_tier_override, patreon_avatar_border")
      .eq("discord_id", session.userId)
      .single(),
    fantasyTradesEnabled(),
  ]);

  // An override-pinned account gets the card too, otherwise the per-benefit
  // switches — the only way any benefit turns on at all — would be unreachable
  // for exactly the accounts a director pins in order to test them.
  const patreonOverride = (account?.patreon_tier_override as string | null) ?? null;
  const patreonLinked = !!account?.patreon_connected_at;
  const patreonInfo: PatreonInfo =
    patreonLinked || patreonOverride
      ? {
          status: account?.patreon_status as "active_patron" | "declined_patron" | "former_patron" | null,
          tierTitle: account?.patreon_tier_title as string | null,
          entitledCents: account?.patreon_entitled_cents as number | null,
          linked: patreonLinked,
          overrideTier: patreonOverride,
        }
      : null;

  // Entitlement is decided here, server-side; the card only renders switches
  // for benefits the tier already grants and never sees the rest.
  let patreonBenefits: PatreonBenefitRow[] = [];
  if (patreonInfo) {
    const entitled = benefitsForTier(
      await getBenefitsByTier(),
      patreonInfo.status,
      patreonInfo.tierTitle,
      patreonOverride,
    );
    patreonBenefits = PATREON_BENEFITS.filter((b) => entitled.has(b.id)).map((b) => ({
      id: b.id,
      title: b.title,
      description: b.description,
      enabled: benefitEnabled(account as BenefitPrefRow, b.id),
      alwaysOn: !!b.alwaysOn,
    }));
  }

  // Non-approved players (unregistered/pending/rejected) get a reduced settings
  // view — account preferences only. Platform account claims and MMR/tracker
  // edits require an approved roster spot.
  const isApproved = account?.status === "approved";
  // Mirrors the Replay Analyzer's own guard (test-replay/page.tsx) so the link
  // never points at a page that would bounce the viewer back to /dashboard.
  const isGuest = account?.is_guest === true;

  let pending: PendingRequest | null = null;
  let rejected: RejectedRequest | null = null;
  const platformAccounts: Record<ClaimablePlatform, PlatformAccountRecord | null> = {
    steam: null,
    epic: null,
    playstation: null,
    xbox: null,
    switch: null,
  };

  let claimAlert = false;

  if (isApproved && player) {
    const [{ data: pendingRow }, { data: rejectedRow }, { data: platformAccountRows }, needsClaim] = await Promise.all([
      supabaseAdmin
        .from("player_edit_requests")
        .select("id, tracker_url, created_at")
        .eq("player_id", player.id)
        .eq("status", "pending")
        .maybeSingle(),
      supabaseAdmin
        .from("player_edit_requests")
        .select("id, admin_note")
        .eq("player_id", player.id)
        .eq("status", "rejected")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("player_platform_accounts")
        .select("id, platform, platform_account_id, claimed_display_name, claimed_tracker_url, verification_status, admin_note")
        .eq("player_id", player.id)
        .order("created_at", { ascending: false }),
      needsPlatformAccountClaim(player.id, new Date()),
    ]);

    claimAlert = needsClaim;

    pending = pendingRow
      ? {
          id:          pendingRow.id,
          tracker_url: pendingRow.tracker_url,
          created_at:  pendingRow.created_at,
        }
      : null;

    rejected = rejectedRow ? { id: rejectedRow.id, adminNote: rejectedRow.admin_note as string | null } : null;

    for (const row of platformAccountRows ?? []) {
      const platform = row.platform as ClaimablePlatform;
      if (!(platform in platformAccounts) || platformAccounts[platform]) continue;
      platformAccounts[platform] = {
        id: row.id,
        platform_account_id: row.platform_account_id,
        claimed_display_name: row.claimed_display_name,
        claimed_tracker_url: row.claimed_tracker_url,
        verification_status: row.verification_status,
        admin_note: row.admin_note,
      };
    }
  }

  const sponsorCard = isGuest ? await loadSponsorCard(session.userId) : null;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-xl mx-auto">
      <h1 className="text-2xl font-bold text-white mb-1">Settings</h1>
      <p className="text-zinc-400 text-sm mb-8">
        {isGuest
          ? "Your sponsorship details and display preferences."
          : isApproved
          ? "MMR and substitute availability are applied instantly. Tracker URL changes require admin approval."
          : "Notifications, nickname, platform account claims, and MMR/tracker edits unlock once your registration is approved."}
      </p>
      <Link
        href="/dashboard/help"
        className="flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 mb-4 hover:border-zinc-700 transition-colors"
      >
        <span className="text-sm font-semibold text-white">Help &amp; FAQ</span>
        <span className="text-zinc-500">↗</span>
      </Link>
      {sponsorCard}
      {!isGuest && (
        <Link
          href="/dashboard/test-replay"
          className="flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 mb-4 hover:border-zinc-700 transition-colors"
        >
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-white">Replay Analyzer</span>
            <span className="block text-xs text-zinc-500 mt-0.5">
              Read the scoreboard out of a .replay file.
            </span>
          </span>
          <span className="text-zinc-500 shrink-0">↗</span>
        </Link>
      )}
      <div className="mb-4">
        <ThemeToggle
          initial={
            account?.theme === "dark" || account?.theme === "light" || (account?.theme === "sponsor" && sponsorTheme)
              ? account.theme
              : "crl6mans"
          }
          sponsorTheme={sponsorTheme}
        />
      </div>
      <div className="mb-4">
        <NavLayoutToggle initial={account?.nav_layout === "sidebar" ? "sidebar" : "topbar"} />
      </div>
      <div className="mb-4">
        <PatreonConnectCard
          info={patreonInfo}
          benefits={patreonBenefits}
          banner={patreonBanner}
          nameColor={(account?.patreon_name_color as string | null) ?? null}
          nameOutline={account?.patreon_name_outline === true}
          nameGlint={normalizeGlintColors(account?.patreon_name_glint)}
          previewName={(account?.display_name as string | null) || session.username || ""}
          avatarBorder={(account?.patreon_avatar_border as string | null) ?? null}
          previewDiscordId={session.userId}
          previewAvatar={session.avatar ?? null}
        />
      </div>
      <div className="mb-6 space-y-3">
        <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Notifications</p>
        {isApproved ? (
          <>
            <NotificationButton />
            <NotificationPrefsForm
              initialPrefs={(player?.notification_prefs as Record<string, boolean> | null) ?? {}}
              tradesEnabled={tradesEnabled}
            />
          </>
        ) : (
          <p className="text-xs text-zinc-500">Available once your registration is approved.</p>
        )}
      </div>
      <div className="mb-6">
        {isApproved ? (
          <DisplayNameForm
            current={(account?.display_name as string | null) ?? null}
            discordUsername={session.username ?? ""}
          />
        ) : (
          <p className="text-xs text-zinc-500">
            Your display name will be your Discord username ({session.username}) until you&apos;re approved.
          </p>
        )}
      </div>

      {isApproved && player && (
        <>
          <PlatformAccountsSection accounts={platformAccounts} alert={claimAlert} />

          <SettingsForm
            current={{
              tracker_url: player.tracker_url  ?? "",
              peak_3v3:    player.peak_3v3     ?? "",
              current_3v3: player.current_3v3  ?? "",
              peak_2v2:    player.peak_2v2     ?? "",
              current_2v2: player.current_2v2  ?? "",
              sub_willing: player.sub_willing  ?? false,
            }}
            pending={pending}
            rejected={rejected}
          />
        </>
      )}
    </div>
  );
}
