-- Keep each Ober Millas country configuration aligned with the market's official local currency.
-- The admin UI also derives this value from countries.default_currency_code on every country selection.
update public.ober_millas_country_settings as settings
set currency_code = upper(countries.default_currency_code)
from public.countries as countries
where countries.code = settings.country_code
  and countries.default_currency_code is not null
  and settings.currency_code is distinct from upper(countries.default_currency_code);
