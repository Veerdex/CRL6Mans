-- Live bracket: the Season tab polls Supabase directly instead of Vercel.
--
-- The browser holds a short-lived JWT minted by the site (app/lib/bracket-reader.ts)
-- whose role is bracket_reader. That role owns no table privileges at all; the only
-- things it can do are execute the two functions below, so a token lifted out of
-- dev tools reads the bracket and nothing else, and can write nothing.
--
-- A dedicated role rather than `authenticated`: every existing policy granted to
-- authenticated/public would start applying the moment real authenticated tokens
-- existed.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'bracket_reader') then
    create role bracket_reader nologin noinherit;
  end if;
end $$;

grant bracket_reader to authenticator;
grant usage on schema public to bracket_reader;

create table if not exists public.bracket_version (
  id int primary key default 1 check (id = 1),
  version bigint not null default 0
);
insert into public.bracket_version (id, version) values (1, 0) on conflict (id) do nothing;
alter table public.bracket_version enable row level security;
revoke all on public.bracket_version from anon, authenticated;

create or replace function public.bump_bracket_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.bracket_version set version = version + 1 where id = 1;
  return null;
end $$;
revoke execute on function public.bump_bracket_version() from public, anon, authenticated;

drop trigger if exists matches_bump_bracket_version on public.matches;
create trigger matches_bump_bracket_version
  after insert or update or delete on public.matches
  for each statement execute function public.bump_bracket_version();

drop trigger if exists matches_truncate_bump_bracket_version on public.matches;
create trigger matches_truncate_bump_bracket_version
  after truncate on public.matches
  for each statement execute function public.bump_bracket_version();

create or replace function public.bracket_version() returns bigint
language sql stable security definer set search_path = '' as $$
  select version from public.bracket_version where id = 1;
$$;

-- Mirrors hidesActiveTestTournament: while a test tournament is running, only a
-- token minted for staff gets the rows. started_at only counts once both teams are
-- checked in, as attachStartedAt does, so a hand-cleared check-in ends LIVE.
create or replace function public.bracket_snapshot() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when exists (
      select 1 from public.league_settings ls
      join public.tournaments t on t.id = ls.active_tournament_id
      where t.is_test is true
    ) and coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'staff')::boolean, false) is not true
    then null
    else jsonb_build_object(
      'version', (select version from public.bracket_version where id = 1),
      'season_format', (select season_format from public.league_settings limit 1),
      'matches', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id,
          'round', m.round,
          'match_number', m.match_number,
          'stage', m.stage,
          'status', m.status,
          'home_team_id', m.home_team_id,
          'away_team_id', m.away_team_id,
          'home_score', m.home_score,
          'away_score', m.away_score,
          'forfeit', coalesce(m.forfeit, false),
          'started_at', case when m.home_checked_in and m.away_checked_in then m.started_at end
        ) order by m.stage, m.round, m.match_number)
        from public.matches m
      ), '[]'::jsonb)
    )
  end;
$$;

revoke execute on function public.bracket_version() from public, anon, authenticated;
revoke execute on function public.bracket_snapshot() from public, anon, authenticated;
grant execute on function public.bracket_version() to bracket_reader;
grant execute on function public.bracket_snapshot() to bracket_reader;

notify pgrst, 'reload schema';
