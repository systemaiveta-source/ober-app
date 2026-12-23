-- Corporate manual trips: keep the explicitly selected driver as the first offer,
-- then continue sequentially through other eligible members of that same fleet.
-- The helper is reached only for rides carrying corporate_dispatch metadata;
-- public passenger rides continue through the untouched global dispatcher.
do $migration$
declare
  v_dispatch text := pg_get_functiondef('private.ober_offer_next_corporate_driver(uuid)'::regprocedure);
  v_old text := $old$where dp.user_id = v_selected_driver$old$;
  v_new text := $new$where (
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
begin
  if position(v_old in v_dispatch) = 0 then
    raise exception 'Corporate dispatcher selected-driver filter changed; migration aborted';
  end if;

  v_dispatch := replace(v_dispatch, v_old, v_new);
  execute v_dispatch;
end
$migration$;

comment on function private.ober_offer_next_corporate_driver(uuid) is
  'Sequentially offers a corporate manual ride to its selected driver first, then to other eligible drivers in the same active company fleet. Never dispatches these rides to the public fleet.';
