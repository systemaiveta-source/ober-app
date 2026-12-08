-- Ensure a newly approved driver receives their market's configured national currency.
create or replace function public.set_driver_market_currency_defaults()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_default_currency text; v_allowed text[];
begin
 select default_currency_code,accepted_driver_currency_codes into v_default_currency,v_allowed
 from public.market_settings where country_code=new.country_code and is_enabled=true;
 if new.payout_currency_code is null then new.payout_currency_code:=v_default_currency; end if;
 if coalesce(array_length(new.accepted_currency_codes,1),0)=0 then
   new.accepted_currency_codes:=coalesce(v_allowed,case when v_default_currency is not null then array[v_default_currency] else '{}'::text[] end);
 end if;
 return new;
end; $$;
drop trigger if exists driver_market_currency_defaults on public.driver_profiles;
create trigger driver_market_currency_defaults before insert or update of country_code on public.driver_profiles
for each row execute function public.set_driver_market_currency_defaults();
update public.driver_profiles d set payout_currency_code=m.default_currency_code,accepted_currency_codes=m.accepted_driver_currency_codes,updated_at=now()
from public.market_settings m where m.country_code=d.country_code and m.is_enabled=true and d.payout_currency_code is null;
