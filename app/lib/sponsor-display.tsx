import { SponsorLogo } from "@/app/lib/sponsor-logo";
import type { PublicSponsor } from "@/app/lib/sponsors-public";
import { formatPromoDescription } from "@/app/lib/sponsor-promo";
import { PromoCopyButton } from "@/app/dashboard/sponsors/promo-copy-button";
import { SponsorTrack } from "@/app/lib/sponsor-track";
import type { SponsorEventKind, SponsorPlacement } from "@/app/lib/sponsor-engagement";
import type { ReactNode } from "react";

// Where a card is counted from. Absent (the admin preview) means not counted.
export type SponsorTracking = { tournamentId: string | null };

function Tracked({
  tracking,
  sponsorId,
  placement,
  linkLabel,
  clickKind,
  children,
}: {
  tracking?: SponsorTracking;
  sponsorId: string;
  placement: SponsorPlacement;
  linkLabel?: string;
  clickKind?: Exclude<SponsorEventKind, "impression">;
  children: ReactNode;
}) {
  if (!tracking) return <>{children}</>;
  return (
    <SponsorTrack
      sponsorId={sponsorId}
      placement={placement}
      tournamentId={tracking.tournamentId}
      linkLabel={linkLabel}
      clickKind={clickKind}
    >
      {children}
    </SponsorTrack>
  );
}

function getYouTubeEmbedUrl(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtube\.com\/embed\/|youtu\.be\/)([\w-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return `https://www.youtube-nocookie.com/embed/${match[1]}`;
  }
  return null;
}

export function SponsorVideo({ url, className }: { url: string; className?: string }) {
  const embedUrl = getYouTubeEmbedUrl(url);
  if (embedUrl) {
    return (
      <iframe
        src={embedUrl}
        title="Sponsor video"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        className={className}
      />
    );
  }
  return <video src={url} controls className={className} />;
}

export function SponsorLinks({ sponsor, tracking }: { sponsor: PublicSponsor; tracking?: SponsorTracking }) {
  const links = sponsor.links.filter((l) => l.label && l.url);
  if (links.length === 0) return null;
  return (
    <div className="flex flex-wrap justify-center gap-3">
      {links.map((l, i) => (
        <Tracked key={i} tracking={tracking} sponsorId={sponsor.id} placement="card_link" linkLabel={l.label}>
        <a
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-[#e88a24] hover:underline"
        >
          {l.label}
        </a>
        </Tracked>
      ))}
    </div>
  );
}

function SponsorHeader({ sponsor, clickable }: { sponsor: PublicSponsor; clickable?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-4">
      {sponsor.logo_url && (
        <div
          className={`shrink-0${clickable ? " transition-transform duration-200 ease-out group-hover:scale-105" : ""}`}
        >
          <SponsorLogo src={sponsor.logo_url} alt={sponsor.name} height={160} />
        </div>
      )}
      {!sponsor.logo_url && (
        <h2
          className={`text-2xl font-bold text-white${
            clickable ? " transition-colors duration-200 group-hover:text-[#e88a24]" : ""
          }`}
        >
          {sponsor.name}
        </h2>
      )}
    </div>
  );
}

export function SponsorCard({ sponsor, tracking }: { sponsor: PublicSponsor; tracking?: SponsorTracking }) {
  const promoText = formatPromoDescription(sponsor.promo_description, sponsor.promo_code);

  return (
    <div className="mx-auto max-w-2xl space-y-5 text-center">
      <Tracked tracking={tracking} sponsorId={sponsor.id} placement="card_header">
        {sponsor.click_url ? (
          <a
            href={sponsor.click_url}
            target="_blank"
            rel="noopener noreferrer"
            className="group mx-auto block w-fit max-w-full"
          >
            <SponsorHeader sponsor={sponsor} clickable />
          </a>
        ) : (
          <div>
            <SponsorHeader sponsor={sponsor} />
          </div>
        )}
      </Tracked>

      {sponsor.phrase && <p className="text-sm text-zinc-400 italic">{sponsor.phrase}</p>}
      {sponsor.overview && <p className="text-sm text-zinc-300 leading-relaxed">{sponsor.overview}</p>}

      {sponsor.video_url && (
        <SponsorVideo url={sponsor.video_url} className="w-full aspect-video rounded-xl border-0" />
      )}

      <div className="flex flex-col items-center gap-4">
        <div className="flex flex-wrap items-center justify-center gap-3">
          {sponsor.click_url && (
            <Tracked tracking={tracking} sponsorId={sponsor.id} placement="card_visit">
            <a
              href={sponsor.click_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-indigo-500 transition-colors"
            >
              Visit {sponsor.name} ↗
            </a>
            </Tracked>
          )}
          <SponsorLinks sponsor={sponsor} tracking={tracking} />
        </div>
        {sponsor.promo_code && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {promoText && <span className="text-sm text-zinc-400">{promoText}</span>}
            <Tracked tracking={tracking} sponsorId={sponsor.id} placement="card_promo" clickKind="promo_copy">
              <PromoCopyButton code={sponsor.promo_code} />
            </Tracked>
          </div>
        )}
      </div>
    </div>
  );
}
