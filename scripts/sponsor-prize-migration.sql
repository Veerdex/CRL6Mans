-- Sponsor prize money: added on top of the league's own prize_* amounts. Players
-- only ever see the combined figure (combinedPrizes in app/lib/career-points.ts),
-- and the combined pool is what career points read when an event is archived.

alter table tournaments add column if not exists sponsor_prize_1st integer;
alter table tournaments add column if not exists sponsor_prize_2nd integer;
alter table tournaments add column if not exists sponsor_prize_3rd4th integer;

alter table league_settings add column if not exists season_sponsor_prize_1st integer;
alter table league_settings add column if not exists season_sponsor_prize_2nd integer;
alter table league_settings add column if not exists season_sponsor_prize_3rd4th integer;
