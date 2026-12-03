-- Tournament views and clicks, kept as daily counters the same way as
-- sponsor_engagement (scripts/sponsor-engagement-migration.sql).
--
-- One row per combination of the dimensions below; each event adds to `count`.
-- Nothing here identifies a player: `registration` and `in_tournament` describe
-- the viewer's standing, not who they are. `link_label` holds the event-page tab
-- for tab clicks. Test tournaments are never recorded (/api/tournament-events).

create table if not exists tournament_engagement (
  day date not null,
  tournament_id uuid not null references tournaments(id) on delete cascade,
  placement text not null,
  kind text not null check (kind in ('impression', 'click')),
  page text not null,
  link_label text,
  device text not null check (device in ('mobile', 'desktop')),
  registration text not null check (registration in ('guest', 'unregistered', 'pending', 'registered')),
  in_tournament boolean not null,
  count integer not null default 0,
  unique nulls not distinct (day, tournament_id, placement, kind, page, link_label, device, registration, in_tournament)
);

create index if not exists tournament_engagement_tournament_day_idx on tournament_engagement (tournament_id, day);

alter table tournament_engagement enable row level security;

-- Adds a batch of events in one statement. Rows arrive pre-validated from
-- /api/tournament-events; only the service role may call this.
create or replace function bump_tournament_engagement(rows jsonb)
returns void
language sql
as $$
  insert into tournament_engagement as e
    (day, tournament_id, placement, kind, page, link_label, device, registration, in_tournament, count)
  select
    (r->>'day')::date,
    (r->>'tournament_id')::uuid,
    r->>'placement',
    r->>'kind',
    r->>'page',
    nullif(r->>'link_label', ''),
    r->>'device',
    r->>'registration',
    (r->>'in_tournament')::boolean,
    (r->>'count')::int
  from jsonb_array_elements(rows) r
  on conflict (day, tournament_id, placement, kind, page, link_label, device, registration, in_tournament)
  do update set count = e.count + excluded.count;
$$;

revoke execute on function bump_tournament_engagement(jsonb) from public, anon, authenticated;
