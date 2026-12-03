import { getPatreonUrl } from "@/app/lib/patreon-public";
import { APP_NAME } from "@/app/lib/constants";
import { supabaseAdmin } from "@/app/lib/supabase";
import { SponsoredByLine } from "@/app/dashboard/sponsored-by-line";
import {
  effectiveTier,
  enabledBenefitsForAccount,
  getBenefitsByTier,
  getTierPrices,
  resolveNameStyleFields,
  tierRanks,
  type BenefitAccountRow,
  type NameStyleRow,
} from "@/app/lib/patreon-entitlements";
import { PATREON_BENEFITS } from "@/app/lib/patreon-benefits";
import { BenefitsPreview, type PreviewTier } from "./benefits-preview";
import { AVATAR_BORDER_BENEFIT, getAvatarBorder } from "@/app/lib/avatar-borders";
import { PatronCredits, type TierSection } from "./patron-credits";

const REASONS = [
  "Tournament prize pools that make competing worth it",
  "Server hosting, bot infrastructure, and site costs",
  "Equipment and tools that keep matches running smoothly",
];

// What a prospective patron would get, resolved from the tier data the page has
// already fetched - no extra queries. Keyed by title so duplicate rows in
// patreon_tier_prices can't produce two cards for one tier.
function buildPreviewTiers(
  prices: { title: string; cents: number }[],
  ranks: Map<string, number>,
  byTier: Map<string, Map<string, string | null>>,
): PreviewTier[] {
  const tiers = new Map<string, PreviewTier>();
  for (const { title, cents } of prices) {
    const rank = ranks.get(title);
    if (rank === undefined) continue;
    const resolved = byTier.get(title);
    const benefitIds = PATREON_BENEFITS.filter((b) => resolved?.has(b.id)).map((b) => b.id);
    if (benefitIds.length === 0) continue;
    tiers.set(title, { title, rank, cents, benefitIds });
  }
  // Cheapest first, so the cards read as a ladder from where someone starts.
  return Array.from(tiers.values()).sort((a, b) => a.cents - b.cents || a.title.localeCompare(b.title));
}

function Chevron() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-zinc-500 transition-transform group-open:rotate-180"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export default async function SupportPage() {
  const prices = await getTierPrices();
  const [patreonUrl, { data: accounts }, byTier] = await Promise.all([
    getPatreonUrl(),
    supabaseAdmin
      .from("accounts")
      .select(
        "discord_id, avatar, display_name, username, patreon_status, patreon_tier_title, patreon_tier_override, patreon_public, patreon_benefit_prefs, patreon_name_color, patreon_name_outline, patreon_name_glint, patreon_avatar_border",
      )
      .neq("status", "banned")
      .or("patreon_status.eq.active_patron,patreon_tier_override.not.is.null"),
    getBenefitsByTier(prices),
  ]);
  const ranks = tierRanks(prices);

  // Being listed here is a benefit, not an automatic consequence of pledging:
  // a tier shows up only once a director has assigned featured-on-support-page
  // to it. patreon_public stays a hard gate — a director-set override grants
  // the benefit but never the consent to publish someone's name.
  //
  // Sections come from the tier list rather than from whoever happens to be
  // pledging, so an empty tier still shows its panel with a placeholder. The
  // benefit propagates upward by price, so assigning it at the cheapest paid
  // tier lights up every tier above it too.
  const byTierTitle = new Map<string, TierSection>();
  for (const { title: tierTitle } of prices) {
    const rank = ranks.get(tierTitle);
    if (rank === undefined) continue;
    if (!byTier.get(tierTitle)?.has("featured-on-support-page")) continue;
    byTierTitle.set(tierTitle, { tier: tierTitle, rank, patrons: [] });
  }

  for (const account of accounts ?? []) {
    if (!account.patreon_public) continue;

    const status = account.patreon_status as string | null;
    const title = account.patreon_tier_title as string | null;
    const override = (account.patreon_tier_override as string | null) ?? null;

    const tier = effectiveTier(status, title, override);
    if (!tier) continue;
    const section = byTierTitle.get(tier);
    if (!section) continue;
    const on = enabledBenefitsForAccount(byTier, account as BenefitAccountRow);
    if (!on.has("featured-on-support-page")) continue;

    section.patrons.push({
      name: (account.display_name as string | null) || (account.username as string),
      discordId: account.discord_id as string,
      avatar: (account.avatar as string | null) ?? null,
      ...resolveNameStyleFields(on, account as NameStyleRow),
      border: on.has(AVATAR_BORDER_BENEFIT)
        ? (getAvatarBorder(account.patreon_avatar_border as string | null)?.id ?? null)
        : null,
    });
  }

  const previewTiers = buildPreviewTiers(prices, ranks, byTier);
  const previewShown = new Set(previewTiers.flatMap((t) => t.benefitIds));
  const previewBenefits = PATREON_BENEFITS.filter((b) => previewShown.has(b.id)).map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description,
    alwaysOn: b.alwaysOn === true,
  }));

  const sections = Array.from(byTierTitle.values()).sort((a, b) => a.rank - b.rank);
  for (const section of sections) section.patrons.sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-2xl mx-auto space-y-8 text-center">
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <h1 className="text-4xl font-bold text-white tracking-tight">Support {APP_NAME}</h1>
            <SponsoredByLine tabKey="patreon" />
          </div>
          <p className="text-zinc-400">{`${APP_NAME} is run by the community, for the community.`}</p>
        </div>

        <div className="grid items-start gap-3 text-left sm:grid-cols-2">
          <details className="group rounded-xl border border-zinc-800 bg-zinc-900/60">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block font-semibold text-white">Become a Patron</span>
                <span className="block text-xs text-zinc-500">For players and fans</span>
              </span>
              <Chevron />
            </summary>
            <div className="space-y-4 border-t border-zinc-800 px-4 py-4">
              <p className="text-sm text-zinc-400">If you&apos;d like to help keep it going, you can become a Patron — every tier helps.</p>
              <ul className="space-y-2">
                {REASONS.map((reason) => (
                  <li key={reason} className="flex items-start gap-2.5 text-sm text-zinc-300">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="mt-0.5 shrink-0 text-indigo-400"
                    >
                      <path d="M20 6L9 17l-5-5" />
                    </svg>
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                {patreonUrl && (
                  <a
                    href={patreonUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    Become a Patron
                  </a>
                )}
                {previewTiers.length > 0 && <BenefitsPreview tiers={previewTiers} benefits={previewBenefits} />}
              </div>
              {!patreonUrl && (
                <p className="text-sm text-zinc-500">Patron sign-ups are coming soon — check back shortly.</p>
              )}
            </div>
          </details>

          <details className="group rounded-xl border border-zinc-800 bg-zinc-900/60">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block font-semibold text-white">Become a Sponsor</span>
                <span className="block text-xs text-zinc-500">For businesses</span>
              </span>
              <Chevron />
            </summary>
            <div className="space-y-4 border-t border-zinc-800 px-4 py-4">
              <p className="text-sm text-zinc-400">Put your business in front of the league by sponsoring a monthly tournament.</p>
              <a
                href="/sponsor"
                className="inline-flex items-center px-5 py-2.5 border border-zinc-600 hover:border-zinc-400 text-zinc-200 hover:text-white text-sm font-semibold rounded-lg transition-colors"
              >
                Apply to sponsor
              </a>
            </div>
          </details>
        </div>

        {sections.length > 0 && (
          <div className="space-y-4">
            <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Our Patrons</p>
            <PatronCredits sections={sections} />
          </div>
        )}
      </div>
    </div>
  );
}
