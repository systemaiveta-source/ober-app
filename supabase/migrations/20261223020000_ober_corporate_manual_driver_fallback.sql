-- Corporate manual trips: keep the explicitly selected driver as the first offer,
-- then continue sequentially through other eligible members of that same fleet.
-- Route every ride with corporate_dispatch metadata through this private dispatcher,
-- regardless of service; passenger-created trips keep the untouched global dispatcher.
do $migration$
declare
  v_dispatch text := pg_get_functiondef('private.ober_offer_next_corporate_driver(uuid)'::regprocedure);
  v_global_dispatch text := pg_get_functiondef('private.ober_offer_next_driver(uuid)'::regprocedure);
  v_old text;
  v_new text;
begin
  -- First offer goes only to the selected driver. Once that driver has received
  -- an offer in this dispatch attempt, subsequent offers go to other fleet members.
  v_old := $old$where (v_selected_driver is null or dp.user_id = v_selected_driver)$old$;
  v_new := $new$where (
    v_selected_driver is null
    or (
      dp.user_id = v_selected_driver
      and not exists (
        select 1
        from public.ride_dispatch_offers selected_offer
        where selected_offer.ride_id = p_ride_id
          and selected_offer.dispatch_attempt = v_ride.dispatch_attempt
          and selected_offer.driver_user_id = v_selected_driver
      )
    )
    or (
      dp.user_id <> v_selected_driver
      and exists (
        select 1
        from public.ride_dispatch_offers selected_offer
        where selected_offer.ride_id = p_ride_id
          and selected_offer.dispatch_attempt = v_ride.dispatch_attempt
          and selected_offer.driver_user_id = v_selected_driver
      )
    )
  )$new$;
  if position(v_old in v_dispatch) = 0 then
    raise exception 'Corporate dispatcher selected-driver filter changed; migration aborted';
  end if;
  v_dispatch := replace(v_dispatch, v_old, v_new);
  execute v_dispatch;

  -- All manually created corporate rides (Taxi, Moto Taxi, Delivery and Envíos)
  -- must keep using the company-only helper after a decline or offer expiry.
  v_old := $old$and r.service_code = 'package'
      and r.package_details ? 'corporate_dispatch'$old$;
  v_new := $new$and r.package_details ? 'corporate_dispatch'$new$;
  if position(v_old in v_global_dispatch) = 0 then
    raise exception 'Global dispatcher corporate routing guard changed; migration aborted';
  end if;
  v_global_dispatch := replace(v_global_dispatch, v_old, v_new);
  execute v_global_dispatch;
end
$migration$;

comment on function private.ober_offer_next_corporate_driver(uuid) is
  'Sequentially offers a corporate manual ride to its selected driver first, then to other eligible drivers in the same active company fleet. Never dispatches these rides to the public fleet.';

comment on function private.ober_offer_next_driver(uuid) is
  'Routes rides with corporate_dispatch metadata to the company-only dispatcher for every service; all other rides retain global sequential dispatch.';
