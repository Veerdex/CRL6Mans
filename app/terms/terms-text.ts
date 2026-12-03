import { LEGAL } from "@/app/lib/legal";
import { EPIC_RULES_NOTICES } from "@/app/lib/epic-notices";

const { league, operator, contactEmail, governingState, minimumAge } = LEGAL;

export const TERMS_MARKDOWN = `
These Terms of Service ("Terms") govern your use of the ${league} website, its Discord bot, and the leagues, tournaments and other features run through them (together, the "Service"). The Service is operated by ${operator} ("we", "us"). By logging in or otherwise using the Service you agree to these Terms and to our [Privacy Policy](/privacy). If you do not agree, do not use the Service.

## 1. What the Service is — and is not

${league} runs drafted Rocket League seasons and tournaments for college players. It is a community-run league.

**${league} is not affiliated with, endorsed by, or sponsored by** Psyonix, Epic Games, the official Collegiate Rocket League, Discord, or any college or university. Rocket League and related marks are trademarks of their respective owners and are used only to describe the game we play.

For every season and tournament run through the Service:

${EPIC_RULES_NOTICES.map((n) => `**${n}**`).join("\n\n")}

## 2. Eligibility

To register as a player you must:

- be at least **${minimumAge} years old**;
- attend, or have attended, an eligible college or university as defined in the league [Rules](/dashboard/rules) (currently, a school located west of the Mississippi River), and be able to show proof;
- have a Discord account in good standing and be a member of our Discord server;
- hold only **one** account — no alternate accounts, and no sharing an account with anyone else.

Visitors and sponsor guest accounts may view parts of the Service without registering as players. Anyone under ${minimumAge} may not use the Service.

## 3. Your account

You log in with Discord. You are responsible for activity on your account and for keeping your Discord account secure. Information you give us — your tracker profile, ranks, enrollment proof and platform accounts — must be accurate and your own. Staff may ask you to re-verify it at any time.

## 4. Conduct

You agree to follow the league [Rules](/dashboard/rules), which form part of these Terms, and not to:

- cheat, use exploits or third-party tools that give an unfair advantage, or let anyone else play on your account;
- misrepresent your skill (for example, smurfing or understating your ranks), your identity or your school;
- fix, throw or otherwise manipulate a match, a series or a result, or submit false or altered replays or scores;
- harass, threaten, impersonate or discriminate against anyone, or post someone else's personal information;
- post content that is unlawful, hateful, sexually explicit, or infringes someone else's rights;
- scrape, overload, probe or interfere with the Service, or try to access data or features you are not authorized to use.

You must also follow Discord's Terms of Service and the terms of Rocket League and Epic Games.

## 5. Moderation

League staff may, at their discretion, warn, time out, kick or ban a player; remove a player from a team, a draft or an event; forfeit or void a match; and correct stats, ratings or results. We try to apply the Rules consistently, but staff decisions are final within the league. You can ask for a decision to be reviewed by contacting staff in Discord or emailing ${contactEmail}.

## 6. Events, ratings and stats

We may change, reschedule or cancel any season, tournament, format or rule, including after it has started. Ratings such as Rank Value, seeding and predictions are our own estimates and carry no guarantee. Match results, game stats parsed from submitted replays, standings and career records are part of the league's competitive record.

## 7. Prizes

Some events offer prizes, which may be funded by a sponsor. Unless the rules for a specific event say otherwise:

- **Entry is free.** No purchase or payment is ever required to enter or to win, and prizes are awarded for skill, not chance.
- A prize is offered only once it has been announced for that event, together with its amount and how it is split. If an event's announcement does not say how a team prize is split, it is divided equally among the winning team's players who were rostered for the final.
- To receive a prize you must meet the eligibility requirements in section 2, be in good standing when the prize is paid, and give us the information needed to pay you — including any tax forms the law requires. You are responsible for any taxes on what you receive.
- A player or team that is disqualified, forfeits, or is found to have broken the Rules forfeits its prize, and we may recover a prize already paid.
- We pay prizes using a method we choose and will try to do so within 30 days after the event ends. A prize not claimed within 60 days of our request for payment details is forfeited.
- Prizes cannot be transferred or exchanged. Void where prohibited by law.

A sponsor that funds a prize does not run the event and is not responsible for its administration.

## 8. CRL Coins, wagers and fantasy

CRL Coins are a virtual, in-site points system. Coins are **given for free** and **cannot be bought, sold, traded for anything of value, transferred off the Service, or redeemed for money, prizes or goods**. They have no cash value and are not your property. Wagers and fantasy leagues use Coins only and exist for entertainment. We may adjust, expire or reset Coin balances, wagers and fantasy results at any time — for example, to correct an error or after a season ends.

Real-money betting on league matches through, or in connection with, the Service is not permitted, and no player may bet on a match they are playing in.

## 9. Supporting the league

Supporter memberships are offered through Patreon, and payments, billing, cancellations and refunds are handled under Patreon's terms, not by us. Supporter benefits are cosmetic or convenience features, may change over time, and never affect competitive outcomes.

## 10. Content you submit

You keep ownership of what you submit — clips, team names and logos, replays, display names and other content. You grant us a worldwide, non-exclusive, royalty-free licence to host, store, reproduce, display, adapt (for example, resize or crop) and distribute that content to operate and promote the Service, including posting clips, logos and results in our Discord server. This licence ends when your content is removed from the Service, except for copies already shared or kept in the league's competitive record.

You confirm you have the right to submit what you submit. We may remove any content for any reason. If you believe content on the Service infringes your rights, email ${contactEmail}.

## 11. Sponsors and third parties

Sponsors may appear on the Service and may be given guest accounts that can view it. Sponsors are responsible for their own content, offers and promo codes, and any dealings you have with a sponsor are between you and that sponsor. The Service links to and embeds third-party services (such as Discord, Patreon, YouTube, Medal, Streamable, Twitch and tracker sites) that have their own terms, and we are not responsible for them.

## 12. Our property

The Service — its software, design, league name and branding, and the compilation of league data — belongs to us or our licensors. You may not copy, scrape or redistribute it except as these Terms allow.

## 13. Ending your use

You may stop using the Service at any time and may ask us to delete your account as described in the [Privacy Policy](/privacy). We may suspend or end your access at any time, including for breaking these Terms. Sections 7–8 and 10–16 survive the end of your use.

## 14. Disclaimers

The Service is provided **"as is" and "as available"**, without warranties of any kind, express or implied, including fitness for a particular purpose and non-infringement. We do not guarantee that the Service will be uninterrupted, error-free or secure, or that any event will take place as scheduled.

## 15. Limitation of liability

To the fullest extent the law allows, we are not liable for any indirect, incidental, special, consequential or punitive damages, or for lost data, profits or opportunities, arising from your use of the Service. Our total liability for any claim relating to the Service is limited to the greater of the amount you paid us in the 12 months before the claim or US $50.

You agree to indemnify us against claims arising from your content or your breach of these Terms.

## 16. Governing law and disputes

These Terms are governed by the laws of the State of ${governingState}, without regard to its conflict-of-law rules. Before filing any claim, you agree to contact us at ${contactEmail} and try to resolve it informally for at least 30 days. Any dispute that is not resolved will be brought only in the state or federal courts located in ${governingState}, and you and we consent to their jurisdiction.

## 17. Changes to these Terms

We may update these Terms. We will change the effective date above and announce material changes in our Discord server or on the Service. If you keep using the Service after a change takes effect, you accept the updated Terms.

## 18. Contact

Questions about these Terms: **${contactEmail}**.
`;
