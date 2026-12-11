-- Announce every fare_rate_cards insert/update/delete on the public broadcast topic
-- "ober-fare-rates" (scope only, never prices), so admin panels and open passenger quotes
-- refresh even when a change is made outside the admin panel.
create or replace function public.ober_broadcast_fare_rate_change()
returns trigger language plpgsql security definer set search_path = public, realtime
as $$
declare
  r public.fare_rate_cards%rowtype;
begin
  if tg_op = 'DELETE' then
    r := old;
  else
    r := new;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object(
        'country_code', r.country_code,
        'city_id', r.city_id,
        'service_code', r.service_code,
        'currency_code', r.currency_code,
        'op', tg_op
      ),
      'fare_rate_changed',
      'ober-fare-rates',
      false
    );
  exception when others then
    -- A Realtime outage or missing daily partition must never block an admin fare edit.
    raise warning 'Could not broadcast fare rate change: %', sqlerrm;
  end;

  return null;
end;
$$;

revoke all on function public.ober_broadcast_fare_rate_change() from public, anon, authenticated;
drop trigger if exists fare_rate_cards_broadcast on public.fare_rate_cards;
create trigger fare_rate_cards_broadcast
after insert or update or delete on public.fare_rate_cards
for each row execute function public.ober_broadcast_fare_rate_change();
