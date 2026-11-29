"use client";

import { useState, useRef, useCallback, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  submitSeriesResult,
  confirmSeriesResult,
  cancelSeriesSubmission,
  disputeSeriesResult,
  uploadGameReplay,
  processScoreConfirmationsNow,
  castForfeitVote,
} from "./series-actions";
import type { AnalyzedGameStat, SubmittedGame } from "@/app/dashboard/admin/match-actions";
import { checkInForMatch } from "./schedule-actions";
import { checkReplayFile, MAX_REPLAY_LABEL } from "@/app/lib/upload-limits";
import { useCheckInClock, fmtCountdown, fmtCheckInTime } from "./check-in-window";

const TOURNAMENT_SCORE_CONFIRM_WINDOW_MS = 5 * 60 * 1000;
const SEASON_SCORE_CONFIRM_WINDOW_MS = 15 * 60 * 1000;

// Ticks every second; when the confirm window elapses (15 min for a standalone
// season, 5 min for a discrete tournament — must mirror processExpiredScoreConfirmations
// in app/lib/discord-bot.ts) it asks the server to auto-finalize. Returns remaining ms
// (null when no pending submission).
function useConfirmCountdown(scoreSubmittedAt: string | null, isTournament: boolean): number | null {
  const router = useRouter();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const windowMs = isTournament ? TOURNAMENT_SCORE_CONFIRM_WINDOW_MS : SEASON_SCORE_CONFIRM_WINDOW_MS;
  const deadline = scoreSubmittedAt ? new Date(scoreSubmittedAt).getTime() + windowMs : null;
  useEffect(() => {
    if (deadline === null) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  useEffect(() => {
    if (deadline !== null && nowMs > deadline) {
      processScoreConfirmationsNow().then(() => router.refresh()).catch(() => {});
    }
  }, [nowMs, deadline, router]);
  return deadline !== null ? Math.max(0, deadline - nowMs) : null;
}

export type SeriesTeamInfo = {
  id: string;
  name: string;
  logo_url: string | null;
  logo_offset_x: number;
  logo_offset_y: number;
  teamRv: number;
  players: { id: string; name: string; rv: number }[];
};

type SlotState =
  | { status: "locked" }
  | { status: "waiting" }
  | { status: "analyzing" }
  | { status: "done"; homeWon: boolean; homeGoals: number; awayGoals: number; replayId: string | null; stats: AnalyzedGameStat[]; unmatchedNames: string[] }
  | { status: "error"; message: string };

interface Props {
  matchId: string | null;
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  bestOf: number;
  myTeamId: string;
  pendingHomeScore: number | null;
  pendingAwayScore: number | null;
  scoreSubmittedByTeamId: string | null;
  scoreConfirmed: boolean;
  scoreSubmittedAt?: string | null;
  // Set when the opponent threw out this team's submission. The rejected claim is
  // kept in its own columns rather than pending_*, which a rejection clears —
  // anything left pending gets auto-finalised once its window lapses.
  scoreRejectedByTeamId?: string | null;
  scoreRejectedHome?: number | null;
  scoreRejectedAway?: number | null;
  // Non-null once a rejected team escalated. Staff own the match from here, so
  // every reporting control comes off the page.
  scoreDisputedAt?: string | null;
  opponentNotReady?: boolean;
  // Tournament match with an open check-in window that both teams haven't cleared.
  checkInPending?: boolean;
  iCheckedIn?: boolean;
  oppCheckedIn?: boolean;
  // When the window shuts. Stamped well before it opens, so its presence says the
  // match has a check-in, not that one is running.
  checkinDeadline?: string | null;
  opponentName?: string | null;
  isTournament?: boolean;
  statsEnabled?: boolean;
  replayAnalysisMode?: "loose" | "strict";
  // Server-side, so the team that didn't upload sees the same warning while it
  // decides whether to accept. Keyed by game number.
  unmatchedByGame?: Record<number, string[]>;
  // How far along this team's forfeit vote is. Read best-effort on the server, so
  // a zero here means "nobody has voted" or "the table isn't migrated yet" — the
  // core is the one that decides, and it refuses rather than forfeiting on a
  // count it couldn't take.
  forfeitVotes?: number;
  forfeitRequired?: number;
  iVotedToForfeit?: boolean;
}

// The whole reason a series can't just submit: names in the replays that
// resolved to nobody. Red on strict (an admin will have to sort it out), amber
// on loose (it just costs those players their stats).
function UnmatchedNote({ names, mode }: { names: string[]; mode: "loose" | "strict" }) {
  if (names.length === 0) return null;
  const list = [...new Set(names)].join(", ");
  return mode === "strict" ? (
    <div className="rounded-lg border border-red-800/50 bg-red-950/20 px-3 py-2 text-xs text-red-300">
      <span className="font-semibold">Unmatched players: {list}.</span> These replays will require
      admin review once both teams accept the score.
    </div>
  ) : (
    <div className="rounded-lg border border-amber-800/50 bg-amber-950/20 px-3 py-2 text-xs text-amber-300">
      <span className="font-semibold">Unmatched players: {list}.</span> Stats won&apos;t be
      calculated for them.
    </div>
  );
}

// Every legal final score for a Bo-N: the winner takes exactly `needed` games,
// the loser anything short of that. The same rule the server's validateSeriesScore
// applies, checked client-side first so a typo gets an explanation instead of a
// round trip.
function legalSeriesScores(bestOf: number): [number, number][] {
  const needed = Math.ceil(bestOf / 2);
  const out: [number, number][] = [];
  for (let loser = needed - 1; loser >= 0; loser--) out.push([needed, loser]);
  for (let loser = 0; loser < needed; loser++) out.push([loser, needed]);
  return out;
}

function isLegalSeriesScore(bestOf: number, home: number, away: number): boolean {
  return legalSeriesScores(bestOf).some(([h, a]) => h === home && a === away);
}

// One team's games-won box. The submitter's own team is called out by name with
// a badge and an accent ring, so a 3–1 can't be entered backwards by someone who
// read the two boxes as "winner, loser" instead of "us, them".
function ScoreField({
  team, isMine, value, onChange,
}: {
  team: SeriesTeamInfo | null;
  isMine: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-sm font-semibold text-white truncate">{team?.name ?? "Team"}</span>
        <span
          className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
            isMine ? "bg-indigo-600 text-on-accent" : "bg-zinc-800 text-zinc-400"
          }`}
        >
          {isMine ? "Your team" : "Opponent"}
        </span>
      </div>
      <input
        type="text"
        inputMode="numeric"
        maxLength={1}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))}
        placeholder="0"
        aria-label={`Games won by ${team?.name ?? "team"}${isMine ? " (your team)" : ""}`}
        className={`w-full px-3 py-2.5 rounded-lg bg-zinc-950 border text-center text-2xl font-mono font-bold tabular-nums text-white placeholder:text-zinc-700 focus:outline-none ${
          isMine ? "border-indigo-700 focus:border-indigo-500" : "border-zinc-700 focus:border-zinc-500"
        }`}
      />
    </div>
  );
}

function initSlots(bestOf: number): SlotState[] {
  return Array.from({ length: bestOf }, (_, i) =>
    i === 0 ? { status: "waiting" as const } : { status: "locked" as const }
  );
}

function toWins(slots: SlotState[]): [number, number] {
  const done = slots.filter((s) => s.status === "done") as Extract<SlotState, { status: "done" }>[];
  return [done.filter(s => s.homeWon).length, done.filter(s => !s.homeWon).length];
}

function isSeriesOver(slots: SlotState[], bestOf: number): boolean {
  const needed = Math.ceil(bestOf / 2);
  const [h, a] = toWins(slots);
  return h >= needed || a >= needed;
}

const GRADIENTS = [
  "from-indigo-600 to-indigo-800", "from-rose-600 to-rose-800",
  "from-emerald-600 to-emerald-800", "from-amber-600 to-amber-800",
  "from-cyan-600 to-cyan-800", "from-purple-600 to-purple-800",
  "from-orange-600 to-orange-800", "from-teal-600 to-teal-800",
];

function TeamLogo({ team, size }: { team: SeriesTeamInfo | null; size: "sm" | "lg" }) {
  const dim = size === "lg" ? "w-16 h-16" : "w-10 h-10";
  const text = size === "lg" ? "text-2xl" : "text-sm";
  if (!team) return <div className={`${dim} rounded-xl bg-zinc-800 shrink-0`} />;
  if (team.logo_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={team.logo_url} alt={team.name}
        className={`${dim} rounded-xl object-cover shrink-0`}
        style={{ objectPosition: `${team.logo_offset_x ?? 50}% ${team.logo_offset_y ?? 50}%` }}
      />
    );
  }
  const num = parseInt(team.name.replace(/\D+/g, "") || "1");
  const g = GRADIENTS[(num - 1) % GRADIENTS.length];
  return (
    <div className={`${dim} rounded-xl bg-gradient-to-br ${g} flex items-center justify-center ${text} font-bold text-white shrink-0`}>
      {num}
    </div>
  );
}

function TeamColumn({ team, side }: { team: SeriesTeamInfo | null; side: "left" | "right" }) {
  const align = side === "left" ? "items-end text-right" : "items-start text-left";
  return (
    <div className={`flex flex-col gap-2 min-w-0 w-32 ${align}`}>
      <TeamLogo team={team} size="lg" />
      <p className="text-sm font-semibold text-white truncate max-w-full">
        {team?.name ?? "TBD"}
      </p>
      <p className="text-xs text-zinc-500">
        {team && team.teamRv > 0 ? (
          <span title="Team rating — carry-weighted, not a roster average">
            Team RV {team.teamRv.toLocaleString()}
          </span>
        ) : "—"}
      </p>
      {team && team.players.length > 0 && (
        <div className={`flex flex-col gap-0.5 ${align}`}>
          {team.players.map((p) => (
            <p key={p.id} className="text-[11px] text-zinc-400 truncate max-w-full">
              {p.name} <span className="text-zinc-600">· {p.rv.toLocaleString()}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

// The teams-and-score row every view in this panel opens with.
//
// On My Team your own team is always the left column, whichever side of the
// fixture the bracket put you on — the page is read from one team's point of
// view, so a scoreboard that silently flips sides between rounds is read wrong.
// The scores are swapped with the teams rather than separately, which is the
// whole reason this lives in one component: eight views previously repeated the
// row, and a score mapped to the wrong column is invisible until it is a
// reported result.
//
// Which side is nominally home is still carried by the Home/Away badge on the
// schedule panel, so ordering by team does not lose it.
function SeriesScoreboard({
  homeTeam, awayTeam, myTeamId, homeScore, awayScore, scoreClassName, caption,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  homeScore?: number | string | null;
  awayScore?: number | string | null;
  scoreClassName?: string;
  caption?: React.ReactNode;
}) {
  const iAmHome = myTeamId === homeTeam?.id;
  const leftTeam = iAmHome ? homeTeam : awayTeam;
  const rightTeam = iAmHome ? awayTeam : homeTeam;
  const leftScore = iAmHome ? homeScore : awayScore;
  const rightScore = iAmHome ? awayScore : homeScore;
  const missing = (v: number | string | null | undefined) => v === null || v === undefined || v === "";
  const hasScore = !missing(leftScore) && !missing(rightScore);

  return (
    <div className="flex items-start gap-4">
      <TeamColumn team={leftTeam} side="left" />
      <div className="flex-1 flex flex-col items-center justify-center pt-3 gap-1.5 min-w-0">
        <p className={`text-3xl font-bold font-mono tabular-nums ${scoreClassName ?? "text-white"}`}>
          {hasScore ? `${leftScore} – ${rightScore}` : "– – –"}
        </p>
        {caption}
      </div>
      <TeamColumn team={rightTeam} side="right" />
    </div>
  );
}

// ── Check-in view ──────────────────────────────────────────────────────────────

function CheckInSide({ label, done }: { label: string; done: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
        done
          ? "border-emerald-700/40 bg-emerald-400/10 text-emerald-300"
          : "border-zinc-700 bg-zinc-800/60 text-zinc-400"
      }`}
    >
      <span>{done ? "✓" : "○"}</span>
      <span className="truncate max-w-[9rem]">{label}</span>
    </span>
  );
}

/**
 * What the panel shows instead of score reporting while a check-in is outstanding.
 * The matchup is the same one every other state of the panel shows; only the
 * bottom half differs, and here it is the check-in itself rather than replay
 * slots or score fields.
 *
 * A stamped deadline arrives long before the window opens, so "check-in pending"
 * covers three quite different situations and they each get their own box: not
 * open yet, running, and shut. Only the middle one has a button — checkInTeam on
 * the server refuses the other two.
 */
function CheckInView({
  homeTeam, awayTeam, myTeamId, bestOf, matchId, iCheckedIn, oppCheckedIn, checkinDeadline, opponentName,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  bestOf: number;
  matchId: string;
  iCheckedIn: boolean;
  oppCheckedIn: boolean;
  checkinDeadline: string | null;
  opponentName: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { deadline, opensAt, windowOpen, windowClosed, msLeft, msUntilOpen } =
    useCheckInClock(checkinDeadline, false);

  function handleCheckIn() {
    setError(null);
    startTransition(async () => {
      const res = await checkInForMatch(matchId);
      if (res.error) { setError(res.error); return; }
      router.refresh();
    });
  }

  const opponent = opponentName ?? "your opponent";

  return (
    <div className="p-5 space-y-6">
      <SeriesScoreboard
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        myTeamId={myTeamId}
        scoreClassName="text-zinc-600"
        caption={<p className="text-xs text-zinc-600 uppercase tracking-wider text-center">BO{bestOf}</p>}
      />

      <div className="rounded-xl border border-zinc-700 bg-zinc-800/40 px-5 py-6 space-y-4 text-center">
        {deadline === null ? (
          <p className="text-sm text-zinc-400">Check-in opens once both teams are decided.</p>
        ) : windowClosed ? (
          <>
            <p className="text-3xl">⌛</p>
            <p className="text-sm font-semibold text-amber-300">Check-in closed</p>
            <p className="text-xs text-zinc-500">Resolving the result — this page will update on its own.</p>
          </>
        ) : !windowOpen ? (
          <>
            <p className="text-3xl">⏰</p>
            <p className="text-sm font-semibold text-zinc-200">
              Check-in opens {fmtCheckInTime(opensAt!)}
            </p>
            {msUntilOpen !== null && msUntilOpen < 60 * 60 * 1000 && (
              <p className="text-2xl font-mono font-bold text-zinc-300 tabular-nums">
                in {fmtCountdown(msUntilOpen)}
              </p>
            )}
            <p className="text-xs text-zinc-500 max-w-sm mx-auto">
              Both teams have 10 minutes from then to check in, or the match is forfeited. Replays
              and the score can only be reported once both of you are in.
            </p>
          </>
        ) : iCheckedIn ? (
          <>
            <p className="text-sm font-semibold text-emerald-300">✓ You&apos;re checked in</p>
            <p className="text-4xl font-mono font-bold text-amber-300 tabular-nums">
              {fmtCountdown(msLeft!)}
            </p>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Waiting on {opponent}. If they don&apos;t check in before the clock runs out, the
              match goes your way.
            </p>
          </>
        ) : (
          <>
            <p className="text-xs uppercase tracking-wider text-zinc-500">Time left to check in</p>
            <p className="text-5xl font-mono font-bold text-amber-300 tabular-nums">
              {fmtCountdown(msLeft!)}
            </p>
            <button
              onClick={handleCheckIn}
              disabled={isPending}
              className="w-full max-w-sm mx-auto block px-6 py-3 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-base font-semibold rounded-xl transition-colors"
            >
              {isPending ? "Checking in…" : "Check In"}
            </button>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto">
              If you don&apos;t check in before the clock runs out, your team is disqualified from
              this match.
            </p>
            {error && <p className="text-xs text-red-400">{error}</p>}
          </>
        )}

        <div className="flex items-center justify-center gap-2 pt-1">
          <CheckInSide label="You" done={iCheckedIn} />
          <CheckInSide label={opponentName ?? "Opponent"} done={oppCheckedIn} />
        </div>
      </div>
    </div>
  );
}

// ── Confirmed / awaiting-admin view ────────────────────────────────────────────

function ConfirmedView({
  homeTeam, awayTeam, myTeamId, pendingHomeScore, pendingAwayScore, awaitingReview,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  pendingHomeScore: number;
  pendingAwayScore: number;
  awaitingReview: boolean;
}) {
  return (
    <div className="p-5 space-y-4">
      <SeriesScoreboard
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        myTeamId={myTeamId}
        homeScore={pendingHomeScore}
        awayScore={pendingAwayScore}
      />
      <div className="bg-emerald-950/40 border border-emerald-700/40 rounded-lg px-4 py-3 text-center space-y-1">
        <p className="text-sm font-semibold text-emerald-300">Both captains confirmed this result</p>
        <p className="text-xs text-emerald-600">
          {awaitingReview
            ? "Some players in the replays weren't recognised — an admin is reviewing them before the match is finalised."
            : "Finalising the match."}
        </p>
      </div>
    </div>
  );
}

// ── Pending-confirmation view (shown to whichever captain submitted) ───────────

function WaitingView({
  homeTeam, awayTeam, myTeamId, pendingHomeScore, pendingAwayScore, matchId, scoreSubmittedAt, isTournament,
  unmatchedNames, mode,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  pendingHomeScore: number;
  pendingAwayScore: number;
  matchId: string;
  scoreSubmittedAt: string | null;
  isTournament: boolean;
  unmatchedNames: string[];
  mode: "loose" | "strict";
}) {
  const router = useRouter();
  const [cancelling, startCancel] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const remaining = useConfirmCountdown(scoreSubmittedAt, isTournament);

  function handleCancel() {
    setError(null);
    startCancel(async () => {
      const res = await cancelSeriesSubmission(matchId);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="p-5 space-y-4">
      <SeriesScoreboard
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        myTeamId={myTeamId}
        homeScore={pendingHomeScore}
        awayScore={pendingAwayScore}
      />
      <UnmatchedNote names={unmatchedNames} mode={mode} />
      <div className="bg-amber-950/40 border border-amber-700/40 rounded-lg px-4 py-3 space-y-2">
        <p className="text-sm font-semibold text-amber-300">Result submitted — awaiting opponent confirmation</p>
        <p className="text-xs text-amber-500">
          {remaining !== null && remaining > 0
            ? <>Auto-submits in <span className="font-mono font-semibold text-amber-300">{fmtCountdown(remaining)}</span> if your opponent doesn&apos;t confirm.</>
            : "Finalising…"}
        </p>
        <div className="flex items-center gap-3 pt-1">
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="text-xs text-amber-500 hover:text-amber-300 underline underline-offset-2 transition-colors disabled:opacity-50"
          >
            {cancelling ? "Cancelling…" : "Retract submission"}
          </button>
          {error && <span className="text-xs text-red-400">{error}</span>}
        </div>
      </div>
    </div>
  );
}

// ── Confirm-result modal (shown when the confirming captain clicks Confirm) ───

function ConfirmResultModal({
  won, myWins, theirWins, confirming, cancelling, error, onConfirm, onNo, onClose,
}: {
  won: boolean;
  myWins: number;
  theirWins: number;
  confirming: boolean;
  cancelling: boolean;
  error: string | null;
  onConfirm: () => void;
  onNo: () => void;
  onClose: () => void;
}) {
  const [cooldown, setCooldown] = useState(3);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const busy = confirming || cancelling;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="w-full max-w-sm bg-zinc-900 border border-zinc-700 rounded-xl shadow-xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center space-y-2">
          <p className={`text-2xl font-bold ${won ? "text-emerald-400" : "text-red-400"}`}>
            {won ? "You won!" : "You lost!"}
          </p>
          <p className="text-4xl font-bold font-mono text-white tabular-nums">
            {myWins} – {theirWins}
          </p>
          <p className="text-xs text-zinc-500">
            This is the series result your opponent submitted.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <button
            onClick={onConfirm}
            disabled={cooldown > 0 || busy}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
          >
            {confirming
              ? "Submitting…"
              : cooldown > 0
                ? `Is this result correct? (${cooldown})`
                : "Is this result correct?"}
          </button>
          <button
            onClick={onNo}
            disabled={busy}
            className="px-4 py-2 bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {cancelling ? "Rejecting…" : "No"}
          </button>
        </div>
        {error && <p className="text-xs text-red-400 text-center">{error}</p>}
      </div>
    </div>
  );
}

// ── Opponent-submitted view (shown to the confirming captain) ─────────────────

function OpponentSubmittedView({
  homeTeam, awayTeam, pendingHomeScore, pendingAwayScore, submitterTeamName, matchId, myTeamId, scoreSubmittedAt, isTournament,
  unmatchedNames, mode,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  pendingHomeScore: number;
  pendingAwayScore: number;
  submitterTeamName: string;
  matchId: string;
  myTeamId: string;
  scoreSubmittedAt: string | null;
  isTournament: boolean;
  unmatchedNames: string[];
  mode: "loose" | "strict";
}) {
  const router = useRouter();
  const [confirming, startConfirm] = useTransition();
  const [rejecting, startReject] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const remaining = useConfirmCountdown(scoreSubmittedAt, isTournament);

  const iAmHome = myTeamId === homeTeam?.id;
  const myWins = iAmHome ? pendingHomeScore : pendingAwayScore;
  const theirWins = iAmHome ? pendingAwayScore : pendingHomeScore;
  const won = myWins > theirWins;

  function handleConfirm() {
    setError(null);
    startConfirm(async () => {
      const res = await confirmSeriesResult(matchId);
      if (res.error) { setError(res.error); return; }
      router.refresh();
    });
  }

  function handleNo() {
    setError(null);
    startReject(async () => {
      const res = await cancelSeriesSubmission(matchId);
      if (res.error) { setError(res.error); return; }
      router.refresh();
    });
  }

  return (
    <div className="p-5 space-y-4">
      <SeriesScoreboard
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        myTeamId={myTeamId}
        homeScore={pendingHomeScore}
        awayScore={pendingAwayScore}
      />
      <UnmatchedNote names={unmatchedNames} mode={mode} />
      <div className="bg-indigo-950/40 border border-indigo-700/40 rounded-lg px-4 py-3 space-y-3">
        <div>
          <p className="text-sm font-semibold text-indigo-300">
            {submitterTeamName} submitted this result
          </p>
          <p className="text-xs text-indigo-500 mt-0.5">
            Confirm if the score is correct, or reject it to start over.
          </p>
          <p className="text-xs text-amber-400 mt-1">
            {remaining !== null && remaining > 0
              ? <>Auto-submits in <span className="font-mono font-semibold">{fmtCountdown(remaining)}</span> if you don&apos;t respond.</>
              : "Finalising…"}
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={() => { setError(null); setShowModal(true); }}
            disabled={confirming || rejecting}
            className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            Confirm Result
          </button>
          <button
            onClick={handleNo}
            disabled={confirming || rejecting}
            className="px-4 py-1.5 bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {rejecting ? "Rejecting…" : "Reject"}
          </button>
          {error && !showModal && <span className="text-xs text-red-400">{error}</span>}
        </div>
      </div>

      {showModal && (
        <ConfirmResultModal
          won={won}
          myWins={myWins}
          theirWins={theirWins}
          confirming={confirming}
          cancelling={rejecting}
          error={error}
          onConfirm={handleConfirm}
          onNo={handleNo}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  );
}

// ── My submission was rejected: resubmit, or stand by it and bring staff in ────

function RejectedView({
  homeTeam,
  awayTeam,
  myTeamId,
  rejectedHome,
  rejectedAway,
  rejecterName,
  matchId,
  onResubmit,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  rejectedHome: number | null;
  rejectedAway: number | null;
  rejecterName: string;
  matchId: string;
  onResubmit: () => void;
}) {
  const router = useRouter();
  const [escalating, startEscalate] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleDispute() {
    setError(null);
    startEscalate(async () => {
      const res = await disputeSeriesResult(matchId);
      if (res.error) { setError(res.error); return; }
      router.refresh();
    });
  }

  const hadScore = rejectedHome !== null && rejectedAway !== null;

  return (
    <div className="p-5 space-y-4">
      {hadScore && (
        <SeriesScoreboard
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          homeScore={rejectedHome}
          awayScore={rejectedAway}
          scoreClassName="text-zinc-500 line-through"
        />
      )}
      <div className="text-center space-y-1">
        <p className="text-3xl">✋</p>
        <p className="text-sm font-semibold text-amber-300">
          {rejecterName} rejected your result
        </p>
      </div>
      <div className="bg-indigo-950/40 border border-indigo-700/40 rounded-lg px-4 py-3 space-y-3">
        <p className="text-xs text-indigo-400">
          If you got the score wrong, submit it again. If your score was right and they
          rejected it anyway, dispute it — staff will step in and record the result
          themselves, and neither team will be able to report until they do.
        </p>
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={onResubmit}
            disabled={escalating}
            className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            Submit Again
          </button>
          <button
            onClick={handleDispute}
            disabled={escalating}
            className="px-4 py-1.5 bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {escalating ? "Disputing…" : "Dispute"}
          </button>
          {error && <span className="text-xs text-red-400">{error}</span>}
        </div>
      </div>
    </div>
  );
}

// ── Disputed: staff own it, so there is nothing either team can do here ────────

function DisputedView({
  homeTeam,
  awayTeam,
  myTeamId,
  rejectedHome,
  rejectedAway,
}: {
  homeTeam: SeriesTeamInfo | null;
  awayTeam: SeriesTeamInfo | null;
  myTeamId: string;
  rejectedHome: number | null;
  rejectedAway: number | null;
}) {
  const hadScore = rejectedHome !== null && rejectedAway !== null;
  return (
    <div className="p-5 space-y-4">
      {hadScore && (
        <SeriesScoreboard
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          homeScore={rejectedHome}
          awayScore={rejectedAway}
          caption={<p className="text-[11px] uppercase tracking-wide text-red-400">in question</p>}
        />
      )}
      <div className="text-center space-y-2">
        <p className="text-3xl">⚖️</p>
        <p className="text-sm font-semibold text-red-300">Result disputed — staff reviewing</p>
        <p className="text-sm text-zinc-400 max-w-md mx-auto">
          Staff have been notified and will record the result. Reporting is closed for
          both teams until they do.
        </p>
      </div>
    </div>
  );
}

// ── Giving the match up ────────────────────────────────────────────────────────
//
// Sits beside Submit in both reporting flows. It takes two teammates (one at
// 1v1), so this draws the tally rather than a bare button: a player who presses
// it has to be able to tell that nothing happened yet, or they'll assume the
// click failed and go looking for an admin.
//
// Votes come from the server on every render, so the count here is the count the
// server will act on — the click never guesses at it.
// Its own component so the cooldown starts over by mounting — resetting it from
// an effect when the modal closes is a cascading render.
function ForfeitConfirmModal({
  decides, required, busy, error, onCast, onClose,
}: {
  decides: boolean;
  required: number;
  busy: boolean;
  error: string | null;
  onCast: () => void;
  onClose: () => void;
}) {
  // Three seconds, as on the confirm-result modal: this one ends the match, and
  // it is reachable by a mis-aimed click on a panel whose other button reports a
  // win.
  const [cooldown, setCooldown] = useState(3);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const verb = decides ? "Forfeit the match" : "Cast my vote";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="w-full max-w-sm bg-zinc-900 border border-zinc-700 rounded-xl shadow-xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center space-y-2">
          <p className="text-2xl font-bold text-red-400">
            {decides ? "Give this match up?" : "Vote to forfeit?"}
          </p>
          {/* A 1v1 team — or a 2v2/3v3 team down to one approved player — needs
              one vote, so the first press decides with no teammate involved. */}
          <p className="text-sm text-zinc-400">
            {!decides
              ? `This takes ${required} votes from your team. The series stays on until a teammate agrees, and you can take your vote back before then.`
              : required === 1
                ? "This hands your opponent the win right now. It can't be undone from here."
                : "Your teammate has already voted, so this hands your opponent the win right now. It can't be undone from here."}
          </p>
          <p className="text-xs text-zinc-500">
            A forfeit counts as a loss on your record. Neither team&apos;s rating moves,
            and every bet on the match is refunded.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <button
            onClick={onCast}
            disabled={cooldown > 0 || busy}
            className="px-4 py-2 bg-red-800 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
          >
            {busy ? "Submitting…" : cooldown > 0 ? `${verb} (${cooldown})` : verb}
          </button>
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-300 text-sm font-medium rounded-lg transition-colors"
          >
            Keep playing
          </button>
        </div>
        {error && <p className="text-xs text-red-400 text-center">{error}</p>}
      </div>
    </div>
  );
}

function ForfeitControl({
  matchId, votes, required, iVoted,
}: {
  matchId: string;
  votes: number;
  required: number;
  iVoted: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The press that reaches the threshold is the one that ends the series, so it
  // is worded as giving the match up rather than as a vote.
  const decides = votes + 1 >= required;

  async function cast(withdraw: boolean) {
    setBusy(true);
    setError(null);
    const res = await castForfeitVote(matchId, withdraw);
    setBusy(false);
    if (res.error) { setError(res.error); return; }
    setConfirming(false);
    router.refresh();
  }

  if (iVoted) {
    return (
      <div className="flex items-center gap-3">
        <button
          onClick={() => cast(true)}
          disabled={busy}
          className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-amber-300 text-sm font-medium rounded-lg border border-amber-700/40 transition-colors"
        >
          {busy ? "Withdrawing…" : `Withdraw forfeit vote (${votes}/${required})`}
        </button>
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-3">
        <button
          // Refreshed as the modal opens: the tally is as of page load, and a
          // teammate who voted in Discord since then is the difference between
          // "cast my vote" and a press that ends the match.
          onClick={() => { setConfirming(true); router.refresh(); }}
          disabled={busy}
          className="px-4 py-2 bg-transparent hover:bg-red-950/40 disabled:opacity-50 text-red-400 text-sm font-medium rounded-lg border border-red-800/50 transition-colors"
        >
          {votes > 0 ? `Forfeit (${votes}/${required})` : "Forfeit"}
        </button>
        {error && !confirming && <p className="text-xs text-red-400">{error}</p>}
      </div>

      {confirming && (
        <ForfeitConfirmModal
          decides={decides}
          required={required}
          busy={busy}
          error={error}
          onCast={() => cast(false)}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

// ── Main panel ─────────────────────────────────────────────────────────────────

export function SeriesReplayPanel({
  matchId, homeTeam, awayTeam, bestOf,
  myTeamId, pendingHomeScore, pendingAwayScore, scoreSubmittedByTeamId, scoreConfirmed,
  scoreSubmittedAt = null,
  scoreRejectedByTeamId = null, scoreRejectedHome = null, scoreRejectedAway = null,
  scoreDisputedAt = null,
  opponentNotReady = false, checkInPending = false, iCheckedIn = false, oppCheckedIn = false,
  checkinDeadline = null, opponentName = null,
  isTournament = false, statsEnabled = true,
  replayAnalysisMode = "loose", unmatchedByGame = {},
  forfeitVotes = 0, forfeitRequired = 2, iVotedToForfeit = false,
}: Props) {
  const router = useRouter();
  const [slots, setSlots] = useState<SlotState[]>(() => initSlots(bestOf));
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // Dismisses the rejection notice so the reporting flow below it comes back.
  // Client-only: the rejection stays recorded, so Dispute is still available
  // until this team actually submits again.
  const [resubmitting, setResubmitting] = useState(false);
  const [homeScoreInput, setHomeScoreInput] = useState("");
  const [awayScoreInput, setAwayScoreInput] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeSlotRef = useRef<number>(-1);

  const needed = Math.ceil(bestOf / 2);
  const [homeWins, awayWins] = toWins(slots);
  const seriesOver = isSeriesOver(slots, bestOf);

  const handleFile = useCallback(async (file: File, slotIndex: number) => {
    if (!matchId) return;

    // Shared with the server actions, so a .REPLAY isn't refused here and
    // accepted there, and so an oversized replay gets a message naming its size
    // rather than the "Analysis failed" a 413 produced.
    const problem = checkReplayFile(file);
    if (problem) {
      setSlots(prev => {
        const next = [...prev];
        next[slotIndex] = { status: "error", message: problem };
        return next;
      });
      return;
    }

    setSlots(prev => {
      const next = [...prev];
      next[slotIndex] = { status: "analyzing" };
      return next;
    });

    try {
      const fd = new FormData();
      fd.append("replay", file);
      const result = await uploadGameReplay(fd, matchId, slotIndex + 1);
      if (result.error) throw new Error(result.error);
      setSlots(prev => {
        const next = [...prev];
        if (
          result.replayId &&
          next.some((s, idx) => idx !== slotIndex && s.status === "done" && s.replayId === result.replayId)
        ) {
          next[slotIndex] = { status: "error", message: "This replay was already uploaded for another game." };
          return next;
        }
        next[slotIndex] = {
          status: "done",
          homeWon: result.homeTeamWon!,
          homeGoals: result.homeGoals ?? 0,
          awayGoals: result.awayGoals ?? 0,
          replayId: result.replayId ?? null,
          stats: result.stats ?? [],
          unmatchedNames: result.unmatchedNames ?? [],
        };
        const done = next.filter((s) => s.status === "done") as Extract<SlotState, { status: "done" }>[];
        const h = done.filter(s => s.homeWon).length;
        const a = done.filter(s => !s.homeWon).length;
        if (h < needed && a < needed && slotIndex + 1 < bestOf) {
          next[slotIndex + 1] = { status: "waiting" };
        }
        return next;
      });
    } catch (err) {
      setSlots(prev => {
        const next = [...prev];
        next[slotIndex] = {
          status: "error",
          message: err instanceof Error ? err.message : "Analysis failed",
        };
        return next;
      });
    }
  }, [needed, bestOf, matchId]);

  function onDrop(e: React.DragEvent, slotIndex: number) {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file, slotIndex);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file && activeSlotRef.current >= 0) handleFile(file, activeSlotRef.current);
    e.target.value = "";
  }

  function openFilePicker(slotIndex: number) {
    activeSlotRef.current = slotIndex;
    fileInputRef.current?.click();
  }

  function retrySlot(slotIndex: number) {
    setSlots(prev => {
      const next = [...prev];
      next[slotIndex] = { status: "waiting" };
      return next;
    });
  }

  async function handleScoreOnlySubmit() {
    if (!matchId) return;
    const home = Number(homeScoreInput);
    const away = Number(awayScoreInput);
    if (!homeScoreInput || !awayScoreInput || !Number.isInteger(home) || !Number.isInteger(away)) {
      setSubmitError("Enter how many games each team won.");
      return;
    }
    if (!isLegalSeriesScore(bestOf, home, away)) {
      const needed = Math.ceil(bestOf / 2);
      setSubmitError(`${home} – ${away} isn't a possible BO${bestOf} result — the winning team needs exactly ${needed} games and the other team fewer.`);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const res = await submitSeriesResult(matchId, home, away);
    setSubmitting(false);
    if (res.error) { setSubmitError(res.error); return; }
    setSubmitted(true);
    router.refresh();
  }

  async function handleSubmit() {
    if (!matchId) return;
    setSubmitting(true);
    setSubmitError(null);
    const games: SubmittedGame[] = slots
      .map((s, idx) => ({ s, idx }))
      .filter((x) => x.s.status === "done")
      .map((x) => {
        const d = x.s as Extract<SlotState, { status: "done" }>;
        return { gameNumber: x.idx + 1, replayId: d.replayId, stats: d.stats };
      });
    const res = await submitSeriesResult(matchId, homeWins, awayWins, games);
    setSubmitting(false);
    if (res.error) { setSubmitError(res.error); return; }
    setSubmitted(true);
    router.refresh();
  }

  // ── Header ──

  const panelHeader = (title: string) => (
    <div className="px-5 py-3 border-b border-zinc-800 flex items-center justify-between">
      <h2 className="text-sm font-semibold text-zinc-300">{title}</h2>
      <span className="text-xs text-zinc-500">Bo{bestOf}</span>
    </div>
  );
  const header = panelHeader("Score Confirmation");

  // ── No match / no opponent ──

  if (!matchId) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <p className="text-sm text-zinc-500 px-5 py-8 text-center">
          No match scheduled yet — check back once your bracket is set.
        </p>
      </div>
    );
  }

  if (!homeTeam || !awayTeam) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <p className="text-sm text-zinc-500 px-5 py-8 text-center">
          Waiting for opponent to be determined
        </p>
      </div>
    );
  }

  // Every replay name the server couldn't place, across the series. Comes from
  // the server so both captains see it, not just the one who uploaded.
  const seriesUnmatched = Object.values(unmatchedByGame).flat();

  // ── Disputed: staff own the match, so this outranks every reporting state ──

  if (scoreDisputedAt) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <DisputedView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          rejectedHome={scoreRejectedHome}
          rejectedAway={scoreRejectedAway}
        />
      </div>
    );
  }

  // ── Confirmed (both captains agreed) ──

  if (scoreConfirmed && pendingHomeScore !== null && pendingAwayScore !== null) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <ConfirmedView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          pendingHomeScore={pendingHomeScore}
          pendingAwayScore={pendingAwayScore}
          awaitingReview={replayAnalysisMode === "strict" && seriesUnmatched.length > 0}
        />
      </div>
    );
  }

  // ── My team submitted; waiting for opponent to confirm ──

  if (pendingHomeScore !== null && pendingAwayScore !== null && scoreSubmittedByTeamId === myTeamId) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <WaitingView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          pendingHomeScore={pendingHomeScore}
          pendingAwayScore={pendingAwayScore}
          matchId={matchId}
          scoreSubmittedAt={scoreSubmittedAt ?? null}
          isTournament={isTournament}
          unmatchedNames={seriesUnmatched}
          mode={replayAnalysisMode}
        />
      </div>
    );
  }

  // ── Opponent submitted; this captain needs to confirm or dispute ──

  if (pendingHomeScore !== null && pendingAwayScore !== null && scoreSubmittedByTeamId !== null) {
    const submitterTeam = scoreSubmittedByTeamId === homeTeam.id ? homeTeam : awayTeam;
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <OpponentSubmittedView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          pendingHomeScore={pendingHomeScore}
          pendingAwayScore={pendingAwayScore}
          submitterTeamName={submitterTeam.name}
          matchId={matchId}
          myTeamId={myTeamId}
          scoreSubmittedAt={scoreSubmittedAt ?? null}
          isTournament={isTournament}
          unmatchedNames={seriesUnmatched}
          mode={replayAnalysisMode}
        />
      </div>
    );
  }

  // ── They rejected our submission; we resubmit or stand by it ──
  //
  // A rejection clears pending_*, so this sits below both pending branches and
  // never competes with them: a fresh submission from either side supersedes it.

  if (
    !resubmitting &&
    pendingHomeScore === null &&
    scoreRejectedByTeamId !== null &&
    scoreRejectedByTeamId !== myTeamId
  ) {
    const rejecter = scoreRejectedByTeamId === homeTeam.id ? homeTeam : awayTeam;
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <RejectedView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          rejectedHome={scoreRejectedHome}
          rejectedAway={scoreRejectedAway}
          rejecterName={rejecter.name}
          matchId={matchId}
          onResubmit={() => setResubmitting(true)}
        />
      </div>
    );
  }

  // ── Opponent still has an earlier match to finish before they play us ──

  if (opponentNotReady) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <div className="px-5 py-8 text-center space-y-2">
          <p className="text-3xl">⏳</p>
          <p className="text-sm font-semibold text-amber-300">
            Waiting on {opponentName ?? "your opponent"}
          </p>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {`${opponentName ?? "Your opponent"} still has an earlier match to play before they face you. You'll be able to report the result here once they've finished it.`}
          </p>
        </div>
      </div>
    );
  }

  // ── Both teams must check in before either can report (tournament only) ──
  // Placed after the pending-result branches so a series submitted before the window
  // expired can still be confirmed or disputed.

  if (checkInPending) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {panelHeader("Check-in")}
        <CheckInView
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          bestOf={bestOf}
          matchId={matchId}
          iCheckedIn={iCheckedIn}
          oppCheckedIn={oppCheckedIn}
          checkinDeadline={checkinDeadline}
          opponentName={opponentName}
        />
      </div>
    );
  }

  // ── Upload flow (no pending result yet) ──

  if (submitted) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <div className="px-5 py-8 text-center space-y-1">
          <p className="text-sm font-semibold text-amber-400">Result submitted — awaiting opponent confirmation</p>
          <p className="text-xs text-zinc-500">The opposing captain will see your claimed score on their team page.</p>
        </div>
      </div>
    );
  }

  // ── Score-only flow (event isn't tracking stats, so no replays to upload) ──

  if (!statsEnabled) {
    const iAmHome = myTeamId === homeTeam?.id;
    const enteredHome = Number(homeScoreInput);
    const enteredAway = Number(awayScoreInput);
    const bothEntered = homeScoreInput !== "" && awayScoreInput !== "";
    const previewWinner = bothEntered && isLegalSeriesScore(bestOf, enteredHome, enteredAway)
      ? (enteredHome > enteredAway ? homeTeam : awayTeam)
      : null;
    return (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        {header}
        <div className="p-5 space-y-6">
          <SeriesScoreboard
            homeTeam={homeTeam}
            awayTeam={awayTeam}
            myTeamId={myTeamId}
            homeScore={homeScoreInput}
            awayScore={awayScoreInput}
            caption={
              <p className="text-xs text-zinc-600 uppercase tracking-wider text-center">
                {previewWinner ? `${previewWinner.name} wins` : `BO${bestOf}`}
              </p>
            }
          />

          <div>
            <p className="text-xs text-zinc-400 mb-2.5">
              Enter how many games each team won — not the goals in a game.
            </p>
            {/* Same order as the scoreboard above — my team's field on the left,
                or the two rows disagree about which number is whose. */}
            <div className="flex items-end gap-3">
              <ScoreField
                team={iAmHome ? homeTeam : awayTeam}
                isMine
                value={iAmHome ? homeScoreInput : awayScoreInput}
                onChange={iAmHome ? setHomeScoreInput : setAwayScoreInput}
              />
              <span className="pb-3 text-lg font-bold text-zinc-600">–</span>
              <ScoreField
                team={iAmHome ? awayTeam : homeTeam}
                isMine={false}
                value={iAmHome ? awayScoreInput : homeScoreInput}
                onChange={iAmHome ? setAwayScoreInput : setHomeScoreInput}
              />
            </div>
          </div>

          <p className="text-[11px] text-zinc-500 text-center">
            This event doesn&apos;t track player stats, so no replays are needed — just report the series score.
            Your opponent confirms it before it counts.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              onClick={handleScoreOnlySubmit}
              disabled={submitting || !bothEntered}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
            >
              {submitting ? "Submitting…" : "Submit Series Result"}
            </button>
            {/* Not sharing Submit's !bothEntered: a team gives the match up
                instead of entering a score, not after. */}
            <ForfeitControl
              matchId={matchId}
              votes={forfeitVotes}
              required={forfeitRequired}
              iVoted={iVotedToForfeit}
            />
            {submitError && <p className="text-xs text-red-400">{submitError}</p>}
          </div>
        </div>
      </div>
    );
  }

  const seriesWinner = seriesOver
    ? (homeWins > awayWins ? homeTeam : awayTeam)
    : null;

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
      {header}

      <input
        ref={fileInputRef}
        type="file"
        accept=".replay"
        className="hidden"
        onChange={onFileChange}
      />

      <div className="p-5 space-y-6">
        {/* Teams + score header */}
        <SeriesScoreboard
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          myTeamId={myTeamId}
          homeScore={homeWins}
          awayScore={awayWins}
          caption={
            <p className="text-xs text-zinc-600 uppercase tracking-wider text-center">
              {seriesWinner
                ? `${seriesWinner.name} wins`
                : `BO${needed * 2 - 1}`}
            </p>
          }
        />

        {/* Game slots */}
        <div className="space-y-2">
          {slots.map((slot, i) => {
            if (slot.status === "locked") return null;
            const isWaiting   = slot.status === "waiting";
            const isDone      = slot.status === "done";
            const isAnalyzing = slot.status === "analyzing";
            const isError     = slot.status === "error";

            return (
              <div
                key={i}
                onDragOver={isWaiting ? (e) => e.preventDefault() : undefined}
                onDrop={isWaiting ? (e) => onDrop(e, i) : undefined}
                onClick={
                  isWaiting ? () => openFilePicker(i)
                  : isError  ? () => retrySlot(i)
                  : undefined
                }
                className={[
                  "flex items-center gap-3 rounded-lg px-4 py-3 border select-none transition-colors",
                  isWaiting   && "border-dashed border-indigo-500/50 bg-indigo-950/20 cursor-pointer hover:border-indigo-400/60 hover:bg-indigo-950/30",
                  isDone      && "border-zinc-700 bg-zinc-800",
                  isAnalyzing && "border-zinc-700 bg-zinc-800",
                  isError     && "border-red-700/40 bg-red-950/10 cursor-pointer",
                ].filter(Boolean).join(" ")}
              >
                <span className={`text-xs font-semibold uppercase tracking-wider w-14 shrink-0 ${
                  isWaiting ? "text-indigo-400" : "text-zinc-500"
                }`}>
                  Game {i + 1}
                </span>

                {isWaiting && (
                  <span className="text-xs text-zinc-400 flex-1">
                    Drop <span className="font-mono text-indigo-300">.replay</span> here or click to browse
                    <span className="text-zinc-600"> · max {MAX_REPLAY_LABEL}</span>
                  </span>
                )}

                {isAnalyzing && (
                  <span className="flex-1 text-xs text-zinc-400 flex items-center gap-2">
                    <span className="inline-block w-3 h-3 border-2 border-zinc-600 border-t-indigo-400 rounded-full animate-spin shrink-0" />
                    Analyzing…
                  </span>
                )}

                {isDone && (() => {
                  const s = slot as Extract<SlotState, { status: "done" }>;
                  const winner = s.homeWon ? homeTeam : awayTeam!;
                  const [winGoals, loseGoals] = s.homeWon ? [s.homeGoals, s.awayGoals] : [s.awayGoals, s.homeGoals];
                  return (
                    <>
                      <span className="flex-1 text-xs text-zinc-300">
                        {winner.name} won{" "}
                        <span className="font-semibold tabular-nums text-white">{winGoals}–{loseGoals}</span>
                      </span>
                      {s.unmatchedNames.length > 0 && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                          replayAnalysisMode === "strict"
                            ? "bg-red-700/40 text-red-300"
                            : "bg-amber-700/40 text-amber-300"
                        }`}>
                          {s.unmatchedNames.length} unmatched
                        </span>
                      )}
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                        s.homeWon
                          ? "bg-indigo-700/40 text-indigo-300"
                          : "bg-rose-700/40 text-rose-300"
                      }`}>
                        {s.homeWon ? "Home" : "Away"}
                      </span>
                    </>
                  );
                })()}

                {isError && (
                  <span className="flex-1 text-xs text-red-400">
                    {(slot as { message: string }).message} — click to retry
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <UnmatchedNote
          names={slots.flatMap((s) => (s.status === "done" ? s.unmatchedNames : []))}
          mode={replayAnalysisMode}
        />

        {/* Help note */}
        <p className="text-[11px] text-zinc-500 text-center">
          Having trouble? If a replay won&apos;t upload, contact an admin to report the score.
        </p>

        {/* Submit (any team member, series decided) — Forfeit sits beside it but
            outside the condition: a team gives a match up *instead* of playing it
            out, so gating it on the series being decided would show it only once
            nobody needs it. */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {seriesOver && (
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
            >
              {submitting ? "Submitting…" : "Submit Series Result"}
            </button>
          )}
          <ForfeitControl
            matchId={matchId}
            votes={forfeitVotes}
            required={forfeitRequired}
            iVoted={iVotedToForfeit}
          />
          {submitError && <p className="text-xs text-red-400">{submitError}</p>}
        </div>
      </div>
    </div>
  );
}
