-- Fleet planning, load by weight, traffic learned from the company's own
-- vehicles, and the way back to the depot kept apart from the way out.

-- ---------------------------------------------------------------------------
-- Loads. Cartons stay the count of items; companies that carry something else
-- (gas cylinders, drums) set the word Drivo shows. Weight is optional and
-- checked against a vehicle's kilograms when both are known.
-- ---------------------------------------------------------------------------
alter table public.tenant_settings
  add column load_unit text not null default 'cartons' check (load_unit ~ '^[a-z][a-z -]{1,19}$');
grant update (load_unit) on public.tenant_settings to authenticated;

alter table public.vehicles
  add column capacity_kg numeric(8, 1) check (capacity_kg is null or capacity_kg > 0);

alter table public.orders
  add column weight_kg numeric(10, 2) not null default 0 check (weight_kg >= 0);

-- ---------------------------------------------------------------------------
-- Routes: the road home is stored on its own, so the map can draw it apart.
-- ---------------------------------------------------------------------------
alter table public.routes
  add column return_geometry extensions.geography(LineString, 4326);
alter table public.routes
  add column return_geometry_geojson jsonb generated always as (extensions.st_asgeojson(return_geometry, 6)::jsonb) stored;

create or replace function public.save_route(p_tenant_id uuid, p_route jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p_route ->> 'id', '')::uuid;
  v_route public.routes;
  v_stop jsonb;
  v_seq integer := 0;
  v_order uuid;
  v_geom extensions.geography;
  v_return extensions.geography;
  v_old_orders uuid[];
  v_new_orders uuid[];
begin
  if not (p_tenant_id = any (app.manager_tenant_ids())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_route -> 'stops') is distinct from 'array' then
    raise exception 'A route needs a list of stops' using errcode = '22023';
  end if;
  if p_route ? 'geometry' and jsonb_typeof(p_route -> 'geometry') = 'object' then
    v_geom := extensions.st_setsrid(extensions.st_geomfromgeojson((p_route -> 'geometry')::text), 4326)::extensions.geography;
  end if;
  if p_route ? 'return_geometry' and jsonb_typeof(p_route -> 'return_geometry') = 'object' then
    v_return := extensions.st_setsrid(extensions.st_geomfromgeojson((p_route -> 'return_geometry')::text), 4326)::extensions.geography;
  end if;

  select coalesce(array_agg((s ->> 'order_id')::uuid), '{}') into v_new_orders
  from jsonb_array_elements(p_route -> 'stops') s where nullif(s ->> 'order_id', '') is not null;

  if v_id is not null then
    v_route := app.managed_route(v_id);
    if v_route.tenant_id <> p_tenant_id or v_route.status <> 'draft' then
      raise exception 'Only draft routes can be changed' using errcode = '22023';
    end if;
    select coalesce(array_agg(order_id), '{}') into v_old_orders
    from public.route_stops where route_id = v_id and order_id is not null;
    update public.routes set
      name = nullif(trim(p_route ->> 'name'), ''),
      route_date = (p_route ->> 'route_date')::date,
      depot_id = (p_route ->> 'depot_id')::uuid,
      optimise_for = coalesce((p_route ->> 'optimise_for')::public.optimise_for, optimise_for),
      departure_at = (p_route ->> 'departure_at')::timestamptz,
      driver_id = nullif(p_route ->> 'driver_id', '')::uuid,
      vehicle_id = nullif(p_route ->> 'vehicle_id', '')::uuid,
      planned_distance_m = (p_route ->> 'planned_distance_m')::numeric::integer,
      planned_duration_s = (p_route ->> 'planned_duration_s')::numeric::integer,
      fuel_estimate_l = (p_route ->> 'fuel_estimate_l')::numeric,
      geometry = v_geom,
      return_geometry = v_return
    where id = v_id;
    delete from public.route_stops where route_id = v_id;
  else
    v_old_orders := '{}';
    insert into public.routes (
      tenant_id, name, route_date, depot_id, optimise_for, departure_at, driver_id, vehicle_id,
      planned_distance_m, planned_duration_s, fuel_estimate_l, geometry, return_geometry, created_by
    ) values (
      p_tenant_id, nullif(trim(p_route ->> 'name'), ''), (p_route ->> 'route_date')::date, (p_route ->> 'depot_id')::uuid,
      coalesce((p_route ->> 'optimise_for')::public.optimise_for, 'lowest_fuel'),
      (p_route ->> 'departure_at')::timestamptz,
      nullif(p_route ->> 'driver_id', '')::uuid, nullif(p_route ->> 'vehicle_id', '')::uuid,
      (p_route ->> 'planned_distance_m')::numeric::integer, (p_route ->> 'planned_duration_s')::numeric::integer,
      (p_route ->> 'fuel_estimate_l')::numeric, v_geom, v_return, auth.uid()
    ) returning id into v_id;
  end if;

  -- Drivers must be active drivers of this tenant.
  if exists (
    select 1 from public.routes r where r.id = v_id and r.driver_id is not null and not exists (
      select 1 from public.memberships m
      where m.tenant_id = r.tenant_id and m.user_id = r.driver_id and m.role = 'driver' and m.active
    )
  ) then
    raise exception 'The assigned driver is not an active driver' using errcode = '22023';
  end if;

  for v_stop in select * from jsonb_array_elements(p_route -> 'stops') loop
    v_seq := v_seq + 1;
    v_order := nullif(v_stop ->> 'order_id', '')::uuid;
    if v_order is not null then
      if exists (
        select 1 from public.route_stops s join public.routes r on r.id = s.route_id
        where s.order_id = v_order and r.id <> v_id and r.status in ('draft', 'sent', 'in_progress')
      ) then
        raise exception 'An order is already on another route' using errcode = '22023';
      end if;
      if exists (select 1 from public.orders o where o.id = v_order and o.delivery_status not in ('ready', 'planned', 'failed')) then
        raise exception 'An order is not ready for delivery' using errcode = '22023';
      end if;
    end if;
    insert into public.route_stops (tenant_id, route_id, sequence, location_id, order_id, planned_eta)
    values (p_tenant_id, v_id, v_seq, (v_stop ->> 'location_id')::uuid, v_order, (v_stop ->> 'planned_eta')::timestamptz);
  end loop;

  update public.orders set delivery_status = 'ready'
    where id = any (v_old_orders) and not (id = any (v_new_orders)) and delivery_status = 'planned';
  update public.orders set delivery_status = 'planned'
    where id = any (v_new_orders) and delivery_status in ('ready', 'failed');
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Traffic. The web server snaps the company's GPS fixes to Drivo's road
-- graph (web/data/fiji-roads.bin) and keeps the usual speed on each road for
-- each weekday and hour. Rows belong to one version of the graph: edge
-- numbers change when it is rebuilt, and rows for other versions are ignored.
-- Live traffic (the last minutes) is read straight from gps_batches.
-- ---------------------------------------------------------------------------
create table public.road_speeds (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  graph_version text not null,
  edge integer not null check (edge >= 0),
  -- ISO weekday, 1 = Monday ... 7 = Sunday, in the tenant's time zone.
  weekday smallint not null check (weekday between 1 and 7),
  hour smallint not null check (hour between 0 and 23),
  samples integer not null check (samples > 0),
  sum_kmh double precision not null check (sum_kmh >= 0),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, graph_version, weekday, hour, edge)
);

-- Days already added to road_speeds, so a rerun never counts a day twice.
create table public.road_speed_days (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  graph_version text not null,
  day date not null,
  fixes integer not null default 0,
  processed_at timestamptz not null default now(),
  primary key (tenant_id, graph_version, day)
);

do $$
declare
  t text;
begin
  foreach t in array array['road_speeds', 'road_speed_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format(
      'create policy "Managers read" on public.%I for select to authenticated using (tenant_id = any ((select app.manager_tenant_ids())::uuid[]))', t);
  end loop;
end
$$;

-- Add one day's readings (server only): p_rows is a list of
-- { edge, weekday, hour, samples, sum_kmh }. Returns false if the day was already added.
create or replace function public.add_road_speeds(p_tenant_id uuid, p_graph_version text, p_day date, p_rows jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fixes integer;
begin
  insert into public.road_speed_days (tenant_id, graph_version, day) values (p_tenant_id, p_graph_version, p_day)
  on conflict do nothing;
  if not found then
    return false;
  end if;
  insert into public.road_speeds as s (tenant_id, graph_version, edge, weekday, hour, samples, sum_kmh)
  select p_tenant_id, p_graph_version, (r ->> 'edge')::integer, (r ->> 'weekday')::smallint, (r ->> 'hour')::smallint,
         (r ->> 'samples')::integer, (r ->> 'sum_kmh')::double precision
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
  where (r ->> 'samples')::integer > 0
  on conflict (tenant_id, graph_version, weekday, hour, edge) do update set
    samples = s.samples + excluded.samples,
    sum_kmh = s.sum_kmh + excluded.sum_kmh,
    updated_at = now();
  select coalesce(sum((r ->> 'samples')::integer), 0) into v_fixes from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  update public.road_speed_days set fixes = v_fixes
    where tenant_id = p_tenant_id and graph_version = p_graph_version and day = p_day;
  return true;
end;
$$;

revoke all on function public.add_road_speeds(uuid, text, date, jsonb) from public, anon, authenticated;
grant execute on function public.add_road_speeds(uuid, text, date, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Xero: weight comes from item names such as "LPG 12kg" (see xero-core.ts).
-- ---------------------------------------------------------------------------
create or replace function public.xero_ingest(p_tenant_id uuid, p_invoices jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv jsonb;
  v_cust jsonb;
  v_customer uuid;
  v_order public.orders;
  v_reference text;
  v_stored integer := 0;
  v_cancelled integer := 0;
  v_skipped integer := 0;
begin
  if not exists (
    select 1 from public.tenants t join public.xero_connections x on x.tenant_id = t.id
    where t.id = p_tenant_id and t.status = 'active'
  ) then
    raise exception 'This company is not connected to Xero' using errcode = '22023';
  end if;

  for v_inv in select * from jsonb_array_elements(coalesce(p_invoices, '[]'::jsonb)) loop
    if upper(coalesce(v_inv ->> 'status', '')) in ('VOIDED', 'DELETED') then
      select * into v_order from public.orders where tenant_id = p_tenant_id and xero_invoice_id = v_inv ->> 'id' for update;
      if found and v_order.delivery_status not in ('delivered', 'partially_delivered', 'cancelled') then
        -- Off routes that have not started; kept on one in progress so the
        -- dispatcher can tell the driver.
        delete from public.route_stops s using public.routes r
          where r.id = s.route_id and s.order_id = v_order.id and r.status in ('draft', 'sent');
        update public.orders set delivery_status = 'cancelled', xero_status = upper(v_inv ->> 'status') where id = v_order.id;
        v_cancelled := v_cancelled + 1;
      else
        v_skipped := v_skipped + 1;
      end if;
      continue;
    end if;

    v_cust := v_inv -> 'customer';
    if v_cust is null or coalesce(v_cust ->> 'id', '') = '' or coalesce(v_inv ->> 'id', '') = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into public.customers (tenant_id, source, xero_contact_id, name, phone, address)
    values (p_tenant_id, 'xero', v_cust ->> 'id', left(coalesce(nullif(trim(v_cust ->> 'name'), ''), 'Xero customer'), 200), v_cust ->> 'phone', v_cust ->> 'address')
    on conflict (tenant_id, xero_contact_id) do update set
      name = excluded.name,
      phone = coalesce(excluded.phone, public.customers.phone),
      address = coalesce(excluded.address, public.customers.address)
    returning id into v_customer;

    -- References are unique in a company. If an order added by hand already
    -- uses this invoice number, the Xero one is marked so both are kept.
    v_reference := left(coalesce(nullif(trim(v_inv ->> 'number'), ''), v_inv ->> 'id'), 90);
    if exists (
      select 1 from public.orders o
      where o.tenant_id = p_tenant_id and o.reference = v_reference and o.xero_invoice_id is distinct from v_inv ->> 'id'
    ) then
      v_reference := v_reference || ' (Xero)';
    end if;

    insert into public.orders (
      tenant_id, source, xero_invoice_id, reference, customer_id, customer_name, cartons, weight_kg, line_items,
      total_amount, currency, xero_status, confirmed_at
    ) values (
      p_tenant_id, 'xero', v_inv ->> 'id', v_reference, v_customer, left(coalesce(nullif(trim(v_cust ->> 'name'), ''), 'Xero customer'), 200),
      greatest(coalesce((v_inv ->> 'cartons')::integer, 0), 0), least(greatest(coalesce((v_inv ->> 'weight_kg')::numeric, 0), 0), 99999999),
      coalesce(v_inv -> 'lines', '[]'::jsonb),
      (v_inv ->> 'total')::numeric, coalesce(nullif(v_inv ->> 'currency', ''), 'FJD'), upper(v_inv ->> 'status'),
      coalesce((v_inv ->> 'date')::timestamptz, now())
    )
    on conflict (tenant_id, xero_invoice_id) do update set
      reference = excluded.reference,
      customer_id = excluded.customer_id,
      customer_name = excluded.customer_name,
      cartons = excluded.cartons,
      weight_kg = excluded.weight_kg,
      line_items = excluded.line_items,
      total_amount = excluded.total_amount,
      currency = excluded.currency,
      xero_status = excluded.xero_status,
      delivery_status = case when public.orders.delivery_status = 'cancelled' then 'ready' else public.orders.delivery_status end
    returning * into v_order;
    v_stored := v_stored + 1;
  end loop;

  return jsonb_build_object('stored', v_stored, 'cancelled', v_cancelled, 'skipped', v_skipped);
end;
$$;

