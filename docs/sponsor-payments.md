# Sponsor payments (not built yet)

Status: **placeholder**. Sponsors are approved from Admin → Sponsors → Applications, but nothing invoices them. Today staff email an invoice by hand, and every booked month reads "(unpaid)" on the sponsor's card because nothing sets `sponsor_bookings.paid`.

The sponsor terms (`app/sponsor/terms/terms-text.ts` §2) and the /sponsor page already promise this flow: one Stripe invoice per approved month, due before the month begins.

## Decided

- Stripe invoices, sent automatically on approval (not Checkout links, not a manual Paid toggle).
- Stripe is connected through the Vercel Marketplace integration so its keys land in the project's env vars. Build and test in **test mode** first.

## Visibility (built)

A sponsor with booked months is shown to players only during a month whose booking is `paid` (`sponsorsOffSchedule` in `app/lib/sponsors-public.ts`, months in UTC). One added by hand with no bookings is shown whenever it is switched on, and Disable hides either kind. So the webhook only has to set `paid`; it never touches `sponsors.status`.

## Setup still needed (the owner has to do these)

1. `npm i -g vercel` (the CLI isn't installed on the dev machine).
2. `vercel link` to the existing CRL6Mans project.
3. `vercel integration add stripe`: creates or connects the Stripe account in the browser. Stay in test mode.
4. `vercel env pull` to bring the keys into `.env.local`.

## Planned build

- **Migration:** `sponsor_bookings.stripe_invoice_id text` (and the sponsor's Stripe customer ID on `sponsors`). Apply before pushing.
- **On approve** (`approveSponsorApplication` in `app/dashboard/admin/sponsor-application-actions.ts`), after the `approve_sponsor_application` RPC succeeds:
  - create a Stripe customer from the application's `contact_email` / `business_name`
  - create one invoice per booked month for `SPONSOR_MONTHLY_PRICE` (`app/lib/sponsor-months.ts`), `collection_method: send_invoice`, due on the 1st of that month, and send it
  - store each invoice ID on its booking row
  - a Stripe failure must not undo the approval: the months are already booked, so report the error and allow a retry
- **Webhook** `app/api/stripe/webhook/route.ts`: verify the signature, then on `invoice.paid` set `sponsor_bookings.paid = true` for that invoice. Idempotent, since Stripe retries.
- **Deleting a sponsor** (`deleteSponsor` in `app/dashboard/admin/sponsor-actions.ts`) already frees its unpaid months; it should also void their open invoices.
- **Unpaid on the 1st:** no automatic release. The month stays booked and unpaid, and staff decide (the terms allow releasing it).
