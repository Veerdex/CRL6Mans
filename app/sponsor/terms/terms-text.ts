import { LEGAL } from "@/app/lib/legal";
import { SPONSOR_MIN_MONTHLY } from "@/app/lib/sponsor-months";

export const SPONSOR_TERMS_MARKDOWN = `
These Sponsorship Terms are an agreement between the business applying to sponsor ("**you**") and **${LEGAL.operator}**, who runs ${LEGAL.league} ("**we**"). They apply alongside our [Terms of Service](/terms) and [Privacy Policy](/privacy).

## 1. What a sponsorship is
- A sponsorship covers **one calendar month**. Each month has at most one sponsor. You may apply for several months, including consecutive ones.
- The fee is the **monthly amount you choose when you apply**, at least **$${SPONSOR_MIN_MONTHLY} per month**. That money is the prize pool of the tournament we run that month under your name. We may add league money on top; we never take any of your amount as a fee.
- The **Summer League** (May through August) is sold only as one season-long sponsorship covering all four months. Its fee is the monthly amount you choose, at least **$${SPONSOR_MIN_MONTHLY} per month**, for each of the four months, and all of it goes into the season's prize pool. Applications for a season close on **May 1** of that year, and its invoice is due before May begins. Monthly tournaments are not offered in those months.
- Submitting an application does not book a month. A month is yours only once we approve the application **and** the invoice for it is paid.

## 2. Payment
- We send an invoice through Stripe for each approved month. It is due before the month begins.
- If a month's invoice is unpaid when the month begins, we may release that month to another sponsor or run the event without a sponsor.
- If we cannot run your month's tournament, we will either move your sponsorship to another month you agree to or refund that month's fee in full.
- Once the tournament for a paid month has started, its fee is not refundable, because the prize pool has been promised to players.

## 3. What you receive
- The month's tournament carries your name, and your logo and branding appear on its page and in its announcements.
- A listing on our Sponsors page for the months you sponsor, with your links and any promo code you give us.
- We report the tournament's results to you afterwards, including the number of teams and players who took part.

We do not promise a particular number of players, views or sales.

## 4. Your content
- You confirm that you own, or have permission to use, the logos, images, names and text you send us.
- You let us display that content on the website and in our Discord server for as long as we show your sponsorship, and in the record of past events afterwards.
- We may decline or remove content that is unlawful, misleading, adult, hateful, or promotes gambling, tobacco, vaping, alcohol or weapons, or that would break the rules of Discord or of the game's publisher.

## 5. Our independence
- Sponsors have no say in rules, results, rulings, eligibility or moderation.
- ${LEGAL.league} is not affiliated with or endorsed by Psyonix, Epic Games or the official Collegiate Rocket League, and your sponsorship does not imply that it is. Do not present it as such.

## 6. Prizes
Prize money goes to the players who earn it under the event's rules. We handle payouts; you do not pay players directly.

## 7. Ending a sponsorship
Either side may cancel a month that has not started by emailing the other. If you cancel a month you have already paid for, we refund it if we can still fill or skip that month; otherwise we treat it as in section 2.

## 8. Contact
Questions about a sponsorship: **${LEGAL.contactEmail}**.
`;
