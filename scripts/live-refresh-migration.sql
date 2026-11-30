-- Live refresh for My Team and the fantasy Matchup tab.
--
-- Same arrangement as scripts/live-bracket-migration.sql (run that first): the
-- browser polls a version function as bracket_reader and calls router.refresh()
-- when the value moves. These versions are content hashes rather than trigger-fed
-- counters, so no write path has to remember to bump them, and a hash reveals
-- nothing about the rows behind it.

-- The caller's team, from the token's subject (a Discord ID). Null when the caller
-- is on no team, which the page treats as "nothing to watch".
create or replace function public.my_team_version()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select p.team_id
    from public.players p
    where p.discord_id = nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
      and p.team_id is not null
    limit 1
  ),
  my_matches as (
    select m.*
    from public.matches m, me
    where m.home_team_id = me.team_id or m.away_team_id = me.team_id
  ),
  -- Our team and every team we play, so an opponent's roster or sub shows too.
  teams_in_view as (
    select team_id as id from me
    union
    select home_team_id from my_matches where home_team_id is not null
    union
    select away_team_id from my_matches where away_team_id is not null
  )
  select md5(concat_ws('|',
    (select jsonb_agg(to_jsonb(m) order by m.id)::text from my_matches m),
    (select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'logo', t.logo_url, 'x', t.logo_offset_x, 'y', t.logo_offset_y, 'locked', t.is_locked
      ) order by t.id)::text
     from public.teams t where t.id in (select id from teams_in_view)),
    (select jsonb_agg(jsonb_build_object(
        'id', p.id, 'team', p.team_id, 'captain', p.is_captain, 'status', p.status,
        'name', p.display_name, 'user', p.username, 'avatar', p.avatar, 'tracker', p.tracker_url,
        'p2', p.peak_2v2, 'c2', p.current_2v2, 'p3', p.peak_3v3, 'c3', p.current_3v3, 'adj', p.rv_adjustment
      ) order by p.id)::text
     from public.players p where p.team_id in (select id from teams_in_view)),
    (select jsonb_agg(to_jsonb(s) order by s.id)::text
     from public.sub_requests s
     where s.team_id in (select team_id from me) or s.match_id in (select id from my_matches)),
    (select jsonb_agg(to_jsonb(v) order by v.match_id, v.player_id)::text
     from public.match_forfeit_votes v where v.match_id in (select id from my_matches)),
    (select jsonb_agg(jsonb_build_object('id', c.id, 'certified', c.certified, 'at', c.evaluated_at, 'unmatched', c.unmatched_names) order by c.id)::text
     from public.replay_identity_certifications c where c.match_id in (select id from my_matches)),
    (select jsonb_agg(to_jsonb(r) order by r.id)::text from public.round_schedules r),
    (select jsonb_build_object(
        'season', l.season_active, 'format', l.season_format, 'size', l.team_size, 'tournament', l.active_tournament_id,
        'subs', l.subs_enabled, 'stats', l.stats_enabled, 'mode', l.replay_analysis_mode
      )::text
     from public.league_settings l limit 1)
  ))
  from me;
$$;

-- Everything the Matchup tab scores from: the group stage, the league's credits
-- and lineups, its members, and the stat lines of every credited series.
create or replace function public.fantasy_matchup_version(league uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(concat_ws('|',
    (select jsonb_agg(jsonb_build_object(
        'id', m.id, 'round', m.round, 'status', m.status, 'forfeit', m.forfeit, 'home', m.home_team_id,
        'away', m.away_team_id, 'hs', m.home_score, 'as', m.away_score, 'at', m.scheduled_at
      ) order by m.id)::text
     from public.matches m where m.stage like 'group\_%'),
    (select jsonb_agg(to_jsonb(c) order by c.week, c.manager_id, c.slot)::text
     from public.fantasy_slot_credits c where c.league_id = league),
    (select jsonb_agg(to_jsonb(s) order by s.manager_id, s.slot)::text
     from public.fantasy_roster_slots s where s.league_id = league),
    (select jsonb_agg(to_jsonb(f) order by f.account_id)::text
     from public.fantasy_league_members f where f.league_id = league),
    (select jsonb_build_object('status', l.status, 'order', l.draft_order)::text
     from public.fantasy_leagues l where l.id = league),
    (select jsonb_agg(jsonb_build_object(
        'id', g.id, 'g', g.goals, 'a', g.assists, 'sv', g.saves, 'sh', g.shots, 'sc', g.score
      ) order by g.id)::text
     from public.player_game_stats g
     where g.match_id in (select c.match_id from public.fantasy_slot_credits c where c.league_id = league))
  ));
$$;

revoke all on function public.my_team_version() from public, anon, authenticated;
revoke all on function public.fantasy_matchup_version(uuid) from public, anon, authenticated;
grant execute on function public.my_team_version() to bracket_reader;
grant execute on function public.fantasy_matchup_version(uuid) to bracket_reader;

notify pgrst, 'reload schema';
