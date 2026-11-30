"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DE_WINNERS, DE_LOSERS, DE_GF, DE_QUALIFIER_WINNERS, DE_QUALIFIER_LOSERS,
  GROUP_STAGE_PREFIX, SWISS_STAGE, parseGroupNum,
  HYBRID_UB, HYBRID_LB, HYBRID_SF, HYBRID_GF, HYBRID8_UB, HYBRID8_LB, HYBRID8_SF, HYBRID8_GF,
} from "@/app/lib/bracket";
import { withBestOf, type BestOfFormat } from "@/app/lib/best-of-format";
import type { LiveBracketConfig } from "@/app/lib/bracket-reader";
import { SEBracketDisplay, DEBracketDisplay, DEQualifierBracketDisplay, type Team } from "./bracket-display";
import { HybridBracketDisplay } from "./hybrid-display";
import { SwissBracketDisplay } from "./swiss-display";
import { GroupStageClient } from "./group-stage-client";

const POLL_MS = 60_000;

export type LiveMatch = {
  id: string;
  round: number;
  match_number: number;
  stage: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number | null;
  away_score: number | null;
  started_at?: string | null;
  forfeit: boolean;
  best_of: number;
};

type Snapshot = { version: number; season_format: BestOfFormat; matches: Omit<LiveMatch, "best_of">[] } | null;

type Props = { live: LiveBracketConfig | null; initialMatches: LiveMatch[]; teams: Record<string, Team> } & (
  | { kind: "se"; stage: string }
  | { kind: "de" }
  | { kind: "deq" }
  | { kind: "hybrid"; variant: "12" | "8"; teamTitles: Record<string, string> }
  | { kind: "swiss"; isHybrid8: boolean; teamTitles: Record<string, string> }
  | { kind: "group"; groupNums: number[]; qualifiersPerGroup: number; topDirectQualifiers: number; teamTitles: Record<string, string> }
);

// `arg` is the SE stage or the hybrid variant, so the poll effect can depend on a
// string rather than on the props object.
function stageFilter(kind: Props["kind"], arg: string): (stage: string) => boolean {
  const among = (stages: string[]) => (s: string) => stages.includes(s);
  switch (kind) {
    case "se": return (s) => s === arg;
    case "de": return among([DE_WINNERS, DE_LOSERS, DE_GF]);
    case "deq": return among([DE_QUALIFIER_WINNERS, DE_QUALIFIER_LOSERS]);
    case "hybrid": return among(arg === "8"
      ? [HYBRID8_UB, HYBRID8_LB, HYBRID8_SF, HYBRID8_GF]
      : [HYBRID_UB, HYBRID_LB, HYBRID_SF, HYBRID_GF]);
    case "swiss": return (s) => s === SWISS_STAGE;
    case "group": return (s) => s.startsWith(GROUP_STAGE_PREFIX);
  }
}

async function rpc<T>(live: LiveBracketConfig, token: string, fn: string): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const res = await fetch(`${live.url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: live.apiKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
    cache: "no-store",
  });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, data: (await res.json()) as T };
}

// Each open tab asks Supabase for a single version number once a minute, and
// downloads the bracket only when it moved, so Vercel sees none of the polling.
// A change the cards can't absorb in place — a match added or removed (a stage
// generated, a bracket reset) or a team the page has no name for — falls back to
// one router.refresh(), since it can change which views the page renders.
function useLiveMatches(props: Props): LiveMatch[] {
  const { live, initialMatches, teams, kind } = props;
  const filterArg = props.kind === "se" ? props.stage : props.kind === "hybrid" ? props.variant : "";
  const router = useRouter();
  // Keyed on the server's array, so a router.refresh() hands the page fresh rows
  // and drops whatever the polls had swapped in on top of the old ones.
  const [polled, setPolled] = useState<{ base: LiveMatch[]; rows: LiveMatch[] } | null>(null);
  const state = useRef({ token: live?.token ?? "", version: live?.version ?? 0, busy: false });

  useEffect(() => {
    if (!live) return;
    state.current.version = Math.max(state.current.version, live.version);
    const keep = stageFilter(kind, filterArg);
    const ids = new Set(initialMatches.map((m) => m.id));

    const renewToken = async () => {
      const res = await fetch("/api/bracket-token", { cache: "no-store" });
      if (!res.ok) return false;
      state.current.token = ((await res.json()) as { token: string }).token;
      return true;
    };

    const call = async <T,>(fn: string): Promise<T | undefined> => {
      let r = await rpc<T>(live, state.current.token, fn);
      if (!r.ok && r.status === 401 && (await renewToken())) r = await rpc<T>(live, state.current.token, fn);
      return r.ok ? r.data : undefined;
    };

    const poll = async () => {
      if (document.hidden || state.current.busy) return;
      state.current.busy = true;
      try {
        const version = await call<number>("bracket_version");
        if (version === undefined || Number(version) === state.current.version) return;
        const snap = await call<Snapshot>("bracket_snapshot");
        if (!snap) return;
        state.current.version = Number(snap.version);

        const rows = snap.matches.filter((m) => keep(m.stage));
        const sameMatches = rows.length === ids.size && rows.every((m) => ids.has(m.id));
        const knownTeams = rows.every((m) =>
          (!m.home_team_id || m.home_team_id in teams) && (!m.away_team_id || m.away_team_id in teams));
        if (!sameMatches || !knownTeams) {
          router.refresh();
          return;
        }
        setPolled({ base: initialMatches, rows: withBestOf(rows, snap.season_format) });
      } catch {
        // A failed poll is retried on the next tick.
      } finally {
        state.current.busy = false;
      }
    };

    const id = setInterval(poll, POLL_MS);
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live, teams, router, kind, filterArg, initialMatches]);

  return polled && polled.base === initialMatches ? polled.rows : initialMatches;
}

export function LiveBracket(props: Props) {
  const matches = useLiveMatches(props);
  switch (props.kind) {
    case "se": return <SEBracketDisplay matches={matches} teams={props.teams} />;
    case "de": return <DEBracketDisplay matches={matches} teams={props.teams} />;
    case "deq": return <DEQualifierBracketDisplay matches={matches} teams={props.teams} />;
    case "hybrid": return <HybridBracketDisplay variant={props.variant} matches={matches} teams={props.teams} teamTitles={props.teamTitles} />;
    case "swiss": return <SwissBracketDisplay matches={matches} teams={props.teams} teamTitles={props.teamTitles} isHybrid8={props.isHybrid8} />;
    case "group": return (
      <GroupStageClient
        groupNums={props.groupNums}
        matches={matches.map((m) => ({ ...m, groupNum: parseGroupNum(m.stage)! }))}
        teams={props.teams}
        qualifiersPerGroup={props.qualifiersPerGroup}
        topDirectQualifiers={props.topDirectQualifiers}
        teamTitles={props.teamTitles}
      />
    );
  }
}
