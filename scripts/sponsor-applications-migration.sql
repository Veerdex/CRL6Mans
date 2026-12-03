-- Public sponsor applications and the monthly sponsorship calendar.
--
-- Months are `date` pinned to the 1st, never timestamptz: there is no canonical
-- league timezone, so a timestamp would land in a different month for some
-- viewers.
--
-- RLS on with no policies: the anon key ships to the browser, and both tables
-- are read and written only through supabaseAdmin.

create table if not exists sponsor_applications (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  business_name text not null,
  website text,
  business_description text not null,
  contact_name text not null,
  contact_email text not null,
  contact_discord text,
  logo_url text not null,
  banner_url text,
  brand_color text,
  months date[] not null check (cardinality(months) between 1 and 12),
  tournament_name text,
  notes text,
  agreed_at timestamptz not null,
  reviewed_by text,
  reviewed_at timestamptz,
  reject_reason text,
  sponsor_id uuid references sponsors(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists sponsor_applications_status_idx on sponsor_applications (status, created_at desc);
create index if not exists sponsor_applications_email_idx on sponsor_applications (lower(contact_email));

create table if not exists sponsor_bookings (
  month date primary key check (extract(day from month) = 1),
  sponsor_id uuid references sponsors(id) on delete set null,
  application_id uuid references sponsor_applications(id) on delete set null,
  paid boolean not null default false,
  tournament_id uuid references tournaments(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table sponsor_applications enable row level security;
alter table sponsor_bookings enable row level security;

-- Optional promo code, copied onto sponsors.promo_code / promo_description on approval.
alter table sponsor_applications add column if not exists promo_code text;
alter table sponsor_applications add column if not exists promo_description text;
