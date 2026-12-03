-- Approving a sponsor application: one transaction that creates the sponsor,
-- books its months and marks the application approved, so a month taken in the
-- meantime (or a second director approving the same application) can't leave a
-- sponsor with half its bookings.
--
-- The sponsor starts switched on, but players see a sponsor with bookings only
-- during a month it has paid for (sponsorsOffSchedule in
-- app/lib/sponsors-public.ts), so nothing shows before payment. Its months are
-- booked straight away, so the public form stops offering them.

create or replace function approve_sponsor_application(
  p_application_id uuid,
  p_reviewer text,
  p_invite_token text
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  app sponsor_applications;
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

  select array_agg(month order by month) into taken
  from sponsor_bookings where month = any(app.months);
  if taken is not null then
    return jsonb_build_object('error', 'months_taken', 'months', to_jsonb(taken));
  end if;

  insert into sponsors (name, invite_token, status, logo_url, background_image_url, click_url, promo_code, promo_description)
  values (app.business_name, p_invite_token, 'active', app.logo_url, app.banner_url, app.website, app.promo_code, app.promo_description)
  returning id into new_id;

  insert into sponsor_bookings (month, sponsor_id, application_id)
  select m, new_id, app.id from unnest(app.months) as m;

  update sponsor_applications
  set status = 'approved', reviewed_by = p_reviewer, reviewed_at = now(), sponsor_id = new_id
  where id = app.id;

  return jsonb_build_object('sponsor_id', new_id);
exception
  -- Another approval booked one of these months between the check and the insert.
  when unique_violation then
    return jsonb_build_object('error', 'months_taken');
end;
$$;

revoke execute on function approve_sponsor_application(uuid, text, text) from public, anon, authenticated;
