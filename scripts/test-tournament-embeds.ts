import { test } from "node:test";
import assert from "node:assert/strict";

import { tournamentStartingSoonPost } from "../app/lib/tournament-embeds";

const base = {
  roleId: "111",
  name: "Fall Invitational",
  startsAt: new Date("2026-12-01T03:00:00Z"),
  presetName: "Double Elimination",
  teamSize: 2,
  numTeams: 16,
  statsEnabled: true,
  playerSignups: true,
  dashboardUrl: "https://example.com/dashboard",
};

const prep = (post: ReturnType<typeof tournamentStartingSoonPost>) =>
  post.embeds[0].fields!.find((f) => f.name === "Before you play")!.value;

test("pings the event role and whitelists exactly it", () => {
  const post = tournamentStartingSoonPost(base);
  assert.ok(post.content.startsWith("<@&111> "));
  assert.deepEqual(post.allowed_mentions, { parse: [], roles: ["111"] });
});

test("no role means no ping and an empty whitelist", () => {
  const post = tournamentStartingSoonPost({ ...base, roleId: null });
  assert.ok(!post.content.includes("<@&"));
  assert.deepEqual(post.allowed_mentions.roles, []);
});

test("the tournament name never reaches content", () => {
  const post = tournamentStartingSoonPost({ ...base, name: "@everyone" });
  assert.ok(!post.content.includes("@everyone"));
  assert.equal(post.embeds[0].title, "@everyone starts in 2 hours");
});

test("start time renders as a Discord timestamp in the description", () => {
  const ts = Math.floor(base.startsAt.getTime() / 1000);
  assert.ok(tournamentStartingSoonPost(base).embeds[0].description!.includes(`<t:${ts}:t>`));
});

test("format line drops what it doesn't know", () => {
  const field = (p: ReturnType<typeof tournamentStartingSoonPost>) =>
    p.embeds[0].fields!.find((f) => f.name === "Format")!.value;
  assert.equal(field(tournamentStartingSoonPost(base)), "Double Elimination · 2v2 · 16 teams");
  assert.equal(field(tournamentStartingSoonPost({ ...base, presetName: null, numTeams: null })), "2v2");
});

test("replay line only for stats tournaments", () => {
  assert.match(prep(tournamentStartingSoonPost(base)), /replay/);
  assert.doesNotMatch(prep(tournamentStartingSoonPost({ ...base, statsEnabled: false })), /replay/);
});

test("sub line only when teams weren't pre-formed", () => {
  assert.match(prep(tournamentStartingSoonPost(base)), /substitute/);
  assert.doesNotMatch(prep(tournamentStartingSoonPost({ ...base, playerSignups: false })), /substitute/);
});

test("carries Epic's two required marketing statements, word for word", () => {
  const notice = tournamentStartingSoonPost(base).embeds[0].fields!.find((f) => f.name === "Notice")!.value;
  assert.ok(notice.includes("THIS EVENT IS NOT SPONSORED, ENDORSED, OR ADMINISTERED BY EPIC GAMES, INC."));
  assert.ok(notice.includes(
    "THE INFORMATION PLAYERS PROVIDE IN CONNECTION WITH THIS EVENT IS BEING PROVIDED TO EVENT ORGANIZER AND NOT TO EPIC GAMES, INC.",
  ));
  assert.ok(notice.length <= 1024);
});

test("a long name is clamped to Discord's title limit", () => {
  const post = tournamentStartingSoonPost({ ...base, name: "x".repeat(400) });
  assert.equal(post.embeds[0].title!.length, 256);
});
