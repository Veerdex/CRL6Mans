"use client";

import { MAX_EVENTS_PER_BATCH } from "./sponsor-engagement";

// One queue per endpoint, flushed with sendBeacon: it survives the page
// unloading, which is exactly when an outbound click happens.
const queues = new Map<string, object[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  for (const [endpoint, queue] of queues) {
    while (queue.length > 0) {
      const body = JSON.stringify({ events: queue.splice(0, MAX_EVENTS_PER_BATCH) });
      const sent = navigator.sendBeacon?.(endpoint, new Blob([body], { type: "application/json" }));
      if (!sent) fetch(endpoint, { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(() => {});
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

export function enqueueEngagement(endpoint: string, ev: object, now: boolean) {
  const queue = queues.get(endpoint) ?? [];
  queues.set(endpoint, queue);
  queue.push({ ...ev, path: location.pathname, search: location.search });
  if (now) flush();
  else if (!timer) timer = setTimeout(flush, 4000);
}

// Calls onSeen once at least half of `target` has been on screen.
export function observeOnce(target: Element | null | undefined, onSeen: () => void): () => void {
  if (!target || typeof IntersectionObserver === "undefined") return () => {};
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      onSeen();
      observer.disconnect();
    },
    { threshold: 0.5 }
  );
  observer.observe(target);
  return () => observer.disconnect();
}
