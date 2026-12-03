"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { SponsorEvent, SponsorEventKind, SponsorPlacement } from "./sponsor-engagement";
import { MAX_EVENTS_PER_BATCH } from "./sponsor-engagement";

type Queued = SponsorEvent & { path: string; search: string };

const queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  while (queue.length > 0) {
    const events = queue.splice(0, MAX_EVENTS_PER_BATCH);
    const body = JSON.stringify({ events });
    // sendBeacon survives the page unloading, which is exactly when an outbound
    // sponsor click happens.
    const sent = navigator.sendBeacon?.("/api/sponsor-events", new Blob([body], { type: "application/json" }));
    if (!sent) fetch("/api/sponsor-events", { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(() => {});
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

function enqueue(ev: SponsorEvent, now: boolean) {
  queue.push({ ...ev, path: location.pathname, search: location.search });
  if (now) flush();
  else if (!timer) timer = setTimeout(flush, 4000);
}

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

  useEffect(() => {
    const target = ref.current?.firstElementChild;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        enqueue({ sponsorId, placement, kind: "impression", tournamentId, linkLabel }, false);
        observer.disconnect();
      },
      { threshold: 0.5 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [sponsorId, placement, tournamentId, linkLabel, pathname]);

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
