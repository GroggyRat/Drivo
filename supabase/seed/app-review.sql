-- App store review company: "Drivo Sample Deliveries" (slug drivo-review).
--
-- Run once in the Supabase SQL editor (as postgres). Safe to run again.
-- Then, signed in to drivo.kaitechfj.com as kartik@kaitechfj.com:
--   1. Switch to Drivo Sample Deliveries and add a person with the Driver role
--      (Settings > People). Use those sign-in details in App Store Connect and
--      Play Console for the reviewers.
--   2. Run: select app.reset_review_tenant(id) from public.tenants where slug = 'drivo-review';
-- After that the route resets itself every two hours (pg_cron), so reviewers
-- always find a route for today. Shops and orders are made up.

do $$
declare
  v_owner uuid;
  v_tenant uuid;
  v_depot uuid;
  v_route uuid;
  v_loc uuid;
  v_cust uuid;
  v_order uuid;
  s record;
begin
  select id into v_owner from auth.users where lower(email) = 'kartik@kaitechfj.com';
  if v_owner is null then
    raise exception 'kartik@kaitechfj.com has no account yet';
  end if;

  select id into v_tenant from public.tenants where slug = 'drivo-review';
  if v_tenant is not null then
    raise notice 'Drivo Sample Deliveries already exists (%). Nothing added.', v_tenant;
    return;
  end if;

  insert into public.tenants (name, slug, contact_email, road_alerts_enabled)
  values ('Drivo Sample Deliveries', 'drivo-review', 'bula@kaitechfj.com', true)
  returning id into v_tenant;

  insert into public.memberships (tenant_id, user_id, role, full_name, email)
  values (v_tenant, v_owner, 'owner', 'Kartik', 'kartik@kaitechfj.com');

  insert into public.depots (tenant_id, name, address, point)
  values (v_tenant, 'Sample depot', 'Walu Bay, Suva', app.make_point(178.4335, -18.1262))
  returning id into v_depot;

  insert into public.vehicles (tenant_id, plate, model, fuel_type, fuel_l_per_100km, capacity_cartons, capacity_kg)
  values (v_tenant, 'DRV 001', 'Isuzu NPR', 'diesel', 14, 120, 3000);

  insert into public.routes (tenant_id, name, route_date, depot_id, status, optimise_for, created_by)
  values (v_tenant, 'Sample run', (now() at time zone 'Pacific/Fiji')::date, v_depot, 'draft', 'fastest', v_owner)
  returning id into v_route;

  for s in
    select * from (values
      (1, 'Toorak Corner Shop', 'Toorak Road, Suva', 178.4300::float8, -18.1345::float8, 'Blue shop front opposite the bus stop.', 'SAMPLE-1001', 12),
      (2, 'Samabula Grocery', 'Samabula, Suva', 178.4555, -18.1225, null, 'SAMPLE-1002', 8),
      (3, 'Nabua Mini Mart', 'Nabua, Suva', 178.4560, -18.1140, 'Next to the church car park.', 'SAMPLE-1003', 15),
      (4, 'Vatuwaqa Store', 'Vatuwaqa, Suva', 178.4465, -18.1405, null, 'SAMPLE-1004', 6)
    ) as t(seq, name, address, lon, lat, landmark, ref, cartons)
  loop
    insert into public.locations (tenant_id, name, type, point, address, landmark_directions, status, created_by, approved_by, approved_at)
    values (v_tenant, s.name, 'shop', app.make_point(s.lon, s.lat), s.address, s.landmark, 'approved', v_owner, v_owner, now())
    returning id into v_loc;
    insert into public.customers (tenant_id, name, phone, address, location_id)
    values (v_tenant, s.name, null, s.address, v_loc)
    returning id into v_cust;
    insert into public.orders (tenant_id, reference, customer_id, customer_name, cartons, weight_kg, total_amount, delivery_status)
    values (v_tenant, s.ref, v_cust, s.name, s.cartons, s.cartons * 12, s.cartons * 18.5, 'planned')
    returning id into v_order;
    insert into public.route_stops (tenant_id, route_id, sequence, location_id, order_id)
    values (v_tenant, v_route, s.seq, v_loc, v_order);
  end loop;

  raise notice 'Added Drivo Sample Deliveries (%). Now add a driver in Settings > People.', v_tenant;
end;
$$;

-- Reset the review route every two hours. Needs the pg_cron extension
-- (Database > Extensions in Supabase). Without it, run the reset by hand.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'drivo-review-reset';
  perform cron.schedule('drivo-review-reset', '7 */2 * * *',
    $job$select app.reset_review_tenant(id) from public.tenants where slug = 'drivo-review'$job$);
  raise notice 'Scheduled drivo-review-reset every two hours.';
exception when others then
  raise notice 'Could not schedule the reset (%). Turn on pg_cron and run this block again.', sqlerrm;
end;
$$;
