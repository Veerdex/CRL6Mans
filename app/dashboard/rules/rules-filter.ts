import { normalizeTeamSize } from "@/app/lib/team-size";

export type RulesContext = {
  scope: "season" | "tournament";
  joinMode?: "players" | "teams" | null;
  teamAssignment?: "snake_draft" | "auto_balance" | null;
  hasPlayoffs?: boolean;
  minMmr2v2?: number | null;
  minMmr3v3?: number | null;
  /** Absent on the general rulebook, which isn't tied to one event's size. */
  teamSize?: number;
};

// The fixed league rulebook (/rules, /dashboard/rules): no event's settings,
// so no team size and no MMR line. An event's own Rules tab fills those in.
export const GENERAL_RULES_CONTEXT: RulesContext = { scope: "season" };

export function tournamentRulesContext(
  t: {
    join_mode: "players" | "teams";
    team_assignment: "snake_draft" | "auto_balance" | null;
    min_mmr_2v2: number | null;
    min_mmr_3v3: number | null;
    team_size: number | null;
  },
  hasPlayoffs: boolean
): RulesContext {
  // A minimum is only checked on the player sign-up path, so a team-mode event
  // reads as having none even if a stale value is still stored on the row —
  // {{MMR_NOTE}} sits in Section 2, which stays visible in both modes.
  const teamMode = t.join_mode === "teams";
  return {
    scope: "tournament",
    joinMode: t.join_mode,
    teamAssignment: t.team_assignment,
    hasPlayoffs,
    minMmr2v2: teamMode ? null : t.min_mmr_2v2,
    minMmr3v3: teamMode ? null : t.min_mmr_3v3,
    teamSize: normalizeTeamSize(t.team_size),
  };
}

// Keyed by the leading section/subsection number in each heading. A missing
// entry means "always visible." Section-level hides (e.g. "3") don't need to
// be mirrored on every child — each child that should follow suit lists its
// own equivalent predicate, since blocks are filtered independently.
const SECTION_VISIBILITY: Record<string, (ctx: RulesContext) => boolean> = {
  "3": (ctx) => ctx.joinMode !== "teams",
  "3.1": (ctx) => ctx.joinMode !== "teams",
  "3.2": (ctx) => ctx.joinMode !== "teams" && ctx.teamAssignment !== "auto_balance",
  "3.3": (ctx) => ctx.joinMode !== "teams" && ctx.teamAssignment !== "snake_draft",
  "3.4": (ctx) => ctx.joinMode !== "teams",
  "5.1": (ctx) => ctx.joinMode !== "teams",
  "5.2": (ctx) => ctx.joinMode !== "teams",
  "5.3": (ctx) => ctx.joinMode !== "teams",
  "5.4": (ctx) => ctx.joinMode !== "teams",
  "5.5": (ctx) => ctx.joinMode !== "teams" && ctx.hasPlayoffs !== false,
  "5.6": (ctx) => ctx.joinMode !== "players",
  "6": (ctx) => ctx.scope === "season",
  "6.1": (ctx) => ctx.scope === "season",
  "6.2": (ctx) => ctx.scope === "season",
  "7.2": (ctx) => ctx.scope === "season",
  "7.3": (ctx) => ctx.scope === "season",
};

// Sections are "# Section N" (older saved copies may use "##"), subsections "###".
const HEADING_RE = /^(#{1,3})\s+(?:Section\s+)?(\d+(?:\.\d+)?)\b/;
const MMR_NOTE_TOKEN = "{{MMR_NOTE}}";
const GAMEMODE_TOKEN = "{{GAMEMODE}}";

// Splits the document into blocks at every heading boundary, drops blocks
// whose section number fails its visibility rule, then reassembles the
// survivors with a "---" divider re-inserted between top-level sections
// (rather than trusting the original trailing dividers, which would go
// missing whenever the section carrying them gets filtered out).
export function filterRulesMarkdown(markdown: string, ctx: RulesContext): string {
  const blocks = markdown.split(/\n(?=#{1,3}\s)/);
  const kept: string[] = [];
  let sawTopLevel = false;

  for (const block of blocks) {
    const newlineIdx = block.indexOf("\n");
    const headingLine = newlineIdx === -1 ? block : block.slice(0, newlineIdx);
    const match = headingLine.match(HEADING_RE);
    const number = match?.[2] ?? null;
    const visible = number ? (SECTION_VISIBILITY[number]?.(ctx) ?? true) : true;
    if (!visible) continue;

    const isTopLevel = /^#{1,2}\s/.test(headingLine);
    const content = block.replace(/\n+---\s*$/, "").trim();
    if (isTopLevel) {
      if (sawTopLevel) kept.push("---");
      sawTopLevel = true;
    }
    kept.push(content);
  }

  const gamemode = ctx.teamSize ? `${ctx.teamSize}v${ctx.teamSize}` : "1v1, 2v2 or 3v3 — set by each event";
  let result = kept.join("\n\n").replaceAll(GAMEMODE_TOKEN, gamemode);

  const subject = ctx.scope === "tournament" ? "This tournament" : "This season";
  if (ctx.minMmr2v2 || ctx.minMmr3v3) {
    const reqs = [
      ctx.minMmr2v2 ? `**${ctx.minMmr2v2}** 2v2 peak MMR` : null,
      ctx.minMmr3v3 ? `**${ctx.minMmr3v3}** 3v3 peak MMR` : null,
    ]
      .filter(Boolean)
      .join(" or ");
    result = result.replace(MMR_NOTE_TOKEN, `${subject} requires at least ${reqs}.`);
  } else {
    // Section 2 already says a minimum is optional, so "none" needs no line.
    result = result.replace(new RegExp(`\\n*${MMR_NOTE_TOKEN.replace(/[{}]/g, "\\$&")}\\n*`), "\n\n");
  }

  return result;
}
