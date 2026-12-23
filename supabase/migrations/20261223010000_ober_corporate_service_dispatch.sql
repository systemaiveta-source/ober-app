-- Generalize corporate ride creation while preserving the existing RPC signature.
-- Existing package bookings remain compatible; all new service types use their own fare quote and vehicle category.
do $migration$
declare
  v_create text := pg_get_functiondef('public.create_corporate_manual_package_ride(uuid,uuid,uuid,text,numeric,numeric,text,numeric,numeric,jsonb,text,uuid)'::regprocedure);
  v_dispatch text := pg_get_functiondef('private.ober_offer_next_corporate_driver(uuid)'::regprocedure);
  v_old text;
begin
  v_old := $old$if p_dispatch_mode <> 'driver' or p_selected_driver_user_id is null then
    raise exception 'Select exactly one company driver for this manual trip' using errcode = '22023';
  end if;$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function dispatch-mode block changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$if p_dispatch_mode is null or p_dispatch_mode not in ('driver','fleet')
     or (p_dispatch_mode = 'driver' and p_selected_driver_user_id is null)
     or (p_dispatch_mode = 'fleet' and p_selected_driver_user_id is not null) then
    raise exception 'Select a valid corporate dispatch mode' using errcode = '22023';
  end if;$new$);

  v_old := $old$if p_dispatch_mode = 'driver' and not exists (
    select 1 from public.ober_corporate_driver_memberships m
    join public.ober_corporate_company_vehicles cv
      on cv.company_id = m.company_id and cv.driver_user_id = m.driver_user_id and cv.status = 'active'
    join public.driver_vehicles dv
      on dv.id = cv.vehicle_id and dv.driver_user_id = m.driver_user_id
     and dv.service_code = 'package' and dv.is_active and dv.verification_status = 'approved'
    where m.company_id = p_company_id and m.driver_user_id = p_selected_driver_user_id and m.status = 'active'
  ) then
    raise exception 'Selected driver is not an eligible member of this company fleet' using errcode = '42501';
  end if;$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function vehicle precheck changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, 'null;');

  v_old := $old$if jsonb_typeof(v_package) <> 'object'
     or coalesce(length(trim(v_package->>'description')),0)=0
     or coalesce(length(trim(v_package->>'recipient_name')),0)=0
     or coalesce(length(trim(v_package->>'recipient_phone')),0)=0
     or coalesce(length(trim(v_package->>'caller_name')),0)=0
     or coalesce(length(trim(v_package->>'caller_phone')),0)=0 then
    raise exception 'Package and both contact details are required' using errcode = '22023';
  end if;
  if length(v_package->>'description')>1000
     or length(coalesce(v_package->>'pickup_instructions',''))>500
     or length(coalesce(v_package->>'delivery_instructions',''))>500
     or length(v_package->>'recipient_name')>120
     or length(v_package->>'recipient_phone')>40
     or length(v_package->>'caller_name')>120
     or length(v_package->>'caller_phone')>40 then
    raise exception 'Package or contact details exceed the allowed length' using errcode = '22023';
  end if;$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function package validation changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$if jsonb_typeof(v_package) <> 'object' then
    raise exception 'Service details must be an object' using errcode = '22023';
  end if;
  if coalesce(v_package->>'service_code','') not in ('taxi','moto_taxi','delivery','package') then
    raise exception 'Unsupported corporate service' using errcode = '22023';
  end if;
  if v_package->>'service_code' = 'taxi' and coalesce(v_package->>'vehicle_category','') not in ('economico','estandar','comfort','xl','premium') then
    raise exception 'A valid Taxi category is required' using errcode = '22023';
  end if;
  if v_package->>'service_code' <> 'taxi' and nullif(v_package->>'vehicle_category','') is not null then
    raise exception 'Vehicle category is only valid for Taxi' using errcode = '22023';
  end if;
  if v_package->>'service_code' = 'package' then
    if coalesce(length(trim(v_package->>'description')),0)=0
       or coalesce(length(trim(v_package->>'recipient_name')),0)=0
       or coalesce(length(trim(v_package->>'recipient_phone')),0)=0 then
      raise exception 'Package description and recipient contact are required' using errcode = '22023';
    end if;
    if length(v_package->>'description')>1000
       or length(coalesce(v_package->>'pickup_instructions',''))>500
       or length(coalesce(v_package->>'delivery_instructions',''))>500
       or length(v_package->>'recipient_name')>120
       or length(v_package->>'recipient_phone')>40
       or length(coalesce(v_package->>'caller_name',''))>120
       or length(coalesce(v_package->>'caller_phone',''))>40 then
      raise exception 'Package details exceed the allowed length' using errcode = '22023';
    end if;
  end if;$new$);

  v_old := $old$and q.service_code = 'delivery' and q.country_code = v_company.country_code
     and q.consumed_at is null and q.expires_at > now()$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function quote selector changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$and q.service_code = v_package->>'service_code'
     and q.vehicle_category is not distinct from nullif(v_package->>'vehicle_category','')
     and q.country_code = v_company.country_code
     and q.consumed_at is null and q.expires_at > now()$new$);

  v_old := $old$and rc.service_code = 'delivery' and rc.currency_code = v_quote.currency_code$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function fare-card selector changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$and rc.service_code = v_quote.service_code
      and rc.vehicle_category is not distinct from v_quote.vehicle_category
      and rc.currency_code = v_quote.currency_code$new$);

  v_old := $old$  v_dispatch := jsonb_build_object(
    'company_id', p_company_id,
    'created_by', p_actor_user_id,
    'dispatch_mode', p_dispatch_mode,
    'selected_driver_user_id', p_selected_driver_user_id
  );
  v_package := v_package || jsonb_build_object('corporate_dispatch', v_dispatch);$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function dispatch metadata changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$  if p_dispatch_mode = 'driver' and not exists (
    select 1 from public.ober_corporate_driver_memberships m
    join public.ober_corporate_company_vehicles cv
      on cv.company_id = m.company_id and cv.driver_user_id = m.driver_user_id and cv.status = 'active'
    join public.driver_vehicles dv
      on dv.id = cv.vehicle_id and dv.driver_user_id = m.driver_user_id
     and dv.service_code = v_quote.service_code
     and dv.vehicle_category is not distinct from v_quote.vehicle_category
     and dv.is_active and dv.verification_status = 'approved'
    where m.company_id = p_company_id and m.driver_user_id = p_selected_driver_user_id and m.status = 'active'
  ) then
    raise exception 'Selected driver has no assigned approved vehicle for this service and category' using errcode = '42501';
  end if;
  v_package := v_package - 'service_code' - 'vehicle_category';
  if v_quote.service_code <> 'package' then v_package := '{}'::jsonb; end if;
  v_dispatch := jsonb_build_object(
    'company_id', p_company_id,
    'created_by', p_actor_user_id,
    'dispatch_mode', p_dispatch_mode,
    'selected_driver_user_id', p_selected_driver_user_id
  );
  v_package := v_package || jsonb_build_object('corporate_dispatch', v_dispatch);$new$);

  v_old := $old$p_actor_user_id,v_quote.country_code,v_quote.city_id,'package','requested',$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function ride insert changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$p_actor_user_id,v_quote.country_code,v_quote.city_id,v_quote.service_code,'requested',$new$);
  v_old := $old$    1,'cash',null,v_quote.commission_bps_snapshot,$old$;
  if position(v_old in v_create) = 0 then raise exception 'Corporate create function category insert changed; migration aborted'; end if;
  v_create := replace(v_create, v_old, $new$    1,'cash',v_quote.vehicle_category,v_quote.commission_bps_snapshot,$new$);

  execute v_create;

  v_old := $old$if v_company_id is null or v_selected_driver is null or not exists (
    select 1 from public.ober_corporate_companies c
    where c.id = v_company_id and c.status = 'active'
  ) then
    raise exception 'Corporate company and selected driver must be active' using errcode = '42501';
  end if;$old$;
  if position(v_old in v_dispatch) = 0 then raise exception 'Corporate dispatcher company check changed; migration aborted'; end if;
  v_dispatch := replace(v_dispatch, v_old, $new$if v_company_id is null
     or (v_selected_driver is null and v_ride.package_details->'corporate_dispatch'->>'dispatch_mode' is distinct from 'fleet')
     or (v_selected_driver is not null and v_ride.package_details->'corporate_dispatch'->>'dispatch_mode' is distinct from 'driver')
     or not exists (
       select 1 from public.ober_corporate_companies c
       where c.id = v_company_id and c.status = 'active'
     ) then
    raise exception 'Corporate company or dispatch mode is invalid' using errcode = '42501';
  end if;$new$);

  v_old := $old$where dp.user_id = v_selected_driver$old$;
  if position(v_old in v_dispatch) = 0 then raise exception 'Corporate dispatcher driver filter changed; migration aborted'; end if;
  v_dispatch := replace(v_dispatch, v_old, $new$where (v_selected_driver is null or dp.user_id = v_selected_driver)$new$);
  v_old := $old$        and dv.service_code = v_ride.service_code
        and dv.verification_status = 'approved'$old$;
  if position(v_old in v_dispatch) = 0 then raise exception 'Corporate dispatcher vehicle service filter changed; migration aborted'; end if;
  v_dispatch := replace(v_dispatch, v_old, $new$        and dv.service_code = v_ride.service_code
        and dv.vehicle_category is not distinct from v_ride.vehicle_category
        and dv.verification_status = 'approved'$new$);
  v_old := $old$  limit 1
  for update of dp skip locked;$old$;
  if position(v_old in v_dispatch) = 0 then raise exception 'Corporate dispatcher candidate ordering changed; migration aborted'; end if;
  v_dispatch := replace(v_dispatch, v_old, $new$  order by case when v_selected_driver is null then random() else 0 end
  limit 1
  for update of dp skip locked;$new$);
  execute v_dispatch;
end
$migration$;
