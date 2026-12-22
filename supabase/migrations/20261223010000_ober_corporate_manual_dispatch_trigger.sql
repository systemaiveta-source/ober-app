create or replace function private.ober_dispatch_new_ride()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.fare_quote_id is not null and new.status = 'requested' then
    if new.package_details ? 'corporate_dispatch' then
      perform private.ober_offer_next_corporate_driver(new.id);
    else
      perform private.ober_offer_next_driver(new.id);
    end if;
  end if;
  return new;
end;
$function$;

comment on function private.ober_dispatch_new_ride() is
  'Dispatches corporate manual package rides only to their selected fleet driver; all other rides keep standard Ober dispatch.';
