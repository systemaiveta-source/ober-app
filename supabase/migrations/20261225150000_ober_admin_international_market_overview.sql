create or replace function public.ober_admin_international_market_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_result jsonb;
begin
  if not public.ober_is_admin() then
    raise exception 'Only the Ober superadministrator can view the international market registry.'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'code', c.code,
        'name', c.name,
        'is_enabled', c.is_enabled,
        'market_enabled', coalesce(ms.is_enabled, false),
        'default_currency_code', ms.default_currency_code,
        'enabled_service_codes', coalesce(ms.enabled_service_codes, array[]::text[])
      ) order by c.name
    ),
    '[]'::jsonb
  )
  into v_result
  from public.countries c
  left join public.market_settings ms
    on upper(trim(ms.country_code::text)) = upper(trim(c.code::text));

  return v_result;
end;
$function$;

revoke all on function public.ober_admin_international_market_overview() from public;
grant execute on function public.ober_admin_international_market_overview() to authenticated;
