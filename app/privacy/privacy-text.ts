import { LEGAL } from "@/app/lib/legal";

const { league, operator, contactEmail, minimumAge } = LEGAL;

export const PRIVACY_MARKDOWN = `
This Privacy Policy explains what information ${league}, operated by ${operator} ("we", "us"), collects through its website and Discord bot (the "Service"), how we use it, who can see it, and the choices you have. It is part of our [Terms of Service](/terms).

**The short version:** we collect what we need to run a league — your Discord identity, your Rocket League profile and ranks, your match results and stats, and proof of your school. Logging in does not give us your email address. We delete your enrollment proof once your registration has been reviewed. We do not sell your information or use it for advertising.

## 1. Information we collect

### From Discord, when you log in
We ask Discord only for the **identify** permission, which gives us your Discord user ID, username, display name and avatar, and whether your Discord account has two-factor authentication turned on. **We do not receive your email address or your Discord password.** We also check whether you are a member of our Discord server and manage the league roles you hold there.

### When you register
- your Rocket League tracker profile link;
- **proof of college attendance** — a photo or document you upload. Please cover anything we don't need, such as ID numbers, date of birth or address;
- whether you are willing to substitute.

### When you take part
- the ranks (MMR) you confirm when joining an event;
- the platform accounts (such as Epic or Steam) you link, with their in-game names and IDs, and any replay you upload to verify one;
- your team, draft and event entries, match results, check-ins, forfeit votes, substitute requests and reports;
- **replay files you submit** and the per-game stats we parse from them (goals, assists, saves, shots and score);
- ratings we calculate from your ranks and results;
- clips, team names, team logos and other content you submit, and the likes you give;
- CRL Coin balances, wagers, fantasy teams and minigame scores;
- your settings, such as theme, layout and notification preferences;
- moderation records, such as warnings, kick and ban reasons, and their dates.

### If you connect Patreon
Your Patreon user and membership IDs, tier, pledge amounts, membership status, the access tokens that let us keep your benefits in sync, and whether you chose to show your support publicly. Patreon processes all payments — **we never see your card or bank details.**

### If you turn on notifications
A browser push subscription: an endpoint address and encryption keys issued by your browser.

### If you apply to sponsor
The business name, website and description, the contact name, email address and Discord username, and the logo and images you upload with a sponsorship application, plus the months and tournament name you ask for. Staff use them to review the application and to contact you, and an approved sponsor's business name, logo and links are shown publicly. A rejected application's images are deleted when it is rejected.

### Automatically
- **Cookies** — see section 5.
- **Usage analytics.** Vercel Web Analytics and Speed Insights measure page views and performance. Vercel describes these as not using cookies. We also keep our own counters of visits, registrations and tab views, and daily totals of how often each sponsor's logo or link is seen and clicked (by page, placement and device type). None of these record who you are; we may share the sponsor totals with that sponsor.
- **Server logs** kept by our hosting provider, which can include IP addresses and browser information.

## 2. How we use it

- to log you in and keep you logged in;
- to verify that you are eligible — ${minimumAge} or older and attending or having attended an eligible school — and that you have one account;
- to run drafts, teams, schedules and matches, and to calculate ratings, standings and stats;
- to verify match results and detect cheating, smurfing and alternate accounts;
- to post announcements, results and match channels in Discord, and to send you Discord messages and push notifications about your matches and the league;
- to award and pay prizes, when an event offers them;
- to provide Patreon supporter benefits;
- to moderate the league and enforce our Terms;
- to understand how the Service is used and to improve it.

## 3. Who can see your information

| Who | What they can see |
|---|---|
| **Anyone, without logging in** | Only league-wide totals on the login page, such as numbers of players and events. Team logos are stored at public web addresses. |
| **Members of our Discord server** | What the bot posts: names, team rosters, draft picks, match results, clips and announcements. Any member can also use the bot's \`/profile\`, \`/stats\` and \`/coins\` commands to look up a player's profile, stats, ratings and Coin balance. |
| **Anyone logged in to the site** — players, sponsor guests and staff | Your display name, username and avatar; your team; your tracker link and ranks; your ratings, results, stats and awards; clips you submit; your Coin balance on the leaderboard; and your Patreon support, if you made it public. |
| **League staff** | All of the above, plus your registration and enrollment proof while it is under review, linked platform accounts and verification replays, submitted replay files, and moderation records. |

We do not sell or rent your personal information, and we do not share it with advertisers.

## 4. Service providers

We rely on these providers to run the Service, and they process data on our behalf or under their own policies:

- **Discord** — login, our server, roles and bot messages;
- **Supabase** — our database and private file storage;
- **Vercel** — hosting, analytics and performance monitoring;
- **Patreon** — supporter memberships and payments;
- **Stripe** — sponsorship invoices and payments. Stripe handles card and bank details; we never see them;
- **your browser's push service** (for example Google, Mozilla or Apple) — delivering notifications;
- **YouTube, Medal, Streamable and Twitch** — clips we embed. The login page's background video is a YouTube embed. We load YouTube videos through YouTube's privacy-enhanced mode (youtube-nocookie.com), which limits the cookies YouTube sets, though it may still set some when a video plays; the other services may set their own cookies when their content loads.

We may also disclose information if the law requires it, to protect the safety of our players or the public, or as part of a transfer of the league to a new operator.

## 5. Cookies

| Cookie | Purpose |
|---|---|
| \`session\` | keeps you logged in (a signed token, renewed while you are active, never longer than 30 days without logging in again) |
| \`theme\` | remembers your colour theme |
| \`oauth_state\`, \`oauth_silent\`, \`patreon_oauth_state\` | short-lived security checks during Discord and Patreon login |
| \`testing_mode\`, \`notifications_disabled\` | staff-only testing switches |

We do not use advertising or cross-site tracking cookies. Third-party embeds may set their own — see section 4.

## 6. How long we keep it

- **Enrollment proof** is deleted once your registration is approved or rejected, or if your account is banned.
- **Platform verification replays** are deleted once the verification is decided or the account link is removed.
- **Analytics counters** are kept for about 14 months, and tab-view counts for about 45 days.
- **Match results, stats, awards and career records** are kept as the league's permanent competitive record.
- **Everything else** is kept for as long as your account exists, or as long as we need it to run the league, resolve disputes and enforce our rules. When you leave, we may keep moderation records so that bans stay enforceable.

## 7. Your choices and rights

- You can change your display name, theme and notification settings in Settings, disconnect Patreon, and turn push notifications off in your browser.
- You can ask us to **access, correct or delete** your personal information by emailing **${contactEmail}**. We will ask you to confirm the request through your Discord account, for example by messaging league staff, so that nobody else can make it for you. We will respond within 30 days. When we delete an account, results and stats that other players' records depend on may be kept with your name removed.
- Depending on where you live, you may have more rights under your local law. We will honour requests made under those laws.

## 8. Security

Enrollment proofs, replays and verification files are kept in private storage that only staff can open, through short-lived links. Logins are signed, and staff access to the admin panel requires two-factor authentication on Discord. No system is perfectly secure, so we cannot guarantee the security of your information.

## 9. Age

The Service is for people **${minimumAge} and older**. We do not knowingly collect information from anyone younger. If you believe someone under ${minimumAge} has registered, email ${contactEmail} and we will delete their information.

## 10. Where your data is processed

Our providers may store and process information in the United States and other countries where they operate.

## 11. Changes

We may update this policy. We will change the effective date above and announce material changes in our Discord server or on the Service.

## 12. Contact

Privacy questions and requests: **${contactEmail}**.
`;
