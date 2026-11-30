-- The 2-hour tournament reminder posted to the announcements channel, pinging
-- the event role. Deduped by this column the way reminder_24h_sent_at dedupes
-- the 24-hour push. No backfill: the scheduler only sends inside the 2h–90min
-- window, so a tournament already past it is never reminded late.
alter table tournaments add column if not exists reminder_2h_sent_at timestamptz;

-- The scheduler route is only woken when crl_cron.scheduler_due() reports
-- something, so the reminder needs its own reason. Same definition as
-- cron-gated-wakes-migration.sql plus 'reminder_2h'.
create or replace function crl_cron.scheduler_due() returns table (reason text, due_at timestamptz)
language sql stable as $$
  with ls as (select * from public.league_settings limit 1),
       t  as (select t.* from public.tournaments t join ls on t.id = ls.active_tournament_id)
  select 'score_confirm', m.score_submitted_at + case when ls.active_tournament_id is not null
                                                      then interval '5 minutes' else interval '15 minutes' end
    from public.matches m, ls
   where m.pending_home_score is not null and m.home_score is null and m.score_confirmed = false
     and m.score_submitted_at is not null
     and m.score_submitted_at + case when ls.active_tournament_id is not null
                                     then interval '5 minutes' else interval '15 minutes' end <= now()
  union all
  select 'freeze_predictions', null::timestamptz
    from public.matches m
   where m.home_team_id is not null and m.away_team_id is not null
     and ((m.betting_mode is null and coalesce(m.schedule_accepted, false))
       or (m.status is distinct from 'completed'
           and (m.predicted_home_win_prob is null or m.predicted_away_win_prob is null)))
  union all
  select 'signups_open', s.draft_open_at
    from public.tournaments s
   where s.status = 'scheduled' and not coalesce(s.signups_open, false) and not coalesce(s.signups_closed, false)
     and s.draft_open_at <= now() and (s.draft_close_at is null or s.draft_close_at > now())
  union all
  select 'signups_close', s.draft_close_at
    from public.tournaments s
   where s.status = 'scheduled' and coalesce(s.signups_open, false) and s.draft_close_at <= now()
  union all
  select 'activate', case when s.join_mode = 'players' then s.draft_start_at else s.draft_close_at end
    from public.tournaments s, ls
   where s.status = 'scheduled' and ls.active_tournament_id is null
     and not coalesce(ls.draft_active, false) and not coalesce(ls.season_active, false)
     and case when s.join_mode = 'players' then s.draft_start_at else s.draft_close_at end <= now()
  union all
  select 'weekly_coins', ls.last_coin_grant_at + interval '7 days'
    from ls
   where coalesce(ls.season_active, false) and ls.active_tournament_id is null
     and not coalesce(ls.is_test_season, false)
     and (ls.last_coin_grant_at is null or ls.last_coin_grant_at + interval '7 days' <= now())
  union all
  select 'replay_cleanup', coalesce(ls.last_platform_replay_cleanup_at, '-infinity') + interval '6 hours'
    from ls
   where coalesce(ls.last_platform_replay_cleanup_at, '-infinity') + interval '6 hours' <= now()
  union all
  select 'reminder_24h', s.season_start_at - interval '24 hours'
    from public.tournaments s
   where s.status in ('scheduled', 'active') and s.reminder_24h_sent_at is null
     and s.season_start_at > now() and s.season_start_at <= now() + interval '24 hours'
  union all
  select 'reminder_2h', s.season_start_at - interval '2 hours'
    from public.tournaments s
   where s.status in ('scheduled', 'active') and s.reminder_2h_sent_at is null
     and s.is_test is not true
     and s.season_start_at > now() + interval '90 minutes' and s.season_start_at <= now() + interval '2 hours'
  union all
  select 'form_teams', case when t.join_mode = 'teams' then t.draft_close_at else t.draft_start_at end
    from t, ls
   where t.teams_formed_at is null and not coalesce(ls.season_active, false)
     and ((t.join_mode = 'teams' and t.draft_close_at <= now()
           and not exists (select 1 from public.players p where p.team_id is not null))
       or (t.join_mode is distinct from 'teams' and t.draft_start_at <= now()
           and not coalesce(ls.draft_active, false)))
  union all
  select 'bracket_pregen',
         greatest(t.season_start_at - interval '30 minutes',
                  case when t.join_mode = 'teams' then t.draft_close_at else t.draft_start_at end)
    from t, ls
   where t.season_start_at is not null and t.bracket_generated_at is null
     and not coalesce(ls.season_active, false) and not coalesce(ls.draft_active, false)
     and coalesce(case when t.join_mode = 'teams' then t.draft_close_at else t.draft_start_at end, '-infinity') <= now()
     and t.season_start_at - interval '30 minutes' <= now()
  union all
  select 'season_start', t.season_start_at
    from t, ls
   where t.season_start_at <= now()
     and not coalesce(ls.season_active, false) and not coalesce(ls.draft_active, false)
  union all
  select case when m.checkin_deadline > now() then 'checkin_open' else 'checkin_forfeit' end,
         case when m.checkin_deadline > now() then m.checkin_deadline - interval '10 minutes'
              else m.checkin_deadline end
    from public.matches m, ls
   where coalesce(ls.season_active, false) and ls.active_tournament_id is not null
     and m.status = 'scheduled' and m.checkin_deadline is not null
     and m.home_team_id is not null and m.away_team_id is not null
     and not (m.stage = 'de_grand_final' and m.match_number = 2)
     and not (coalesce(m.home_checked_in, false) and coalesce(m.away_checked_in, false))
     and (m.checkin_deadline <= now()
       or (m.checkin_deadline - interval '10 minutes' <= now() and not coalesce(m.checkin_notified, false)))
  union all
  select 'open_channel', m.checkin_deadline - interval '10 minutes'
    from public.matches m, ls
   where coalesce(ls.season_active, false) and ls.active_tournament_id is not null
     and m.status = 'scheduled' and m.discord_channel_id is null
     and m.home_team_id is not null and m.away_team_id is not null
     and m.checkin_deadline - interval '10 minutes' <= now()
  union all
  select 'open_round', prev.deadline_at
    from public.matches m
    join ls on coalesce(ls.season_active, false) and ls.active_tournament_id is null
    join public.round_schedules prev
      on prev.tournament_id is null and prev.round = m.round - 1
     and prev.stage = case when starts_with(m.stage, 'group_') then 'group' else m.stage end
   where m.status = 'scheduled' and m.discord_channel_id is null
     and m.home_team_id is not null and m.away_team_id is not null
     and m.round > 1 and prev.deadline_at <= now()
     and exists (select 1 from public.round_schedules cur
                  where cur.tournament_id is null and cur.stage = prev.stage and cur.round = m.round)
     and not exists (select 1 from public.matches x
                      where x.stage = m.stage and x.round < m.round and x.status = 'scheduled'
                        and (x.home_team_id in (m.home_team_id, m.away_team_id)
                          or x.away_team_id in (m.home_team_id, m.away_team_id)))
$$;

revoke all on function crl_cron.scheduler_due() from public, anon, authenticated;
