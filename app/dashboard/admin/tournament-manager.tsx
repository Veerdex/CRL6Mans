"use client";

import { useState, useTransition } from "react";
import {
  createTournament,
  updateTournament,
  cancelTournament,
  activateTournament,
  completeTournament,
  openSignups,
  closeSignups,
  toggleEventVisibility,
  deleteEvent,
  type Tournament,
  type Season,
  type JoinMode,
  type TeamAssignment,
  type TournamentInput,
} from "./tournament-actions";
import { addBulkTournamentTestUsers } from "./league-actions";
import { ArchivePurgedNote, ExportEventButton } from "./export-event-button";
import {
  type SeasonFormatConfig,
  type PresetId,
  type StageSlotDef,
  type RoundBestOfConfig,
  TIER_ORDER,
  TIER_LABELS,
  BO_OPTIONS,
  DEFAULT_BEST_OF,
  applyBestOfCascade,
  getNumGroups,
  getDefaultGroupAdvancing,
  getDefaultGroupRounds,
  STAGE_SLOTS_BY_PRESET,
  bestOfBlocks,
  normalizeRoundBestOf,
  defaultStageBestOf,
  defaultRoundBestOfForPreset,
} from "@/app/dashboard/season/format-editor";
import { computeStageSchedule, type StageScheduleEntry, type BestOfBlock } from "@/app/dashboard/season/format-constants";

// STAGE_SLOTS_BY_PRESET is keyed by the strict PresetId union; form.preset/sf.preset
// are plain strings from DB rows, so every lookup goes through this guarded helper.
function slotsForPreset(preset: string): StageSlotDef[] {
  return STAGE_SLOTS_BY_PRESET[preset as PresetId] ?? [];
}

// One entry per best-of settings block, which is finer than one per stage: a DE
// bracket is one stage and two blocks (winners incl. grand final, losers).
function bestOfBlocksForPreset(preset: string): BestOfBlock[] {
  return slotsForPreset(preset).flatMap(bestOfBlocks);
}
import { LocalTime } from "@/app/dashboard/local-time";
import { draftKind, isSnakeDraft } from "@/app/lib/draft-order";

// ── Preset list ─────────────────────────────────────────────────────────────

const PRESETS: { id: string; name: string }[] = [
  { id: "single_elimination",             name: "Single Elimination" },
  { id: "double_elimination",             name: "Double Elimination" },
  { id: "group_single_elimination",       name: "Group → Single Elimination" },
  { id: "group_swiss_single_elimination", name: "Group → Swiss → SE" },
  { id: "group_swiss_double_elimination", name: "Group → Swiss → DE" },
  { id: "group_swiss_hybrid",            name: "Group → Swiss → Hybrid(12)" },
  { id: "group_swiss_hybrid_8",           name: "Group → Swiss → Hybrid(8)" },
  { id: "se_swiss_single_elimination",    name: "SE Qualifier → Swiss → SE" },
  { id: "de_swiss_single_elimination",    name: "DE Qualifier → Swiss → SE" },
];

const FORMAT_TEAM_DEFAULTS: Record<string, { min: string }> = {
  single_elimination:             { min: "4" },
  double_elimination:             { min: "4" },
  group_single_elimination:       { min: "8" },
  group_swiss_single_elimination: { min: "32" },
  group_swiss_double_elimination: { min: "24" },
  group_swiss_hybrid:            { min: "24" },
  group_swiss_hybrid_8:           { min: "16" },
  se_swiss_single_elimination:    { min: "32" },
  de_swiss_single_elimination:    { min: "32" },
};

function fmtDuration(minutes: number): string {
  if (minutes <= 0) return "—";
  if (minutes < 60) return `~${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `~${h}h` : `~${h}h ${m}m`;
}

function emptyStarts(preset: string): string[] {
  const count =
    preset === "single_elimination" || preset === "double_elimination" ? 1 :
    preset === "group_single_elimination" ? 2 : 3;
  return Array(count).fill("");
}

// New tournaments default every stage after the first to "Follow" — the admin only
// has to set the first stage's start, and the rest chain off it automatically.
function emptyFollow(preset: string): boolean[] {
  return emptyStarts(preset).map((_, i) => i > 0);
}

// ── Misc ─────────────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<Tournament["status"], string> = {
  scheduled: "bg-blue-900/40 border-blue-700/50 text-blue-300",
  active: "bg-emerald-900/40 border-emerald-700/50 text-emerald-300",
  completed: "bg-zinc-800 border-zinc-700 text-zinc-400",
  cancelled: "bg-red-900/30 border-red-800/40 text-red-400",
};

const GOLD_BADGE = "bg-amber-900/40 border-amber-600/50 text-amber-300";

function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

// Adds `minutes` to a datetime-local value, formatted back to a datetime-local value.
function addMinutesLocal(localValue: string, minutes: number): string {
  if (!localValue) return "";
  const d = new Date(localValue);
  if (isNaN(d.getTime())) return "";
  d.setMinutes(d.getMinutes() + minutes);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Resolves each stage's effective start: a "follow" stage is computed as the previous
// stage's (effective) start plus its estimated duration, chaining transitively so a
// change to stage 1 propagates through every downstream "follow" stage.
function computeEffectiveStarts(raw: string[], follow: boolean[], durations: StageScheduleEntry[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (i > 0 && follow[i]) {
      out.push(addMinutesLocal(out[i - 1] ?? "", durations[i - 1]?.estimatedMinutes ?? 0));
    } else {
      out.push(raw[i] ?? "");
    }
  }
  return out;
}

// Carries stage times across a preset change by matching on stage key rather than
// position, so Hybrid(12) → Hybrid(8) keeps every time and Group→SE → Group→Swiss→SE
// keeps the group start. Without this, opening the Format dropdown on a published
// tournament and saving writes stage_starts: null and blanks its whole schedule.
//
// Carried values come from the previous *effective* starts, not the raw inputs: a
// "follow" stage's raw field is whatever it last held, while its effective start is
// the time actually saved. Stage 0 falls back to the old first start when its key
// has no counterpart (Group→Swiss→SE becoming DE-Qual→Swiss→SE), because the
// tournament's start instant belongs to the tournament, not to whichever stage
// happens to lead it - and every downstream "follow" stage chains off that root,
// so leaving it blank silently blanks the entire schedule.
function remapStageStarts(
  prevStages: StageScheduleEntry[],
  prevStarts: string[],
  prevEffective: string[],
  prevFollow: boolean[],
  nextStages: StageScheduleEntry[],
): { starts: string[]; follow: boolean[] } {
  const byKey = new Map(
    prevStages.map((s, i) => [
      s.key,
      { start: prevEffective[i] || prevStarts[i] || "", follow: prevFollow[i] ?? false },
    ]),
  );
  const rootStart = prevEffective[0] || prevStarts[0] || "";
  const starts: string[] = [];
  const follow: boolean[] = [];
  nextStages.forEach((s, i) => {
    const kept = byKey.get(s.key);
    starts.push(kept?.start || (i === 0 ? rootStart : ""));
    follow.push(i > 0 && (kept ? kept.follow : true));
  });
  return { starts, follow };
}

function fmtLocalDT(localValue: string): string {
  if (!localValue) return "";
  const d = new Date(localValue);
  if (isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

// ── Form state ────────────────────────────────────────────────────────────────

type FormState = {
  name: string;
  overview: string;
  joinMode: JoinMode;
  teamAssignment: TeamAssignment;
  teamSize: string;
  minTeams: string;
  teamLimit: string;
  minMmr2v2: string;
  minMmr3v3: string;
  preset: string;
  roundBestOf: RoundBestOfConfig;
  groupSeedingMethod: "balanced" | "random";
  groupMaxAdvancing: string;
  groupRounds: string;
  draftOpenAt: string;
  draftCloseAt: string;
  draftStartAt: string;
  stageStarts: string[];
  stageFollow: boolean[];
  previewTeams: string;
  isTest: boolean;
  statsEnabled: boolean;
  sponsorId: string;
  designId: string;
  prize1st: string;
  prize2nd: string;
  prize3rd4th: string;
  sponsorPrize1st: string;
  sponsorPrize2nd: string;
  sponsorPrize3rd4th: string;
};

const EMPTY_FORM: FormState = {
  name: "",
  overview: "",
  joinMode: "players",
  teamAssignment: "snake_draft",
  teamSize: "3",
  minTeams: FORMAT_TEAM_DEFAULTS.single_elimination.min,
  teamLimit: "",
  minMmr2v2: "",
  minMmr3v3: "",
  preset: "single_elimination",
  roundBestOf: defaultRoundBestOfForPreset("single_elimination"),
  groupSeedingMethod: "balanced",
  groupMaxAdvancing: "",
  groupRounds: "",
  draftOpenAt: "",
  draftCloseAt: "",
  draftStartAt: "",
  stageStarts: [""],
  stageFollow: [false],
  previewTeams: "",
  isTest: false,
  statsEnabled: true,
  sponsorId: "",
  designId: "",
  prize1st: "",
  prize2nd: "",
  prize3rd4th: "",
  sponsorPrize1st: "",
  sponsorPrize2nd: "",
  sponsorPrize3rd4th: "",
};

const inputCls =
  "w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-indigo-500";
const labelCls = "block text-xs font-medium text-zinc-400 mb-1";

// ── Component ─────────────────────────────────────────────────────────────────

export function TournamentManager({
  tournaments,
  seasons,
  hasActive,
  testingMode = false,
  sponsors = [],
  designs = [],
}: {
  tournaments: Tournament[];
  seasons: Season[];
  hasActive: boolean;
  testingMode?: boolean;
  sponsors?: { id: string; name: string }[];
  designs?: { id: string; name: string }[];
}) {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Set while editing a running tournament: everything but its presentation and
  // the times that haven't happened yet is locked (updateLiveTournament).
  const [liveEdit, setLiveEdit] = useState<Tournament | null>(null);
  const [liveEditAt, setLiveEditAt] = useState(0);
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: "complete" | "cancel" } | null>(null);
  const [deleteConfirmKey, setDeleteConfirmKey] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const showFeedback = (msg: string, ok: boolean) => {
    setFeedback({ msg, ok });
    setTimeout(() => setFeedback(null), 5000);
  };

  const isPlayers = form.joinMode === "players";
  const hasGroupStage = [
    "group_single_elimination",
    "group_swiss_single_elimination",
    "group_swiss_double_elimination",
    "group_swiss_hybrid",
    "group_swiss_hybrid_8",
  ].includes(form.preset);
  const groupAdvancingFixed = [
    "group_swiss_single_elimination",
    "group_swiss_double_elimination",
    "group_swiss_hybrid",
    "group_swiss_hybrid_8",
  ].includes(form.preset);

  const teams = parseInt(form.minTeams) || 0;
  const groupMaxAdvParsed = form.groupMaxAdvancing ? parseInt(form.groupMaxAdvancing) || null : null;
  const groupRoundsParsed = form.groupRounds ? parseInt(form.groupRounds) || null : null;
  const stages = computeStageSchedule(form.preset, teams, groupMaxAdvParsed, form.roundBestOf, groupRoundsParsed);
  const previewCount = parseInt(form.previewTeams) || teams;
  const displayStages = computeStageSchedule(form.preset, previewCount, groupMaxAdvParsed, form.roundBestOf, groupRoundsParsed);
  // Durations come from displayStages (preview team count) so a "follow" stage's
  // computed start matches the estimate the admin is actually looking at.
  const effectiveStageStarts = computeEffectiveStarts(form.stageStarts, form.stageFollow, displayStages);

  // What the admin is about to save, in one line: the same first-start and projected
  // end the public tournament card will show, so the form can be checked without
  // reassembling twenty scattered controls in your head.
  const scheduleSummary = (() => {
    if (stages.length === 0) return null;
    const start = effectiveStageStarts[0];
    const lastStart = effectiveStageStarts[stages.length - 1];
    if (!start || !lastStart) return null;
    const lastDuration = (displayStages[stages.length - 1] ?? stages[stages.length - 1]).estimatedMinutes;
    return { start, end: addMinutesLocal(lastStart, lastDuration) };
  })();

  const buildInput = (): TournamentInput => {
    const trimmedRoundBestOf: RoundBestOfConfig = {};
    for (const block of bestOfBlocksForPreset(form.preset)) {
      trimmedRoundBestOf[block.key] = form.roundBestOf[block.key] ?? defaultStageBestOf(block.kind);
    }
    const season_format: SeasonFormatConfig = {
      preset: form.preset as SeasonFormatConfig["preset"],
      roundBestOf: trimmedRoundBestOf,
    };
    if (hasGroupStage) {
      season_format.groupSeedingMethod = form.groupSeedingMethod;
      if (!groupAdvancingFixed) {
        const parsed = form.groupMaxAdvancing ? parseInt(form.groupMaxAdvancing) : null;
        season_format.groupMaxAdvancing = parsed && !isNaN(parsed) ? parsed : null;
      }
      const parsedRounds = form.groupRounds ? parseInt(form.groupRounds) : null;
      season_format.groupRounds = parsedRounds && !isNaN(parsedRounds) ? parsedRounds : null;
    }

    const stage_starts: Record<string, string> = {};
    stages.forEach((s, i) => {
      const iso = localInputToIso(effectiveStageStarts[i] ?? "");
      if (iso) stage_starts[s.key] = iso;
    });

    const season_start_at = localInputToIso(effectiveStageStarts[0] ?? "");

    return {
      name: form.name,
      overview: form.overview,
      min_teams: parseInt(form.minTeams) || 0,
      team_limit: form.teamLimit ? parseInt(form.teamLimit) || null : null,
      team_size: parseInt(form.teamSize) || 3,
      join_mode: form.joinMode,
      team_assignment: isPlayers ? form.teamAssignment : null,
      draft_open_at: localInputToIso(form.draftOpenAt),
      draft_close_at: localInputToIso(form.draftCloseAt),
      draft_start_at: isPlayers ? localInputToIso(form.draftStartAt) : null,
      season_start_at,
      season_format,
      stage_starts: Object.keys(stage_starts).length > 0 ? stage_starts : null,
      match_spacing_min: null,
      match_deadline_day: null,
      match_play_day: null,
      match_play_hour: null,
      min_mmr_2v2: form.minMmr2v2 ? parseInt(form.minMmr2v2) || null : null,
      min_mmr_3v3: form.minMmr3v3 ? parseInt(form.minMmr3v3) || null : null,
      is_test: form.isTest,
      stats_enabled: form.statsEnabled,
      sponsor_id: form.sponsorId || null,
      design_id: form.designId || null,
      prize_1st: form.prize1st ? parseInt(form.prize1st) || null : null,
      prize_2nd: form.prize2nd ? parseInt(form.prize2nd) || null : null,
      prize_3rd4th: form.prize3rd4th ? parseInt(form.prize3rd4th) || null : null,
      sponsor_prize_1st: form.sponsorPrize1st ? parseInt(form.sponsorPrize1st) || null : null,
      sponsor_prize_2nd: form.sponsorPrize2nd ? parseInt(form.sponsorPrize2nd) || null : null,
      sponsor_prize_3rd4th: form.sponsorPrize3rd4th ? parseInt(form.sponsorPrize3rd4th) || null : null,
    };
  };

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setLiveEdit(null);
  };

  const live = !!liveEdit;
  const timePassed = (iso: string | null | undefined) => !!iso && new Date(iso).getTime() <= liveEditAt;
  const draftStartLocked = !!liveEdit && (
    !!liveEdit.teams_formed_at || !!liveEdit.bracket_generated_at || timePassed(liveEdit.draft_start_at)
  );
  const stageLocked = (key: string) => !!liveEdit && timePassed(liveEdit.stage_starts?.[key]);
  const lockCls = "[&_:disabled]:opacity-50 [&_:disabled]:cursor-not-allowed";

  const validateDates = (): string | null => {
    const openAt  = form.draftOpenAt  ? new Date(form.draftOpenAt)  : null;
    const closeAt = form.draftCloseAt ? new Date(form.draftCloseAt) : null;
    const draftAt = isPlayers && form.draftStartAt ? new Date(form.draftStartAt) : null;
    const draftLabel = form.teamAssignment === "auto_balance" ? "Teams auto-formed" : "Draft start";

    if (openAt && closeAt && closeAt <= openAt)
      return "Sign-ups must close after they open.";
    if (closeAt && draftAt && draftAt <= closeAt)
      return `${draftLabel} must be after sign-ups close.`;

    // Stage start ordering (use displayStages for durations so warnings match what admin sees)
    const stageInfos = stages.map((s, i) => ({
      label: s.label,
      estimatedMinutes: (displayStages[i] ?? s).estimatedMinutes,
      start: effectiveStageStarts[i] ? new Date(effectiveStageStarts[i]) : null,
    }));

    const firstStart = stageInfos[0]?.start;
    if (firstStart) {
      const regEnd = draftAt ?? closeAt;
      if (regEnd && firstStart <= regEnd)
        return `${stageInfos[0].label} must start after ${draftAt ? "the draft" : "sign-ups close"}.`;
    }

    for (let i = 1; i < stageInfos.length; i++) {
      if (form.stageFollow[i]) continue; // computed from the previous stage, always valid by construction
      const prev = stageInfos[i - 1];
      const curr = stageInfos[i];
      if (curr.start && !prev.start)
        return `${prev.label} needs a start time before ${curr.label} can be scheduled.`;
      if (curr.start && prev.start) {
        const prevEnd = new Date(prev.start.getTime() + prev.estimatedMinutes * 60_000);
        if (curr.start <= prevEnd)
          return `${curr.label} must start after ${prev.label} ends (est. ${fmtDuration(prev.estimatedMinutes)}).`;
      }
    }

    return null;
  };

  const handleSubmit = () => {
    const dateError = validateDates();
    if (dateError) return showFeedback(dateError, false);
    const input = buildInput();
    startTransition(async () => {
      const res = editingId
        ? await updateTournament(editingId, input)
        : await createTournament(input);
      if (res.error) return showFeedback(res.error, false);
      showFeedback(res.message ?? "Saved.", true);
      resetForm();
    });
  };

  const handleEdit = (t: Tournament) => {
    setEditingId(t.id);
    setLiveEdit(t.status === "active" ? t : null);
    setLiveEditAt(Date.now());
    const fmt = t.season_format as SeasonFormatConfig | null;
    const preset = fmt?.preset ?? "single_elimination";
    const tTeams = t.min_teams || 0;
    const tBof = { ...defaultRoundBestOfForPreset(preset as PresetId), ...normalizeRoundBestOf(fmt?.roundBestOf) };
    const tGroupAdv = fmt?.groupMaxAdvancing ?? null;
    const tGroupRounds = fmt?.groupRounds ?? null;
    const tStages = computeStageSchedule(preset, tTeams, tGroupAdv, tBof, tGroupRounds);
    const savedStarts = (t as { stage_starts?: Record<string, string> | null }).stage_starts ?? null;

    // Restore Follow state: if a saved stage start matches what the previous stage's
    // (saved start + estimated duration) formula would produce, treat it as chained.
    const inferredFollow = tStages.map((s, i) => {
      if (i === 0 || !savedStarts) return false;
      const prevIso = savedStarts[tStages[i - 1].key];
      const curIso = savedStarts[s.key];
      if (!prevIso || !curIso) return false;
      const prevEndMs = new Date(prevIso).getTime() + tStages[i - 1].estimatedMinutes * 60_000;
      return Math.abs(new Date(curIso).getTime() - prevEndMs) < 60_000;
    });

    setForm({
      name: t.name,
      overview: t.overview ?? "",
      joinMode: t.join_mode,
      teamAssignment: t.team_assignment ?? "snake_draft",
      teamSize: String(t.team_size ?? 3),
      minTeams: t.min_teams ? String(t.min_teams) : "",
      teamLimit: t.team_limit ? String(t.team_limit) : "",
      preset,
      roundBestOf: tBof,
      groupSeedingMethod: fmt?.groupSeedingMethod ?? "balanced",
      groupMaxAdvancing: fmt?.groupMaxAdvancing != null ? String(fmt.groupMaxAdvancing) : "",
      groupRounds: fmt?.groupRounds != null ? String(fmt.groupRounds) : "",
      draftOpenAt: isoToLocalInput(t.draft_open_at),
      draftCloseAt: isoToLocalInput(t.draft_close_at),
      draftStartAt: isoToLocalInput(t.draft_start_at),
      stageStarts: tStages.map(s => isoToLocalInput(savedStarts?.[s.key] ?? null)),
      stageFollow: inferredFollow,
      previewTeams: "",
      minMmr2v2: t.min_mmr_2v2 ? String(t.min_mmr_2v2) : "",
      minMmr3v3: t.min_mmr_3v3 ? String(t.min_mmr_3v3) : "",
      isTest: t.is_test ?? false,
      statsEnabled: t.stats_enabled ?? true,
      sponsorId: t.sponsor_id ?? "",
      designId: t.design_id ?? "",
      prize1st: t.prize_1st ? String(t.prize_1st) : "",
      prize2nd: t.prize_2nd ? String(t.prize_2nd) : "",
      prize3rd4th: t.prize_3rd4th ? String(t.prize_3rd4th) : "",
      sponsorPrize1st: t.sponsor_prize_1st ? String(t.sponsor_prize_1st) : "",
      sponsorPrize2nd: t.sponsor_prize_2nd ? String(t.sponsor_prize_2nd) : "",
      sponsorPrize3rd4th: t.sponsor_prize_3rd4th ? String(t.sponsor_prize_3rd4th) : "",
    });
    setFeedback(null);
  };

  const handleToggleFollow = (i: number) => {
    setForm((f) => {
      const nextFollow = [...f.stageFollow];
      nextFollow[i] = !nextFollow[i];
      let nextStarts = f.stageStarts;
      if (!nextFollow[i]) {
        // Turning off: snapshot the last computed value so the field doesn't go blank.
        const computed = computeEffectiveStarts(f.stageStarts, f.stageFollow, displayStages);
        nextStarts = [...f.stageStarts];
        nextStarts[i] = computed[i] || nextStarts[i];
      }
      return { ...f, stageFollow: nextFollow, stageStarts: nextStarts };
    });
  };

  const run = (fn: () => Promise<{ ok?: boolean; error?: string; message?: string }>) => {
    startTransition(async () => {
      const res = await fn();
      if (res.error) return showFeedback(res.error, false);
      showFeedback(res.message ?? "Done.", true);
      setConfirm(null);
    });
  };

  const hiddenBadge = (
    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border bg-zinc-800 border-zinc-700 text-zinc-500">
      hidden
    </span>
  );

  return (
    <div className="space-y-8">
      {/* Create / edit form */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">
          {live ? "Edit Running Tournament" : editingId ? "Edit Tournament" : "Schedule a Tournament"}
        </h3>
        {live && (
          <p className="text-xs text-amber-300/90 bg-amber-950/30 border border-amber-900/50 rounded-lg px-3 py-2">
            This tournament is running, so its format, teams, sign-ups and switches are locked.
            You can change its name, overview, sponsor, prize pool, and any time that hasn&rsquo;t passed yet.
            Moving the first stage also moves its opening matches. A later stage&rsquo;s time only changes
            what players see: its matches still open when the stage before finishes, unless you set a
            round time in Scheduling.
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={labelCls}>Name</label>
            <input
              className={inputCls}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Summer League 2026"
            />
          </div>

          <div className="sm:col-span-2">
            <label className={labelCls}>Overview</label>
            <textarea
              rows={6}
              className={`${inputCls} font-mono leading-relaxed resize-y`}
              value={form.overview}
              onChange={(e) => setForm({ ...form, overview: e.target.value })}
              placeholder={"Markdown. Shows at the top of the tournament's Overview tab.\n\n## Welcome\n\n- **Entry:** free\n- **Prize pool:** 3000 coins"}
            />
          </div>

          <fieldset disabled={live} className={`contents ${lockCls}`}>
          <div>
            <label className={labelCls}>Format</label>
            <select
              className={inputCls}
              value={form.preset}
              onChange={(e) => {
                const p = e.target.value;
                const d = FORMAT_TEAM_DEFAULTS[p] ?? { min: "4" };
                const nextStages = computeStageSchedule(
                  p, parseInt(d.min) || 0, groupMaxAdvParsed, form.roundBestOf, groupRoundsParsed,
                );
                const carried = remapStageStarts(
                  stages, form.stageStarts, effectiveStageStarts, form.stageFollow, nextStages,
                );
                setForm(f => ({
                  ...f,
                  preset: p,
                  // Only fill in the format's default field size when the admin hasn't
                  // set one of their own - the dropdown must not overwrite a typed value.
                  minTeams:
                    !f.minTeams || f.minTeams === (FORMAT_TEAM_DEFAULTS[f.preset]?.min ?? "4")
                      ? d.min
                      : f.minTeams,
                  stageStarts: nextStages.length > 0 ? carried.starts : emptyStarts(p),
                  stageFollow: nextStages.length > 0 ? carried.follow : emptyFollow(p),
                  // Re-seed slots for the new preset, preserving values for slot
                  // keys shared with the previous preset (e.g. "single_elimination").
                  roundBestOf: { ...defaultRoundBestOfForPreset(p as PresetId), ...f.roundBestOf },
                }));
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelCls}>Min teams</label>
            <input
              type="number"
              min={0}
              className={inputCls}
              value={form.minTeams ?? ""}
              onChange={(e) => setForm({ ...form, minTeams: e.target.value })}
              placeholder={FORMAT_TEAM_DEFAULTS[form.preset]?.min ?? "4"}
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              Also the field size the stage schedule below is built for.
            </p>
          </div>

          <div>
            <label className={labelCls}>Max teams (optional)</label>
            <input
              type="number"
              min={0}
              className={inputCls}
              value={form.teamLimit}
              onChange={(e) => setForm({ ...form, teamLimit: e.target.value })}
              placeholder="No cap"
            />
          </div>

          <div>
            <label className={labelCls}>Team size</label>
            <select
              className={inputCls}
              value={form.teamSize}
              onChange={(e) => {
                const size = e.target.value;
                // A 1v1 team is its own captain, so there is nothing left to
                // pick — the server rejects the combination, and leaving it
                // selected would render the dropdown blank.
                setForm({
                  ...form,
                  teamSize: size,
                  teamAssignment: size === "1" ? "auto_balance" : form.teamAssignment,
                });
              }}
            >
              <option value="3">3v3</option>
              <option value="2">2v2</option>
              <option value="1">1v1</option>
            </select>
          </div>

          <div>
            <label className={labelCls}>Who signs up?</label>
            <select
              className={inputCls}
              value={form.joinMode}
              onChange={(e) => setForm({ ...form, joinMode: e.target.value as JoinMode })}
            >
              <option value="players">Players (individual)</option>
              <option value="teams">Teams (pre-formed)</option>
            </select>
          </div>

          {isPlayers && (
            <div>
              <label className={labelCls}>Team formation</label>
              <select
                className={inputCls}
                value={form.teamAssignment}
                onChange={(e) => setForm({ ...form, teamAssignment: e.target.value as TeamAssignment })}
              >
                {form.teamSize !== "1" && (
                  <option value="snake_draft">{isSnakeDraft(Number(form.teamSize)) ? "Snake draft" : "Draft"} (captains pick)</option>
                )}
                <option value="auto_balance">Auto-balance by MMR</option>
              </select>
            </div>
          )}

          {isPlayers && (
            <>
              <div>
                <label className={labelCls}>Min 2v2 MMR requirement (optional)</label>
                <input
                  type="number"
                  min={0}
                  max={3000}
                  className={inputCls}
                  value={form.minMmr2v2}
                  onChange={(e) => setForm({ ...form, minMmr2v2: e.target.value })}
                  placeholder="No minimum"
                />
              </div>

              <div>
                <label className={labelCls}>Min 3v3 MMR requirement (optional)</label>
                <input
                  type="number"
                  min={0}
                  max={3000}
                  className={inputCls}
                  value={form.minMmr3v3}
                  onChange={(e) => setForm({ ...form, minMmr3v3: e.target.value })}
                  placeholder="No minimum"
                />
              </div>
            </>
          )}
          </fieldset>

          <div>
            <label className={labelCls}>Sponsor / Design (optional)</label>
            <select
              className={inputCls}
              value={form.sponsorId ? `sponsor:${form.sponsorId}` : form.designId ? `design:${form.designId}` : ""}
              onChange={(e) => {
                const [type, id] = e.target.value.split(":");
                setForm({
                  ...form,
                  sponsorId: type === "sponsor" ? id : "",
                  designId: type === "design" ? id : "",
                });
              }}
            >
              <option value="">None</option>
              {sponsors.length > 0 && (
                <optgroup label="Sponsors">
                  {sponsors.map((s) => (
                    <option key={s.id} value={`sponsor:${s.id}`}>{s.name}</option>
                  ))}
                </optgroup>
              )}
              {designs.length > 0 && (
                <optgroup label="Designs">
                  {designs.map((d) => (
                    <option key={d.id} value={`design:${d.id}`}>{d.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <fieldset disabled={live} className={`contents ${lockCls}`}>
          <div>
            <label className={labelCls}>{isPlayers ? "Sign-ups open" : "Team registration opens"}</label>
            <input type="datetime-local" className={inputCls} value={form.draftOpenAt}
              onChange={(e) => setForm({ ...form, draftOpenAt: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>{isPlayers ? "Sign-ups close" : "Team registration closes"}</label>
            <input type="datetime-local" className={inputCls} value={form.draftCloseAt}
              onChange={(e) => setForm({ ...form, draftCloseAt: e.target.value })} />
          </div>
          </fieldset>
          {isPlayers && (
            <fieldset disabled={draftStartLocked} className={`contents ${lockCls}`}>
            <div>
              <label className={labelCls}>
                {form.teamAssignment === "auto_balance" ? "Teams auto-formed at" : "Draft starts"}
              </label>
              <input type="datetime-local" className={inputCls} value={form.draftStartAt}
                onChange={(e) => setForm({ ...form, draftStartAt: e.target.value })} />
            </div>
            </fieldset>
          )}

          <fieldset disabled={live} className={`contents ${lockCls}`}>
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between bg-zinc-800/60 border border-zinc-700 rounded-lg px-3 py-2.5">
              <div>
                <p className="text-xs font-medium text-zinc-300">Test Tournament</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {form.isTest
                    ? "ON — hidden from players, no stats kept, no Westside Wages; staff can still export the result"
                    : "OFF — real tournament, results archived and Westside Wages awarded"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setForm({ ...form, isTest: !form.isTest })}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 transition-colors duration-200 focus:outline-none ${
                  form.isTest ? "bg-amber-600 border-amber-600" : "bg-zinc-700 border-zinc-700"
                }`}
                role="switch"
                aria-checked={form.isTest}
              >
                <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform duration-200 ${form.isTest ? "translate-x-4" : "translate-x-0"}`} />
              </button>
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between bg-zinc-800/60 border border-zinc-700 rounded-lg px-3 py-2.5">
              <div>
                <p className="text-xs font-medium text-zinc-300">Track Stats</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {form.statsEnabled
                    ? "ON — captains upload replays; Stats tab and podium stat leaders shown"
                    : "OFF — captains just report the series score; no Stats tab, no stat leaders"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setForm({ ...form, statsEnabled: !form.statsEnabled })}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 transition-colors duration-200 focus:outline-none ${
                  form.statsEnabled ? "bg-indigo-600 border-indigo-600" : "bg-zinc-700 border-zinc-700"
                }`}
                role="switch"
                aria-checked={form.statsEnabled}
              >
                <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform duration-200 ${form.statsEnabled ? "translate-x-4" : "translate-x-0"}`} />
              </button>
            </div>
          </div>
          </fieldset>
        </div>

        <fieldset disabled={live} className={`space-y-4 min-w-0 ${lockCls}`}>
        {/* Group stage settings */}
        {hasGroupStage && (
          <div className="bg-zinc-800 border border-zinc-700 rounded-xl p-4 space-y-3">
            <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Group Stage Settings</p>
            <div>
              <p className="text-xs text-zinc-500 mb-2">Team seeding</p>
              <div className="flex gap-2">
                {(["balanced", "random"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, groupSeedingMethod: m }))}
                    className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${
                      form.groupSeedingMethod === m
                        ? "border-indigo-500 bg-indigo-900/50 text-white"
                        : "border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-600"
                    }`}
                  >
                    {m === "balanced" ? "Balanced (by MMR)" : "Random"}
                  </button>
                ))}
              </div>
            </div>
            {!groupAdvancingFixed ? (
              <div>
                <p className="text-xs text-zinc-500 mb-1">Max teams advancing (leave blank for default)</p>
                <input
                  type="number"
                  value={form.groupMaxAdvancing}
                  onChange={(e) => setForm(f => ({ ...f, groupMaxAdvancing: e.target.value }))}
                  placeholder={String(getDefaultGroupAdvancing(parseInt(form.minTeams) || 8))}
                  className="w-24 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 [appearance:textfield]"
                />
                <p className="text-[10px] text-zinc-600 mt-1">
                  Must be a multiple of {getNumGroups(parseInt(form.minTeams) || 8)} (number of groups)
                </p>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">Advancing is fixed by this format.</p>
            )}
            <div>
              <p className="text-xs text-zinc-500 mb-1">
                Group rounds{" "}
                <span className="text-zinc-600">
                  (default {getDefaultGroupRounds(parseInt(form.minTeams) || 8)} · rounded up to a full round-robin pass)
                </span>
              </p>
              <input
                type="number"
                value={form.groupRounds}
                onChange={(e) => setForm(f => ({ ...f, groupRounds: e.target.value }))}
                placeholder={String(getDefaultGroupRounds(parseInt(form.minTeams) || 8))}
                className="w-24 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 [appearance:textfield]"
              />
            </div>
          </div>
        )}

        </fieldset>

        {/* Prize pool — stays editable while live: payouts and career points are
            only read from it when the tournament completes. */}
        <div className="bg-zinc-800 border border-zinc-700 rounded-xl p-4 space-y-3">
          <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Prize Pool (optional)</p>
          {([
            ["League", ["prize1st", "prize2nd", "prize3rd4th"]],
            ["Sponsor (added on top)", ["sponsorPrize1st", "sponsorPrize2nd", "sponsorPrize3rd4th"]],
          ] as const).map(([group, keys]) => (
            <div key={group} className="space-y-2">
              <p className="text-xs text-zinc-500">{group}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {keys.map((key, i) => (
                  <div key={key}>
                    <label className={labelCls}>{["1st place", "2nd place", "3rd-4th place (each)"][i]}</label>
                    <input
                      type="number"
                      min={0}
                      className={inputCls}
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                      placeholder="0"
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-zinc-500">
            Players only see the combined amount per placement, and career points use the combined pool.
          </p>
        </div>

        <fieldset disabled={live} className={`space-y-4 min-w-0 ${lockCls}`}>
        {/* Best Of settings — one block per independently-configurable bracket */}
        {bestOfBlocksForPreset(form.preset).map((slot) => {
          const slotConfig = form.roundBestOf[slot.key] ?? defaultStageBestOf(slot.kind);
          return (
            <div key={slot.key} className="bg-zinc-800 border border-zinc-700 rounded-xl p-4 space-y-3">
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">{slot.label} — Best Of</p>
              {slotConfig.mode === "flat" ? (
                <div className="flex items-center gap-4">
                  <span className="text-xs text-zinc-500 w-24 sm:w-36 shrink-0">Every match</span>
                  <div className="flex gap-2">
                    {BO_OPTIONS.map((bo) => (
                      <button
                        key={bo}
                        type="button"
                        onClick={() => setForm(f => ({ ...f, roundBestOf: { ...f.roundBestOf, [slot.key]: { mode: "flat", value: bo } } }))}
                        className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${
                          slotConfig.value === bo
                            ? "border-indigo-500 bg-indigo-900/50 text-white"
                            : "border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-600"
                        }`}
                      >
                        <span className="sm:hidden">{bo}</span>
                        <span className="hidden sm:inline">BO{bo}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                TIER_ORDER.map((tier) => (
                  <div key={tier} className="flex items-center gap-4">
                    <span className="text-xs text-zinc-500 w-24 sm:w-36 shrink-0">{TIER_LABELS[tier]}</span>
                    <div className="flex gap-2">
                      {BO_OPTIONS.map((bo) => (
                        <button
                          key={bo}
                          type="button"
                          onClick={() => setForm(f => {
                            const existing = f.roundBestOf[slot.key];
                            const currentTiers = existing?.mode === "tiered" ? existing.tiers : DEFAULT_BEST_OF;
                            return { ...f, roundBestOf: { ...f.roundBestOf, [slot.key]: { mode: "tiered", tiers: applyBestOfCascade(currentTiers, tier, bo) } } };
                          })}
                          className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${
                            slotConfig.tiers[tier] === bo
                              ? "border-indigo-500 bg-indigo-900/50 text-white"
                              : "border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-600"
                          }`}
                        >
                          <span className="sm:hidden">{bo}</span>
                          <span className="hidden sm:inline">BO{bo}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
        </fieldset>

        {/* Stage schedule */}
        {stages.length > 0 && (
          <div className="bg-zinc-800 border border-zinc-700 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Stage Schedule</p>
              <div className="flex items-center gap-2">
                <label className="text-xs text-zinc-500 shrink-0">Build schedule for</label>
                <input
                  type="number"
                  min={2}
                  disabled={live}
                  value={form.previewTeams}
                  onChange={(e) => setForm(f => ({ ...f, previewTeams: e.target.value }))}
                  placeholder={String(previewCount || "—")}
                  className="w-20 bg-zinc-700 border border-zinc-600 rounded-lg px-2 py-1 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 [appearance:textfield]"
                />
                <span className="text-xs text-zinc-500 shrink-0">teams</span>
              </div>
            </div>
            <div className="space-y-2">
              {stages.map((stage, i) => {
                const display = displayStages[i] ?? stage;
                const prevDisplay = i > 0 ? (displayStages[i - 1] ?? stages[i - 1]) : null;
                const follows = form.stageFollow[i] ?? false;
                const prevStart = i > 0 && effectiveStageStarts[i - 1] ? new Date(effectiveStageStarts[i - 1]) : null;
                const prevEnd = prevStart && prevDisplay
                  ? new Date(prevStart.getTime() + prevDisplay.estimatedMinutes * 60_000)
                  : null;
                const thisStart = effectiveStageStarts[i] ? new Date(effectiveStageStarts[i]) : null;
                const tooEarly = !follows && !!(thisStart && prevEnd && thisStart <= prevEnd);

                return (
                  <fieldset key={stage.key} disabled={stageLocked(stage.key)} className={`min-w-0 ${lockCls}`}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-zinc-400 w-24 shrink-0">{stage.label}</span>

                      {i > 0 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={follows}
                            onClick={() => handleToggleFollow(i)}
                            className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 transition-colors duration-200 focus:outline-none ${
                              follows ? "bg-indigo-600 border-indigo-600" : "bg-zinc-700 border-zinc-700"
                            }`}
                          >
                            <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform duration-200 ${follows ? "translate-x-4" : "translate-x-0"}`} />
                          </button>
                          <span className="text-xs text-zinc-500 shrink-0">
                            Follow {stages[i - 1].label}
                            {follows && effectiveStageStarts[i] && (
                              <span className="text-zinc-500 ml-1">→ {fmtLocalDT(effectiveStageStarts[i])}</span>
                            )}
                          </span>
                        </div>
                      )}

                      {!follows && (
                        <input
                          type="datetime-local"
                          value={form.stageStarts[i] ?? ""}
                          onChange={(e) => {
                            const next = [...form.stageStarts];
                            next[i] = e.target.value;
                            setForm(f => ({ ...f, stageStarts: next }));
                          }}
                          className={`flex-1 bg-zinc-800 border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                            tooEarly ? "border-red-500" : "border-zinc-700"
                          }`}
                        />
                      )}
                      <span className="text-xs text-zinc-500 shrink-0 w-16 text-right ml-auto">
                        {fmtDuration(display.estimatedMinutes)}
                      </span>
                    </div>
                    {tooEarly && prevEnd && prevDisplay && (
                      <p className="text-xs text-red-400 mt-1 ml-26">
                        Must start after {stages[i - 1].label} ends (est. {fmtDuration(prevDisplay.estimatedMinutes)}).
                      </p>
                    )}
                  </fieldset>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-600">
              Durations are estimated from the Best Of settings at this team count, and a
              &ldquo;Follow&rdquo; stage is <em>saved</em> at the time computed here &mdash; so this number
              changes the schedule you write, not just the preview. Defaults to Min teams.
              Leave a start blank for no scheduled time.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-zinc-800/60 border border-zinc-700 rounded-lg px-3 py-2 text-xs">
          <span className="text-zinc-500 uppercase tracking-wider font-semibold">Summary</span>
          <span className="text-zinc-300">{form.name.trim() || "Untitled"}</span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-300">
            {teams || "—"} teams of {form.teamSize}, {form.joinMode === "players"
              ? form.teamAssignment === "auto_balance" ? "auto-balanced" : draftKind(Number(form.teamSize))
              : "pre-formed teams"}
          </span>
          {previewCount !== teams && (
            <span className="text-zinc-500">(times built for {previewCount})</span>
          )}
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-300">
            {PRESETS.find((p) => p.id === form.preset)?.name ?? form.preset}
          </span>
          <span className="text-zinc-600">·</span>
          {scheduleSummary ? (
            <span className="text-zinc-300">
              {fmtLocalDT(scheduleSummary.start)} → {fmtLocalDT(scheduleSummary.end)}{" "}
              <span className="text-zinc-500">(est.)</span>
            </span>
          ) : (
            <span className="text-amber-400">No stage times set</span>
          )}
          {form.isTest && <span className="text-amber-400">· Test</span>}
          {!form.statsEnabled && <span className="text-zinc-500">· No stats</span>}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleSubmit}
            disabled={isPending}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {editingId ? "Save changes" : "Schedule tournament"}
          </button>
          {editingId && (
            <button onClick={resetForm} disabled={isPending}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium rounded-lg transition-colors">
              Cancel edit
            </button>
          )}
          {feedback && (
            <span className={`text-sm ${feedback.ok ? "text-emerald-400" : "text-red-400"}`}>
              {feedback.msg}
            </span>
          )}
        </div>
      </div>

      {/* Tournaments list */}
      {(() => {
        if (tournaments.length === 0 && seasons.length === 0)
          return <p className="text-zinc-500 text-sm">No tournaments yet.</p>;

        const activeTournament = tournaments.find((t) => t.status === "active") ?? null;
        const scheduledTournaments = tournaments
          .filter((t) => t.status === "scheduled")
          .sort((a, b) => {
            const aDate = a.season_start_at ?? a.draft_open_at ?? a.created_at;
            const bDate = b.season_start_at ?? b.draft_open_at ?? b.created_at;
            return new Date(aDate ?? 0).getTime() - new Date(bDate ?? 0).getTime();
          });
        const endedTournaments = tournaments.filter(
          (t) => t.status === "completed" || t.status === "cancelled"
        );

        const renderDetail = (t: Tournament) => {
          const summary = t.summary;
          const sf = t.season_format as SeasonFormatConfig | null;
          const savedStarts = (t as { stage_starts?: Record<string, string> | null }).stage_starts ?? null;
          const tStages = sf?.preset
            ? computeStageSchedule(
                sf.preset,
                t.min_teams || 0,
                sf.groupMaxAdvancing ?? null,
                { ...defaultRoundBestOfForPreset(sf.preset as PresetId), ...normalizeRoundBestOf(sf.roundBestOf) },
                sf.groupRounds ?? null,
              )
            : [];

          return (
            <div className="flex items-start gap-3 flex-wrap">
              <div className="flex-1 min-w-0">
                <p className="text-xs text-zinc-500 mt-1">
                  {t.join_mode === "teams"
                    ? "Team sign-ups"
                    : t.team_assignment === "auto_balance"
                    ? "Player sign-ups · auto-balance"
                    : `Player sign-ups · ${draftKind(t.team_size ?? 3)}`}
                  {` · ${t.team_size ?? 3}v${t.team_size ?? 3}`}
                  {t.min_teams > 0 && ` · min ${t.min_teams} teams`}
                  {t.team_limit ? ` · max ${t.team_limit} teams` : ""}
                </p>
                <div className="text-xs text-zinc-500 mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1">
                  <span>{t.join_mode === "teams" ? "Reg open" : "Open"}: <LocalTime iso={t.draft_open_at} /></span>
                  <span>{t.join_mode === "teams" ? "Reg close" : "Close"}: <LocalTime iso={t.draft_close_at} /></span>
                  {t.join_mode === "players" && <span>Draft: <LocalTime iso={t.draft_start_at} /></span>}
                  {tStages.length > 0 && savedStarts
                    ? tStages.map(s => savedStarts[s.key] ? (
                        <span key={s.key}>{s.label}: <LocalTime iso={savedStarts[s.key]} /></span>
                      ) : null)
                    : t.season_start_at
                    ? <span>Season: <LocalTime iso={t.season_start_at} /></span>
                    : null}
                </div>
                {sf?.preset && (
                  <p className="text-xs text-zinc-500 mt-1">
                    <span className="text-zinc-400">{PRESETS.find(p => p.id === sf.preset)?.name ?? sf.preset}</span>
                    {bestOfBlocksForPreset(sf.preset).map((slot) => {
                      const sc = normalizeRoundBestOf(sf.roundBestOf)[slot.key] ?? defaultStageBestOf(slot.kind);
                      const text = sc.mode === "flat"
                        ? `BO${sc.value}`
                        : TIER_ORDER.map(t => `${TIER_LABELS[t]} BO${sc.tiers[t]}`).join(", ");
                      return ` · ${slot.label}: ${text}`;
                    }).join("")}
                  </p>
                )}
                {t.status === "completed" && summary && (
                  <p className="text-xs text-amber-300 mt-2">
                    🏆 Champion: {summary.champion ?? "—"}
                  </p>
                )}
                {t.status === "cancelled" && summary?.cancellationReason && (
                  <p className="text-xs text-red-400 mt-2">⚠ {summary.cancellationReason}</p>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {t.status === "scheduled" && (
                  <>
                    {t.signups_open ? (
                      <button onClick={() => run(() => closeSignups(t.id))} disabled={isPending}
                        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-amber-300 text-xs font-medium rounded-lg transition-colors">
                        Close sign-ups
                      </button>
                    ) : (
                      <button onClick={() => run(() => openSignups(t.id))} disabled={isPending}
                        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium rounded-lg transition-colors">
                        Open sign-ups
                      </button>
                    )}
                    <button onClick={() => run(() => activateTournament(t.id))} disabled={isPending || hasActive}
                      title={hasActive ? "Another tournament is active" : ""}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium rounded-lg transition-colors">
                      Activate
                    </button>
                    {testingMode && t.join_mode === "players" && (
                      <button onClick={() => run(() => addBulkTournamentTestUsers(t.id, 32))} disabled={isPending}
                        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 text-xs font-medium rounded-lg transition-colors">
                        Add 32 Test Users
                      </button>
                    )}
                    <button onClick={() => handleEdit(t)} disabled={isPending}
                      className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium rounded-lg transition-colors">
                      Edit
                    </button>
                  </>
                )}
                {t.status === "active" && (
                  <>
                    <button onClick={() => setConfirm({ id: t.id, action: "complete" })} disabled={isPending}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium rounded-lg transition-colors">
                      Complete
                    </button>
                    <button onClick={() => handleEdit(t)} disabled={isPending}
                      className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium rounded-lg transition-colors">
                      Edit
                    </button>
                  </>
                )}
                {t.status === "completed" && !t.full_archive && summary?.archivePurgedAt && (
                  <ArchivePurgedNote purgedAt={summary.archivePurgedAt} />
                )}
                {t.status === "scheduled" && (
                  <button onClick={() => setConfirm({ id: t.id, action: "cancel" })} disabled={isPending}
                    className="px-3 py-1.5 bg-zinc-800 hover:bg-red-900/50 text-red-400 text-xs font-medium rounded-lg transition-colors">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          );
        };

        const renderHeader = (t: Tournament) => (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-white">{t.name}</span>
            <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border ${STATUS_STYLES[t.status]}`}>
              {t.status}
            </span>
            {t.is_test && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border bg-amber-900/30 border-amber-700/40 text-amber-300">
                test
              </span>
            )}
            {t.status === "scheduled" && t.signups_open && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border bg-emerald-900/30 border-emerald-700/40 text-emerald-300">
                sign-ups open
              </span>
            )}
            {t.status === "completed" && t.hidden_from_home && !t.is_test && hiddenBadge}
          </div>
        );

        const renderSeasonHeader = (s: Season) => (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-amber-300">{s.name}</span>
            <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border ${GOLD_BADGE}`}>
              season
            </span>
            {s.hidden_from_home && hiddenBadge}
          </div>
        );

        const renderSeasonDetail = (s: Season) => {
          const sf = s.season_format as SeasonFormatConfig | null;
          const presetName = sf?.preset ? (PRESETS.find(p => p.id === sf.preset)?.name ?? sf.preset) : null;
          return (
            <div className="flex items-start gap-3 flex-wrap">
              <div className="flex-1 min-w-0">
                <p className="text-xs text-zinc-500 mt-1">
                  {presetName ? <span className="text-zinc-400">{presetName}</span> : "Season"}
                  {s.team_count > 0 ? ` · ${s.team_count} teams` : ""}
                </p>
                <p className="text-xs text-zinc-500 mt-1">Ended: <LocalTime iso={s.ended_at} /></p>
                {s.summary?.champion && (
                  <p className="text-xs text-amber-300 mt-2">
                    🏆 Champion: {s.summary.champion}
                  </p>
                )}
              </div>
              {!s.full_archive && s.summary?.archivePurgedAt && (
                <ArchivePurgedNote purgedAt={s.summary.archivePurgedAt} />
              )}
            </div>
          );
        };

        const renderConfirm = (t: Tournament) => confirm?.id === t.id ? (
          <div className="mt-3 pt-3 border-t border-zinc-800 flex items-center gap-3 flex-wrap">
            <span className="text-xs text-zinc-300">
              {confirm.action === "complete"
                ? "Complete this tournament? This archives the result and resets the league pool."
                : "Cancel this scheduled tournament?"}
            </span>
            <button
              onClick={() => run(() => confirm.action === "complete" ? completeTournament() : cancelTournament(t.id))}
              disabled={isPending}
              className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-lg transition-colors">
              Confirm
            </button>
            <button onClick={() => setConfirm(null)} disabled={isPending}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium rounded-lg transition-colors">
              Back
            </button>
          </div>
        ) : null;

        const primaryDate = (t: Tournament) =>
          t.season_start_at ?? t.draft_open_at ?? t.created_at;

        type Item =
          | { kind: "tournament"; id: string; date: string | null; t: Tournament }
          | { kind: "season"; id: string; date: string | null; s: Season };

        const items: Item[] = [
          ...endedTournaments.map((t): Item => ({ kind: "tournament", id: t.id, date: primaryDate(t), t })),
          ...seasons.map((s): Item => ({ kind: "season", id: s.id, date: s.ended_at ?? s.created_at, s })),
        ].sort((a, b) => (b.date ? new Date(b.date).getTime() : 0) - (a.date ? new Date(a.date).getTime() : 0));

        return (
          <div className="space-y-3">
            {/* Active tournament — always expanded */}
            {activeTournament && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
                {renderHeader(activeTournament)}
                {renderDetail(activeTournament)}
                {renderConfirm(activeTournament)}
              </div>
            )}

            {/* Scheduled tournaments — all expanded, soonest first */}
            {scheduledTournaments.map((t) => (
              <div key={t.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
                {renderHeader(t)}
                {renderDetail(t)}
                {renderConfirm(t)}
              </div>
            ))}

            {/* All other events (tournaments + seasons) — collapsible scrollable list */}
            {items.length > 0 && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
                <button
                  onClick={() => setHistoryOpen((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-zinc-800 transition-colors"
                >
                  <span className="text-sm font-medium text-zinc-300">
                    All Events
                    <span className="ml-2 text-xs text-zinc-500">{items.length}</span>
                  </span>
                  <svg
                    width="14" height="14" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                    className={`text-zinc-500 transition-transform ${historyOpen ? "rotate-180" : ""}`}
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {historyOpen && (
                  <div className="border-t border-zinc-800 divide-y divide-zinc-800 max-h-[480px] overflow-y-auto">
                    {items.map((item) => {
                      const key = `${item.kind}-${item.id}`;
                      const isExpanded = expandedId === key;
                      const isSeason = item.kind === "season";
                      const name = isSeason ? item.s.name : item.t.name;
                      const hidden = isSeason ? item.s.hidden_from_home : item.t.hidden_from_home;
                      const itemId = isSeason ? item.s.id : item.t.id;
                      const isDeletePending = deleteConfirmKey === key;
                      return (
                        <div key={key}>
                          <div
                            onClick={() => setExpandedId(isExpanded ? null : key)}
                            className="w-full flex items-center gap-2 px-4 py-3 hover:bg-zinc-800 transition-colors cursor-pointer text-left"
                          >
                            <div className="flex-1 flex items-center gap-2 min-w-0 flex-wrap">
                              <span className={`text-sm truncate ${isSeason ? "text-amber-300" : "text-white"}`}>{name}</span>
                              {isSeason ? (
                                <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border shrink-0 ${GOLD_BADGE}`}>
                                  season
                                </span>
                              ) : (
                                <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border shrink-0 ${STATUS_STYLES[item.t.status]}`}>
                                  {item.t.status}
                                </span>
                              )}
                              {hidden && hiddenBadge}
                            </div>

                            <div
                              className="flex items-center gap-1.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* On the row rather than in the expanded detail, so a
                                  just-completed event's export is in plain sight. */}
                              {(() => {
                                const archive = isSeason ? item.s.full_archive : item.t.full_archive;
                                const standings = (isSeason ? item.s.summary : item.t.summary)?.finalStandings?.length ?? 0;
                                const completed = isSeason || item.t.status === "completed";
                                return completed && (!!archive || standings > 0) ? (
                                  <ExportEventButton kind={item.kind} id={itemId} hasArchive={!!archive} />
                                ) : null;
                              })()}
                              {/* A test event is archived for staff export only — there is
                                  nothing to show, and toggleEventVisibility refuses it. */}
                              {!(!isSeason && item.t.is_test) && (
                                <button
                                  onClick={() => run(() => toggleEventVisibility(item.kind, itemId, !hidden))}
                                  disabled={isPending}
                                  title={hidden ? "Show on Home & Podium" : "Hide from Home & Podium"}
                                  className={`px-2 py-1 bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium rounded transition-colors ${hidden ? "text-emerald-300" : "text-amber-300"}`}
                                >
                                  {hidden ? "Show" : "Hide"}
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setDeleteConfirmKey(key);
                                  setExpandedId(key);
                                }}
                                disabled={isPending}
                                className="px-2 py-1 bg-zinc-800 hover:bg-red-900/50 text-[11px] font-medium text-red-400 rounded transition-colors"
                              >
                                Delete
                              </button>
                              <span className="text-xs text-zinc-500 hidden sm:block ml-1">
                                <LocalTime iso={item.date} dateOnly />
                              </span>
                            </div>

                            <svg
                              width="12" height="12" viewBox="0 0 24 24" fill="none"
                              stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                              className={`text-zinc-600 shrink-0 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                            >
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>

                          {isExpanded && (
                            <div className="px-4 pb-4 border-t border-zinc-800/60">
                              {isDeletePending ? (
                                <div className="pt-3 flex items-center gap-3 flex-wrap">
                                  <span className="text-xs text-zinc-300">Permanently delete this record? This cannot be undone.</span>
                                  <button
                                    onClick={() => {
                                      run(() => deleteEvent(item.kind, itemId));
                                      setDeleteConfirmKey(null);
                                    }}
                                    disabled={isPending}
                                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors"
                                  >
                                    Confirm Delete
                                  </button>
                                  <button
                                    onClick={() => setDeleteConfirmKey(null)}
                                    disabled={isPending}
                                    className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium rounded-lg transition-colors"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="pt-3 space-y-3">
                                  {isSeason ? (
                                    <>
                                      {renderSeasonHeader(item.s)}
                                      {renderSeasonDetail(item.s)}
                                    </>
                                  ) : (
                                    <>
                                      {renderHeader(item.t)}
                                      {renderDetail(item.t)}
                                      {renderConfirm(item.t)}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
