// Statements Epic Games' event-license terms require, word for word
// (Section 2(a)(xiii–xiv)). Never paraphrase, shorten or re-case them.
//
// - Event rules carry all three.
// - Event marketing (event pages, sign-up, the login page, Discord event
//   announcements) carries the first two, since players submit personal
//   information to take part.
// Epic also requires that players be given the event rules before the event
// starts: the Rules tab on every event page and /dashboard/rules do that.

export const EPIC_NOT_SPONSOR =
  "THIS EVENT IS NOT SPONSORED, ENDORSED, OR ADMINISTERED BY EPIC GAMES, INC.";

export const EPIC_INFO_TO_ORGANIZER =
  "THE INFORMATION PLAYERS PROVIDE IN CONNECTION WITH THIS EVENT IS BEING PROVIDED TO EVENT ORGANIZER AND NOT TO EPIC GAMES, INC.";

export const EPIC_RELEASE =
  "BY PARTICIPATING IN THIS EVENT, TO THE EXTENT PERMITTED BY APPLICABLE LAW, PLAYERS AGREE TO RELEASE AND HOLD HARMLESS EPIC GAMES, INC., ITS LICENSORS, ITS AND THEIR AFFILIATES, AND ITS AND THEIR EMPLOYEES, OFFICERS, DIRECTORS, AGENTS, CONTRACTORS, AND OTHER REPRESENTATIVES FROM ALL CLAIMS, DEMANDS, ACTIONS, LOSSES, LIABILITIES, AND EXPENSES RELATED TO THE EVENT.";

export const EPIC_MARKETING_NOTICES = [EPIC_NOT_SPONSOR, EPIC_INFO_TO_ORGANIZER] as const;
export const EPIC_RULES_NOTICES = [EPIC_NOT_SPONSOR, EPIC_INFO_TO_ORGANIZER, EPIC_RELEASE] as const;
