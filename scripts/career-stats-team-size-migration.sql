-- MVP weighs a 2v2 game differently from a 3v3 one (app/lib/stats-math.ts), and
-- once rollUpCareerStats sums an event into player_career_stats nothing can tell
-- its games apart again. So the roll-up keeps one row per player per format.
-- Every row that predates this was 3v3, hence the default.
alter table player_career_stats add column if not exists team_size smallint not null default 3
  check (team_size between 1 and 3);

alter table player_career_stats drop constraint if exists player_career_stats_player_id_key;
alter table player_career_stats drop constraint if exists player_career_stats_player_id_team_size_key;
alter table player_career_stats add constraint player_career_stats_player_id_team_size_key
  unique (player_id, team_size);
