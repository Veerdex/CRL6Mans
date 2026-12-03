-- A sponsor's requests to change the details they gave on their application.
--
-- `changes` holds only the fields that differed from the live values when the
-- request was sent (keys from SPONSOR_CHANGE_FIELDS in
-- app/lib/sponsor-change-request.ts), so approving a request can't undo a
-- staff edit made in between. A key holding null asks for removal.
--
-- One pending request per sponsor, which also bounds the images a sponsor can
-- upload before anyone has looked at them.
--
-- Safe to run against a live DB: purely additive.

create table if not exists sponsor_change_requests (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references sponsors(id) on delete cascade,
  requested_by uuid references accounts(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  changes jsonb not null check (jsonb_typeof(changes) = 'object'),
  note text,
  reject_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists sponsor_change_requests_one_pending
  on sponsor_change_requests (sponsor_id) where status = 'pending';

create index if not exists sponsor_change_requests_sponsor_idx
  on sponsor_change_requests (sponsor_id, created_at desc);

alter table sponsor_change_requests enable row level security;
revoke all on sponsor_change_requests from anon, authenticated;
