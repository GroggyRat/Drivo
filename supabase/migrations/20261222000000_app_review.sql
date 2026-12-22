-- App store review company.
--
-- Apple and Google reviewers sign in to the driver app with a test driver
-- account. This puts that company's first route back to "sent" for today,
-- with every stop to do again, so a reviewer always finds a route whatever
-- day they test. It runs only for the company it is given (the seed
-- supabase/seed/app-review.sql schedules it daily for slug 'drivo-review'),
-- and is not callable through the API.

create or replace function app.reset_review_tenant(p_tenant_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_driver uuid;
  v_vehicle uuid;
  v_route uuid;
  v_today date;
  v_start timestamptz;
begin
  select time_zone into v_tz from public.tenants where id = p_tenant_id and status = 'active';
  if v_tz is null then
    return 'company not found or not active';
  end if;
  select user_id into v_driver from public.memberships
  where tenant_id = p_tenant_id and role = 'driver' and active
  order by created_at limit 1;
  if v_driver is null then
    return 'no driver yet';
  end if;
  select id into v_vehicle from public.vehicles where tenant_id = p_tenant_id and active order by plate limit 1;
  select id into v_route from public.routes where tenant_id = p_tenant_id order by created_at, id limit 1;
  if v_vehicle is null or v_route is null then
    return 'no vehicle or route';
  end if;

  v_today := (now() at time zone v_tz)::date;
  v_start := (v_today + time '08:00') at time zone v_tz;

  delete from public.proofs_of_delivery p using public.route_stops s
  where s.id = p.stop_id and s.route_id = v_route and p.tenant_id = p_tenant_id;
  update public.shifts set ended_at = greatest(now(), started_at)
  where tenant_id = p_tenant_id and route_id = v_route and ended_at is null;
  update public.route_stops set
    status = 'scheduled', arrived_at = null, completed_at = null, failure_reason = null,
    planned_eta = v_start + sequence * interval '20 minutes'
  where route_id = v_route and tenant_id = p_tenant_id;
  update public.orders o set delivery_status = 'planned', delivered_at = null
  from public.route_stops s
  where s.route_id = v_route and s.order_id = o.id and o.tenant_id = p_tenant_id;
  update public.routes set
    route_date = v_today, status = 'sent', driver_id = v_driver, vehicle_id = v_vehicle,
    departure_at = v_start, sent_at = now(), started_at = null, completed_at = null, cancelled_at = null
  where id = v_route;
  return 'route reset for ' || to_char(v_today, 'DD/MM/YYYY');
end;
$$;

revoke all on function app.reset_review_tenant(uuid) from public, anon, authenticated, service_role;
