"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { SponsorEvent, SponsorEventKind, SponsorPlacement } from "./sponsor-engagement";
import { enqueueEngagement, observeOnce } from "./engagement-queue";

const enqueue = (ev: SponsorEvent, now: boolean) => enqueueEngagement("/api/sponsor-events", ev, now);

// Wraps one sponsor spot. Counts an impression once at least half of it has
// been on screen (once per page, so a persistent top bar counts on each
// navigation), and a click or promo copy when it's clicked. It adds no box of
// its own (display: contents), so the wrapped element's layout is unchanged.
export function SponsorTrack({
  sponsorId,
  placement,
  tournamentId,
  linkLabel,
  clickKind = "click",
  children,
}: {
  sponsorId: string;
  placement: SponsorPlacement;
  tournamentId?: string | null;
  linkLabel?: string | null;
  clickKind?: Exclude<SponsorEventKind, "impression">;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const pathname = usePathname();

  useEffect(
    () =>
      observeOnce(ref.current?.firstElementChild, () =>
        enqueue({ sponsorId, placement, kind: "impression", tournamentId, linkLabel }, false)
      ),
    [sponsorId, placement, tournamentId, linkLabel, pathname]
  );

  return (
    <span
      ref={ref}
      className="contents"
      onClickCapture={() => enqueue({ sponsorId, placement, kind: clickKind, tournamentId, linkLabel }, true)}
    >
      {children}
    </span>
  );
}
