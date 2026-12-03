import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/app/lib/constants";
import { supabaseAdmin } from "@/app/lib/supabase";
import { getPublicLeagueStats, type PublicLeagueStats } from "@/app/lib/public-league-stats";
import { PublicDocFrame } from "@/app/lib/legal-document";
import {
  bookableMonths,
  monthLabel,
  nextSummerLeagueYear,
  SPONSOR_MIN_MONTHLY,
  summerLeagueMonthKeys,
} from "@/app/lib/sponsor-months";
import { SponsorApplicationForm } from "./application-form";
import { ActivityChart } from "./activity-chart";

export const metadata: Metadata = { title: "Become a Sponsor" };
export const dynamic = "force-dynamic";

const fmt = (n: number) => n.toLocaleString("en-US");

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="relative z-10 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
      <p className="text-2xl font-bold text-white">{value}</p>
      <p className="text-xs text-zinc-500">{label}</p>
    </div>
  );
}

export default async function SponsorPage() {
  const now = new Date();
  const months = bookableMonths(now);
  const summerYear = nextSummerLeagueYear(now);
  const summerMonths = summerLeagueMonthKeys(summerYear);
  const [stats, bookedRes] = await Promise.all([
    getPublicLeagueStats().catch((): PublicLeagueStats | null => null),
    supabaseAdmin.from("sponsor_bookings").select("month").in("month", [...months, ...summerMonths]),
  ]);
  const booked = new Set((bookedRes.data ?? []).map((r) => r.month as string));
  const monthOptions = months.map((key) => ({ key, label: monthLabel(key), booked: booked.has(key) }));
  const summerOption = { year: summerYear, booked: summerMonths.some((m) => booked.has(m)) };

  return (
    <PublicDocFrame>
      <header className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-orange-400">Sponsorship</p>
        <h1 className="text-3xl font-bold text-white">Become a Sponsor</h1>
        <p className="leading-relaxed">
          From <strong className="text-white">${SPONSOR_MIN_MONTHLY} a month</strong>, {APP_NAME}{" "}
          runs a tournament under your name. You choose the amount, and all of it goes into that tournament&apos;s prize pool, so your money goes
          to the players competing in your event. Or sponsor the whole{" "}
          <strong className="text-white">Summer League</strong>, our flagship season, May through August.
        </p>
      </header>

      {stats && (
        <section className="mt-8">
          <h2 className="text-xl font-bold text-white mb-3">The league so far</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat value={fmt(stats.playersAllTime)} label="Players all-time" />
            {stats.discordMembers !== null && <Stat value={fmt(stats.discordMembers)} label="Discord members" />}
            <Stat value={fmt(stats.seasons + stats.tournaments)} label="Seasons and tournaments run" />
            {stats.scoreboard.games > 0 && <Stat value={fmt(stats.scoreboard.games)} label="Games played" />}
            {stats.prizePool > 0 && <Stat value={`$${fmt(stats.prizePool)}`} label="Prize money to date" />}
            {stats.latestSeason && <Stat value={fmt(stats.latestSeason.teams)} label={`Teams in the ${stats.latestSeason.year} season`} />}
          </div>
        </section>
      )}

      <ActivityChart />

      <section className="mt-8">
        <h2 className="text-xl font-bold text-white mb-3">What you get</h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>A tournament that month carrying your name, with your logo and branding on its page.</li>
          <li>Your brand in the tournament&apos;s announcements in our Discord server.</li>
          <li>A spot on our Sponsors page with your links and any promo code you want to share.</li>
          <li>A results summary after the event, with how many teams and players took part.</li>
        </ul>
        <p className="mt-3 text-sm text-zinc-500">
          One sponsor per month, so each event has a single sponsor. You can book several months, including consecutive
          ones. Monthly tournaments run September through April; May through August belong to the Summer League below.
          Payment is by Stripe invoice once your application is approved.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold text-white mb-3">Summer League {summerOption.year}</h2>
        <div className="relative z-10 rounded-xl border border-orange-500/40 bg-zinc-900 p-5 space-y-3">
          <p className="leading-relaxed">
            Our flagship event, held every summer from <strong className="text-white">May through August</strong>. One
            sponsor puts their name on the whole season. As with the monthly tournaments, you choose the amount per month, from{" "}
            <strong className="text-white">${SPONSOR_MIN_MONTHLY}</strong>, for each of the four months, and all of it goes into the
            season&apos;s prize pool. Last summer&apos;s prize pool was $500.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-sm">
            <li>A drafted 3v3 season. Last summer, 32 teams took part.</li>
            <li>7 weeks of group stage: four groups of eight, each team playing every team in its group.</li>
            <li>Group winners go straight to the upper bracket; 2nd–5th place play a 16-team Swiss stage.</li>
            <li>The Swiss top 8 join the group winners in a 12-team playoff bracket.</li>
            <li>
              Your name and branding on the season, its draft and playoffs, and its Discord announcements all summer, plus
              everything listed under What you get.
            </li>
          </ul>
          <p className="text-sm text-zinc-500">
            One sponsor per season. Applications for the {summerOption.year} season close on May 1, {summerOption.year}, when it
            begins. Choose it in the application below.
</p>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold text-white mb-1">Apply</h2>
        <p className="mb-6 text-sm text-zinc-500">
          We review every application and reply by email. Read the{" "}
          <Link href="/sponsor/terms" className="text-indigo-400 hover:text-indigo-300 underline">Sponsorship Terms</Link>{" "}
          before applying.
        </p>
        <SponsorApplicationForm months={monthOptions} summer={summerOption} />
      </section>
    </PublicDocFrame>
  );
}
