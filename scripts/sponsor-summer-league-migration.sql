-- The Summer League (May–August) is sold as one package rather than as months.
-- An application carries the season's year; approval books its four months, so
-- the unique month constraint keeps it to one sponsor per season and the public
-- sponsor surfaces show that sponsor for the whole season.
-- monthly_amount is only meaningful when regular months are picked.

alter table sponsor_applications add column if not exists summer_league_year integer;

alter table sponsor_applications alter column monthly_amount drop not null;
alter table sponsor_applications drop constraint if exists sponsor_applications_monthly_amount_check;
alter table sponsor_applications add constraint sponsor_applications_monthly_amount_check
  check (monthly_amount is null or monthly_amount between 50 and 5000);

alter table sponsor_applications drop constraint if exists sponsor_applications_has_booking_check;
alter table sponsor_applications add constraint sponsor_applications_has_booking_check
  check (
    (cardinality(months) > 0 and monthly_amount is not null)
    or (cardinality(months) = 0 and monthly_amount is null and summer_league_year is not null)
  );

create or replace function public.approve_sponsor_application(p_application_id uuid, p_reviewer text, p_invite_token text)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  app sponsor_applications;
  all_months date[];
  taken date[];
  new_id uuid;
begin
  select * into app from sponsor_applications where id = p_application_id for update;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;
  if app.status <> 'pending' then
    return jsonb_build_object('error', 'already_reviewed');
  end if;

  all_months := app.months;
  if app.summer_league_year is not null then
    all_months := all_months || array(
      select make_date(app.summer_league_year, m, 1) from generate_series(5, 8) as m
    );
  end if;

  select array_agg(month order by month) into taken
  from sponsor_bookings where month = any(all_months);
  if taken is not null then
    return jsonb_build_object('error', 'months_taken', 'months', to_jsonb(taken));
  end if;

  insert into sponsors (name, invite_token, status, logo_url, background_image_url, click_url, promo_code, promo_description)
  values (app.business_name, p_invite_token, 'active', app.logo_url, app.banner_url, app.website, app.promo_code, app.promo_description)
  returning id into new_id;

  insert into sponsor_bookings (month, sponsor_id, application_id)
  select m, new_id, app.id from unnest(all_months) as m;

  update sponsor_applications
  set status = 'approved', reviewed_by = p_reviewer, reviewed_at = now(), sponsor_id = new_id
  where id = app.id;

  return jsonb_build_object('sponsor_id', new_id);
exception
  -- Another approval booked one of these months between the check and the insert.
  when unique_violation then
    return jsonb_build_object('error', 'months_taken');
end;
$function$;
