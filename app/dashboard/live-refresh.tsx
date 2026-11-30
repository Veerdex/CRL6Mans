"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { LiveReaderConfig } from "@/app/lib/bracket-reader";

// Polls a Supabase version function (scripts/live-refresh-migration.sql) as
// bracket_reader and re-renders the page with router.refresh() when the hash moves,
// so the polling itself never reaches Vercel. The poll on mount is the baseline;
// hidden tabs skip their turn and catch up when shown again.
export function LiveRefresh({
  live,
  fn,
  args,
  intervalMs,
}: {
  live: LiveReaderConfig | null;
  fn: string;
  args?: Record<string, string>;
  intervalMs: number;
}) {
  const router = useRouter();
  const body = JSON.stringify(args ?? {});

  useEffect(() => {
    if (!live) return;
    let token = live.token;
    let last: string | null | undefined;
    let busy = false;

    const call = () =>
      fetch(`${live.url}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: live.apiKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body,
        cache: "no-store",
      });

    const poll = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        let res = await call();
        if (res.status === 401) {
          const renew = await fetch("/api/bracket-token", { cache: "no-store" });
          if (!renew.ok) return;
          token = ((await renew.json()) as { token: string }).token;
          res = await call();
        }
        if (!res.ok) return;
        const version = (await res.json()) as string | null;
        const changed = last !== undefined && version !== last;
        last = version;
        if (changed) router.refresh();
      } catch {
        // A failed poll is retried on the next tick.
      } finally {
        busy = false;
      }
    };

    poll();
    const id = setInterval(poll, intervalMs);
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live, fn, body, intervalMs, router]);

  return null;
}
