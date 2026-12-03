-- Sponsor impressions and clicks, kept as daily counters rather than events.
--
-- One row per combination of the dimensions below; each event adds to `count`.
-- Nothing here identifies a player: `registration` and `in_tournament` describe
-- the viewer's standing, not who they are, so a sponsor's report is always a sum.
--
-- `day` is the UTC date. The league has no canonical timezone, and a sponsor's
-- report is summed over a whole month, where a few hours at the edges don't move it.

create table if not exists sponsor_engagement (
  day date not null,
  sponsor_id uuid not null references sponsors(id) on delete cascade,
  placement text not null,
  kind text not null check (kind in ('impression', 'click', 'promo_copy')),
  page text not null,
  tournament_id uuid references tournaments(id) on delete set null,
  link_label text,
  device text not null check (device in ('mobile', 'desktop')),
  registration text not null check (registration in ('guest', 'unregistered', 'pending', 'registered')),
  in_tournament boolean not null,
  count integer not null default 0,
  unique nulls not distinct (day, sponsor_id, placement, kind, page, tournament_id, link_label, device, registration, in_tournament)
);

create index if not exists sponsor_engagement_sponsor_day_idx on sponsor_engagement (sponsor_id, day);

alter table sponsor_engagement enable row level security;

-- Adds a batch of events in one statement. Rows arrive pre-validated from
-- /api/sponsor-events; only the service role may call this.
create or replace function bump_sponsor_engagement(rows jsonb)
returns void
language sql
as $$
  insert into sponsor_engagement as e
    (day, sponsor_id, placement, kind, page, tournament_id, link_label, device, registration, in_tournament, count)
  select
    (r->>'day')::date,
    (r->>'sponsor_id')::uuid,
    r->>'placement',
    r->>'kind',
    r->>'page',
    nullif(r->>'tournament_id', '')::uuid,
    nullif(r->>'link_label', ''),
    r->>'device',
    r->>'registration',
    (r->>'in_tournament')::boolean,
    (r->>'count')::int
  from jsonb_array_elements(rows) r
  on conflict (day, sponsor_id, placement, kind, page, tournament_id, link_label, device, registration, in_tournament)
  do update set count = e.count + excluded.count;
$$;

revoke execute on function bump_sponsor_engagement(jsonb) from public, anon, authenticated;
