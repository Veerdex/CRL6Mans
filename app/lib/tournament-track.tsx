"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { TournamentPlacement } from "./tournament-engagement";
import { enqueueEngagement, observeOnce } from "./engagement-queue";

const ENDPOINT = "/api/tournament-events";

// For a click handled in code (a card that navigates with router.push, a Join
// button that stops propagation), called from that handler so a press counts
// exactly when the action happens.
export function trackTournamentClick(tournamentId: string, placement: TournamentPlacement, linkLabel?: string | null) {
  enqueueEngagement(ENDPOINT, { tournamentId, placement, kind: "click", linkLabel }, true);
}

// Wraps one tournament spot: an impression once half of it is on screen (once
// per page), and a click when one bubbles up to it. Bubble rather than capture,
// so a nested button that stops its own click (a Join button, a promo copy)
// isn't also counted as opening the event. Pass clicks={false} where the
// spot's own handler calls trackTournamentClick instead, and views={false}
// where an enclosing wrapper already counts the view (one per event-page tab).
export function TournamentTrack({
  tournamentId,
  placement,
  linkLabel,
  clicks = true,
  views = true,
  children,
}: {
  tournamentId: string;
  placement: TournamentPlacement;
  linkLabel?: string | null;
  clicks?: boolean;
  views?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const pathname = usePathname();

  useEffect(
    () =>
      views ? observeOnce(ref.current?.firstElementChild, () =>
        enqueueEngagement(ENDPOINT, { tournamentId, placement, kind: "impression", linkLabel }, false)
      ) : undefined,
    [tournamentId, placement, linkLabel, views, pathname]
  );

  return (
    <span
      ref={ref}
      className="contents"
      onClick={clicks ? () => trackTournamentClick(tournamentId, placement, linkLabel) : undefined}
    >
      {children}
    </span>
  );
}
