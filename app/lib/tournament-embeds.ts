// League-wide tournament announcements posted to the announcements channel.
// A pure leaf like match-embeds.ts, so it can be loaded by `node --test`.
//
// The announcements channel is public, so the tournament name, which an admin
// typed, goes only in the embed. `content` holds just the event-role ping and
// fixed text.

import type { DiscordEmbed } from "./discord-api";
import type { ChannelPost } from "./match-embeds";
import { EPIC_MARKETING_NOTICES } from "./epic-notices";

const BRAND_ORANGE = 0xe88a24;
const TITLE_LIMIT = 256;

const clamp = (s: string, limit: number): string =>
  s.length <= limit ? s : `${s.slice(0, limit - 1)}…`;

export const START_REMINDER_LEAD_MS = 2 * 60 * 60 * 1000;
// A reminder that can't go out by this point before the start is dropped, not
// sent late: "starts in 2 hours" posted 40 minutes out would mislead.
export const START_REMINDER_LATEST_MS = 90 * 60 * 1000;

export function tournamentStartingSoonPost(args: {
  roleId: string | null;
  name: string;
  startsAt: Date;
  presetName: string | null;
  teamSize: number;
  numTeams: number | null;
  statsEnabled: boolean;
  /** Teams were drafted or auto-balanced, so a player can still bring in a sub. */
  playerSignups: boolean;
  dashboardUrl: string;
}): ChannelPost {
  const ts = Math.floor(args.startsAt.getTime() / 1000);
  const format = [
    args.presetName,
    `${args.teamSize}v${args.teamSize}`,
    args.numTeams ? `${args.numTeams} teams` : null,
  ].filter(Boolean).join(" · ");

  const prep = [
    "• Be in Rocket League and Discord a few minutes early",
    ...(args.statsEnabled
      ? ["• Save every game's replay. You'll upload them on My Team or with `/report`"]
      : []),
    ...(args.playerSignups
      ? ["• Need a substitute? Request one on My Team now. It's easier than mid-match"]
      : []),
  ];

  const embed: DiscordEmbed = {
    title: clamp(`${args.name} starts in 2 hours`, TITLE_LIMIT),
    url: args.dashboardUrl,
    color: BRAND_ORANGE,
    description: `The bracket opens at **<t:${ts}:t>** (<t:${ts}:R>).`,
    fields: [
      { name: "Format", value: format },
      {
        name: "Check-in",
        value:
          "Your match channel opens when your match is due. Both teams have 10 minutes to " +
          "`/checkin`, and a team that misses it forfeits.",
      },
      { name: "Before you play", value: prep.join("\n") },
      { name: "Notice", value: EPIC_MARKETING_NOTICES.join("\n\n") },
    ],
  };

  const roles = args.roleId ? [args.roleId] : [];
  return {
    content: `${args.roleId ? `<@&${args.roleId}> ` : ""}**The tournament starts in 2 hours!**`,
    embeds: [embed],
    allowed_mentions: { parse: [], roles },
  };
}
