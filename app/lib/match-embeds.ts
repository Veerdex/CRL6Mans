// Every message the bot posts into a match channel. Pure formatting with no
// Supabase import, so it stays out of discord-bot.ts's orbit and can be read and
// tested on its own — same convention as draft-embeds.ts and clip-embeds.ts.
//
// A mention inside an embed notifies nobody. So every ping lives in the message
// `content` above the embed, and the embed itself only ever carries names already
// rendered as plain text. `channelPost` builds `content` and `allowed_mentions`
// from the same ping list, which is what keeps the two from drifting: a ping that
// isn't in the content can't notify, and one that isn't in allowed_mentions is
// stripped by Discord. Everything player-supplied (team names, sub reasons, an
// admin's rejection note) therefore lands in the embed, where a team called
// "@everyone" is inert text instead of a server-wide ping.

import type { AllowedMentions, DiscordEmbed } from "./discord-api";
import { formatRating, shownRatingFromRow } from "./rating";

const BRAND_ORANGE = 0xe88a24;
const BRAND_BLUE = 0x3736ac;
const OK_GREEN = 0x22c55e;
const WARN_AMBER = 0xd97706;
const BAD_RED = 0xdc2626;

// Discord 400s the whole message on an over-long part rather than truncating it,
// and free text reaches these builders from players and admins.
const TITLE_LIMIT = 256;
const DESC_LIMIT = 4096;
const FIELD_LIMIT = 1024;

const clamp = (s: string, limit: number): string =>
  s.length <= limit ? s : `${s.slice(0, limit - 1)}…`;

// Names that reach an embed from outside the league's own data — a Rocket League
// display name read out of a replay file is the worst case, since it is whatever
// that player typed and they are not necessarily one of ours.
//
// This is about what the embed *draws*, not about notifications: a mention in an
// embed notifies nobody either way. But `<@&123>` would render as a role chip,
// making a replay look like it named a real team, and `@everyone` would render
// as the server-wide chip. Both read as something the bot said. A zero-width
// space after the leading character leaves the name legible and inert.
const plain = (s: string): string =>
  s.replace(/@/g, "@​").replace(/</g, "<​").replace(/`/g, "'");

/** A role ping: the text that goes in `content`, and the ID that whitelists it. */
export type Ping = { text: string; id: string };

/**
 * A ping for the guild role matching a team name, or null when no such role
 * exists. Null means no ping rather than a bolded fallback name — the name is
 * already in the embed, so a fallback would only duplicate it in the content.
 *
 * `GET /guilds/{id}/roles` includes the `@everyone` role by that literal name,
 * so a team called "@everyone" would otherwise match it by name and get the
 * whole server pinged through the bot. Team names are player-supplied, so that
 * role is excluded here, where every match-channel ping is resolved.
 */
export function teamPing(
  teamName: string,
  roles: Array<{ id: string; name: string }>,
): Ping | null {
  if (teamName === "@everyone" || teamName === "@here") return null;
  const role = roles.find((r) => r.name === teamName && r.name !== "@everyone");
  return role ? { text: `<@&${role.id}>`, id: role.id } : null;
}

/** A ping for a role already known by ID (the moderator role, for escalations). */
export function rolePing(roleId: string | null | undefined): Ping | null {
  return roleId ? { text: `<@&${roleId}>`, id: roleId } : null;
}

export type ChannelPost = {
  content: string;
  embeds: DiscordEmbed[];
  allowed_mentions: AllowedMentions;
};

function channelPost(pings: Array<Ping | null>, embed: DiscordEmbed): ChannelPost {
  const live = pings.filter((p): p is Ping => !!p);
  return {
    content: live.map((p) => p.text).join(" "),
    embeds: [embed],
    allowed_mentions: { parse: [], roles: [...new Set(live.map((p) => p.id))] },
  };
}

// No home/away marking: the only thing the distinction decided in-channel was
// who creates the lobby, and the lobby field now names that team outright.
//
// Each side is drawn as its role mention, falling back to bold text when the
// role doesn't resolve. This is presentation only — a mention inside an embed
// notifies nobody, so the pings `channelPost` puts in `content` are still what
// reaches the team. It also keeps the content free of player-supplied text:
// `teamPing` is what resolved these, so the `@everyone` guard still applies.
const teamLabel = (name: string, ping: Ping | null): string =>
  ping ? ping.text : `**${name}**`;

const vs = (teams: IntroTeams): string =>
  `${teamLabel(teams.homeName, teams.homePing)}  vs  ${teamLabel(teams.awayName, teams.awayPing)}`;

// ─── Channel intro ──────────────────────────────────────────────────────────────

export type IntroTeams = {
  homeName: string;
  awayName: string;
  homePing: Ping | null;
  awayPing: Ping | null;
  bestOf: number;
};

export function tournamentIntroPost(
  teams: IntroTeams,
  lobby: { name: string; password: string },
  needsCheckIn: boolean,
  subsAllowed: boolean,
): ChannelPost {
  // A bracket reset has no check-in at all and must not be told it does, and a
  // team sign-up event (or subs switched off) refuses every sub request.
  const commands = [
    ...(needsCheckIn ? ["/checkin"] : []),
    "/report",
    ...(subsAllowed ? ["/sub"] : []),
    "/approve", "/reject", "/dispute", "/forfeit",
  ];
  const fields: DiscordEmbed["fields"] = [
    { name: "Format", value: `Best of ${teams.bestOf}`, inline: true },
    {
      // The team that makes the lobby is named in the value, not the heading:
      // a field name renders as literal text, so a mention there would read as
      // a raw `<@&id>`. Clamped because the fallback branch puts a
      // player-supplied team name in it.
      name: "Lobby",
      value: clamp(
        `${teamLabel(teams.awayName, teams.awayPing)} makes the lobby\n` +
          `Name: \`${lobby.name}\`\nPassword: \`${lobby.password}\``,
        FIELD_LIMIT,
      ),
    },
    { name: "Commands", value: commands.map((c) => `\`${c}\``).join("\n") },
  ];
  return channelPost([teams.homePing, teams.awayPing], {
    title: "Match Ready",
    color: BRAND_BLUE,
    description: vs(teams),
    fields,
    footer: { text: "Report your result with /report here, or on the website under My Team." },
  });
}

/**
 * The standalone-season intro. `scheduleLines` and `coordinateLine` are resolved
 * from the round's schedule by the caller, which is where the DB lives.
 */
export function seasonIntroPost(
  teams: IntroTeams,
  roundNum: number,
  schedule: { lines: string; coordinate: string },
  rulesRef: string,
): ChannelPost {
  return channelPost([teams.homePing, teams.awayPing], {
    title: clamp(`Welcome to Round ${roundNum}!`, TITLE_LIMIT),
    color: BRAND_BLUE,
    description: vs(teams),
    fields: [
      { name: "Format", value: `Best of ${teams.bestOf}`, inline: true },
      { name: "When", value: clamp(schedule.lines, FIELD_LIMIT) },
      {
        name: "Before you play",
        value: clamp(
          `${schedule.coordinate}\n` +
            `• Need a sub? Follow the procedure in the rulebook (${rulesRef}). ` +
            `A match played with an illegal sub is forfeited.\n` +
            `• Report your result with \`/report\` here, or on the website under My Team.`,
          FIELD_LIMIT,
        ),
      },
    ],
  });
}

// ─── Check-in ───────────────────────────────────────────────────────────────────

// One line, the same one, whichever team this is. A check-in is a fact about one
// team and that is all it reports: the channel ends up as two identical lines,
// which is the shortest thing that still shows both teams are in.
//
// `bothIn` therefore decides only who is pinged. The first check-in pings the
// opponent, because they are the one who still has to act; the second pings both,
// because the only thing left to tell either side is that the match can start.
export function checkInPost(args: {
  teamName: string;
  teamPing: Ping | null;
  oppPing: Ping | null;
  bothIn: boolean;
}): ChannelPost {
  return channelPost(args.bothIn ? [args.teamPing, args.oppPing] : [args.oppPing], {
    title: "Checked in",
    color: OK_GREEN,
    description: `**${args.teamName}** checked in.`,
  });
}

// ─── Match result ───────────────────────────────────────────────────────────────

// A forfeited match is never shown as a scoreline. The score it carries is
// bookkeeping that lets the bracket advance someone — the check-in sweeper writes
// 1–0, a disqualification or a forfeit vote writes the full best-of — but nobody
// played those games, so printing them would claim a result that never happened.
// The same rule the bracket's FF cell and computeGroupStandings already follow.
//
// `forfeit` is required rather than optional, like computeGroupStandings' flag, so
// every caller has to say where it got it: defaulting it to false would silently
// print a scoreline for exactly the matches that have none.
//
// Winner and loser come from the scores rather than a passed-in name, because a
// draw cannot reach here: validateSeriesScore requires the winning side to have
// exactly winsNeeded and the other strictly fewer, and every other caller hands
// in a hard-coded unequal pair.
export function matchResultPost(args: {
  homeName: string;
  awayName: string;
  homePing: Ping | null;
  awayPing: Ping | null;
  homeScore: number;
  awayScore: number;
  forfeit: boolean;
}): ChannelPost {
  const homeWon = args.homeScore > args.awayScore;
  const winner = homeWon ? args.homeName : args.awayName;
  const loser = homeWon ? args.awayName : args.homeName;

  return channelPost([args.homePing, args.awayPing], {
    title: args.forfeit ? "Match forfeited" : "Match result",
    color: args.forfeit ? WARN_AMBER : OK_GREEN,
    description: args.forfeit
      ? `**${loser}** forfeited.\n🏆 **${winner}** wins!`
      : `**${args.homeName}** ${args.homeScore}–${args.awayScore} **${args.awayName}**\n` +
        `🏆 **${winner}** wins!`,
  });
}

// ─── Forfeit ────────────────────────────────────────────────────────────────────

// A teammate has pressed Forfeit and the team is one vote short.
//
// Only the forfeiting team is pinged: the vote this is asking for can only come
// from them, and the other team has nothing to do about it. They still read it
// in the channel, which is the point of posting it publicly at all — a team
// cannot give a match up quietly.
//
// There is no deciding-vote counterpart to this post. The vote that lands the
// forfeit reports the match, and reporting a match posts matchResultPost and
// then deletes the channel, so a second embed here would be a race to be read.
//
// Names the player who voted, not their team: the team hasn't decided anything
// yet, and the teammate being asked to agree needs to know who already did.
// Run through `plain()` because a username is whatever that player set it to.
export function forfeitVotePost(args: {
  playerName: string;
  teamPing: Ping | null;
  votes: number;
  required: number;
}): ChannelPost {
  return channelPost([args.teamPing], {
    title: "Forfeit vote",
    color: WARN_AMBER,
    description:
      `**${plain(args.playerName)}** has voted to forfeit — **${args.votes} of ${args.required}**. ` +
      `A teammate has to agree before it counts. Until then the series is still on, and ` +
      `whoever voted can take it back.`,
  });
}

// ─── Score reporting ────────────────────────────────────────────────────────────

// Names the winner and the loser rather than leaving the reader to work out
// which way round a bare "3–1" goes — the team being asked to approve it is the
// one that lost more often than not, and an ambiguous scoreline is the thing
// most likely to get waved through.
//
// `unmatchedNames` is the warning the website shows the confirming team in
// UnmatchedNote, carried into the channel so a captain approving from Discord
// sees it too. Modes differ in consequence, not just in tone: on loose those
// players simply get no stats, while on strict the whole series goes to an
// admin once both teams accept.
export function seriesSubmittedPost(args: {
  teamName: string;
  oppPing: Ping | null;
  homeName: string;
  awayName: string;
  homeWins: number;
  awayWins: number;
  unmatchedNames?: string[];
  replayAnalysisMode?: "loose" | "strict";
}): ChannelPost {
  const homeWon = args.homeWins > args.awayWins;
  const winner = homeWon ? args.homeName : args.awayName;
  const loser = homeWon ? args.awayName : args.homeName;
  const winnerWins = Math.max(args.homeWins, args.awayWins);
  const loserWins = Math.min(args.homeWins, args.awayWins);

  const unmatched = [...new Set(args.unmatchedNames ?? [])];
  const strict = args.replayAnalysisMode === "strict";
  const fields: DiscordEmbed["fields"] = unmatched.length
    ? [
        {
          name: strict ? "Replays need review" : "Check these replays",
          value: clamp(
            `These players in the replays didn't match anyone on either roster: ` +
              `${unmatched.map((n) => `\`${plain(n)}\``).join(", ")}.\n\n` +
              (strict
                ? "The series will go to an admin for review once both teams accept it."
                : "Make sure these are the right replays before you approve — they won't earn stats for anyone."),
            FIELD_LIMIT,
          ),
        },
      ]
    : undefined;

  return channelPost([args.oppPing], {
    title: "Series result submitted",
    color: unmatched.length ? WARN_AMBER : BRAND_ORANGE,
    description:
      `**${plain(winner)}** beat **${plain(loser)}** **${winnerWins}–${loserWins}**.\n` +
      `Reported by **${plain(args.teamName)}**.`,
    fields,
    footer: {
      text: "Run /approve target:series or /reject target:series right here, or use the website under My Team.",
    },
  });
}

// Named "rejected", not "disputed". This is the first round and it is routine —
// usually a typo — so it stays between the teams and no staff are pulled in.
// seriesEscalatedPost below is the one that means they could not settle it.
export function seriesRejectedPost(args: { teamName: string; oppPing: Ping | null }): ChannelPost {
  return channelPost([args.oppPing], {
    title: "Result rejected",
    color: WARN_AMBER,
    description:
      `**${args.teamName}** rejected the submitted result. Submit it again from My Team ` +
      `if the score was wrong — or if it was right, stand by it and staff will ` +
      `record the result.`,
    footer: { text: "Run /dispute target:series right here, or hit Dispute on My Team." },
  });
}

// The rejected team stood by its score, so staff now own the match. The ping is
// the moderators', not either team's: the teams can read this but there is
// nothing left for them to do, while staff cannot act on what they never saw.
// Push alone was the old answer and it is not enough — a browser subscription
// can be absent, stale or rejected outright, and then a disputed match sits
// until someone happens to open the admin panel. Same reasoning, and now the
// same ping, as subEscalatedPost.
export function seriesEscalatedPost(args: {
  teamName: string;
  homeWins: number;
  awayWins: number;
  modPing: Ping | null;
}): ChannelPost {
  return channelPost([args.modPing], {
    title: "Result disputed — staff reviewing",
    color: BAD_RED,
    description:
      `**${args.teamName}** disputed the rejection of its **${args.homeWins}–${args.awayWins}** ` +
      `submission. Staff have been notified and will record the result. ` +
      `Neither team can submit or confirm a score until they do.`,
  });
}

export function replayReviewPost(homeScore: number, awayScore: number): ChannelPost {
  return channelPost([], {
    title: "Replay review required",
    color: WARN_AMBER,
    description:
      `Both teams accepted the **${homeScore}–${awayScore}** result, but some players in the ` +
      `replays weren't recognised. An admin will review the replays and finalise the match.`,
  });
}

export function replayRejectedPost(reason: string): ChannelPost {
  return channelPost([], {
    title: "Replay submission rejected",
    color: BAD_RED,
    description: clamp(
      `An admin rejected this series' replay submission.\n\n` +
        `**Reason:** ${reason}\n\n` +
        `Please upload the correct replays and resubmit.`,
      DESC_LIMIT,
    ),
  });
}

// ─── Scheduling ─────────────────────────────────────────────────────────────────

export function timeProposedPost(args: {
  teamName: string;
  oppPing: Ping | null;
  ts: number;
  isNewTime: boolean;
  note: string;
}): ChannelPost {
  return channelPost([args.oppPing], {
    title: args.isNewTime ? "New match time proposed" : "Match time proposed",
    color: BRAND_ORANGE,
    description: clamp(
      `**${args.teamName}** proposed <t:${args.ts}:F> (<t:${args.ts}:R>).\n\n${args.note}`,
      DESC_LIMIT,
    ),
  });
}

export function timeAcceptedPost(args: {
  teamName: string;
  proposerPing: Ping | null;
  ts: number;
  needsAdmin: boolean;
}): ChannelPost {
  return channelPost([args.proposerPing], {
    title: args.needsAdmin ? "Time confirmed — awaiting admin" : "Match time locked in",
    color: args.needsAdmin ? WARN_AMBER : OK_GREEN,
    description: args.needsAdmin
      ? `**${args.teamName}** confirmed the out-of-window time <t:${args.ts}:F>. ` +
        `Awaiting admin approval before it's locked in.`
      : `**${args.teamName}** confirmed <t:${args.ts}:F>. See you then! 🎮`,
  });
}

export function timeWithdrawnPost(args: { teamName: string; oppPing: Ping | null }): ChannelPost {
  return channelPost([args.oppPing], {
    title: "Proposed time removed",
    color: BRAND_BLUE,
    description: `**${args.teamName}** removed the proposed match time.`,
  });
}

export function timeRejectedPost(args: {
  teamName: string;
  proposerPing: Ping | null;
  ts: number;
}): ChannelPost {
  return channelPost([args.proposerPing], {
    title: "Proposed time rejected",
    color: BAD_RED,
    description:
      `**${args.teamName}** rejected the proposed time (<t:${args.ts}:F>).\n` +
      `Please propose a new time.`,
  });
}

export function adminTimeApprovedPost(ts: number): ChannelPost {
  return channelPost([], {
    title: "Match time approved",
    color: OK_GREEN,
    description: `An admin approved <t:${ts}:F>. It's locked in — see you then! 🎮`,
  });
}

export function adminTimeDeclinedPost(): ChannelPost {
  return channelPost([], {
    title: "Match time declined",
    color: BAD_RED,
    description:
      "An admin declined the out-of-window time. " +
      "Please propose a new time within the scheduled window.",
  });
}

// ─── Substitutions ──────────────────────────────────────────────────────────────

export type SubPlayerRow = {
  username: string;
  peak_2v2: string;
  current_2v2: string;
  peak_3v3: string;
  current_3v3: string; rv_adjustment?: number | null;
  peak_1v1: string | null;
  current_1v1: string | null;
};

function rankField(label: string, p: SubPlayerRow): { name: string; value: string; inline: true } {
  return {
    name: clamp(`${label}: ${p.username}`, TITLE_LIMIT),
    value:
      `• All Time Peak 2v2: ${Number(p.peak_2v2).toLocaleString()}\n` +
      `• Season Peak 2v2: ${Number(p.current_2v2).toLocaleString()}\n` +
      `• All Time Peak 3v3: ${Number(p.peak_3v3).toLocaleString()}\n` +
      `• Season Peak 3v3: ${Number(p.current_3v3).toLocaleString()}\n` +
      `• Rank Value: ${formatRating(shownRatingFromRow(p))}`,
    inline: true,
  };
}

export function subRequestedPost(args: {
  teamName: string;
  oppPing: Ping | null;
  playerOut: SubPlayerRow;
  sub: SubPlayerRow;
  reason?: string | null;
}): ChannelPost {
  return channelPost([args.oppPing], {
    title: "Substitution requested",
    color: BRAND_ORANGE,
    description: clamp(
      `**${args.teamName}** requested a substitution.` +
        (args.reason ? `\n\n**Reason:** ${args.reason}` : ""),
      DESC_LIMIT,
    ),
    fields: [rankField("Out", args.playerOut), rankField("Sub", args.sub)],
    footer: { text: "Run /approve target:sub or /reject target:sub right here, or use the website under My Team." },
  });
}

export function subAcceptedPost(args: { teamName: string; playerOut: string }): ChannelPost {
  return channelPost([], {
    title: "Substitution accepted",
    color: OK_GREEN,
    description:
      `The substitution for **${args.teamName}** (in place of **${args.playerOut}**) ` +
      `was accepted by the opposing team.`,
  });
}

export function subRejectedPost(teamName: string): ChannelPost {
  return channelPost([], {
    title: "Substitution rejected",
    color: BAD_RED,
    description: `The opposing team rejected the substitution requested by **${teamName}**.`,
    footer: { text: "Run /dispute target:sub right here, or report it from My Team." },
  });
}

export function subEscalatedPost(args: { teamName: string; modPing: Ping | null }): ChannelPost {
  return channelPost([args.modPing], {
    title: "Substitution escalated to staff",
    color: WARN_AMBER,
    description: `**${args.teamName}** reported their rejected substitution for staff review.`,
  });
}

export function subAdminApprovedPost(args: { teamName: string; playerOut: string }): ChannelPost {
  return channelPost([], {
    title: "Substitution approved by staff",
    color: OK_GREEN,
    description: `Staff approved the substitution for **${args.teamName}** in place of **${args.playerOut}**.`,
  });
}

export function subCancelledPost(args: {
  teamName: string;
  playerOut: string;
  oppPing: Ping | null;
}): ChannelPost {
  return channelPost([args.oppPing], {
    title: "Substitution cancelled",
    color: BRAND_BLUE,
    description:
      `The substitution for **${args.teamName}** has been cancelled — ` +
      `**${args.playerOut}** will play as originally scheduled.`,
  });
}
