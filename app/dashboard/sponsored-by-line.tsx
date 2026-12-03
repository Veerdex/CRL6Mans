import Link from "next/link";
import { getTabSponsor } from "@/app/lib/sponsors-public";
import { SponsorLogo } from "@/app/lib/sponsor-logo";
import { SponsorTrack } from "@/app/lib/sponsor-track";
import type { NavTabKey } from "@/app/lib/nav-tabs";

export async function SponsoredByLine({ tabKey }: { tabKey: NavTabKey }) {
  const sponsor = await getTabSponsor(tabKey);
  if (!sponsor) return null;

  const className = "inline-flex items-center gap-1.5 text-xs text-zinc-500 align-middle hover:text-zinc-300 transition-colors";
  const body = (
    <>
      {sponsor.logoUrl && <SponsorLogo src={sponsor.logoUrl} alt="" height={16} />}
      Sponsored by <span className="text-zinc-300 font-medium">{sponsor.name}</span>
      {sponsor.clickUrl && <span aria-hidden="true">↗</span>}
    </>
  );

  // Same rule as the top bar: the sponsor's site when they have one, else their card.
  return (
    <SponsorTrack sponsorId={sponsor.id} placement="tab_line">
    {sponsor.clickUrl ? (
    <a href={sponsor.clickUrl} target="_blank" rel="noopener noreferrer" className={className}>
      {body}
    </a>
  ) : (
    <Link href="/dashboard/sponsors" className={className}>
      {body}
    </Link>
    )}
    </SponsorTrack>
  );
}
