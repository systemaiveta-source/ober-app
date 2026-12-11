/**
 * Deterministic market/city and fare-card resolution shared by the passenger
 * quote request and the admin fare editor, so both point at the same row.
 * Rule: an active, effective city card wins; otherwise the country card
 * (city_id null). Ties break by newest effective_from, then id — never by
 * row order.
 */

export type ScopeCity = { id: string; country_code: string; name: string };

export type ScopeRateCard = {
  id: string;
  country_code: string;
  city_id?: string | null;
  service_code: string;
  currency_code: string;
  is_active: boolean;
  effective_from?: string | null;
  effective_until?: string | null;
};

export function normalizePlaceName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Reverse-geocoder fields to try, most specific first (Photon: city may be "Distrito IV" while state is "Managua"). */
export const CITY_PROPERTY_ORDER = ["city", "county", "locality", "district", "name", "state"] as const;

export function resolveCityId(
  cities: ScopeCity[],
  countryCode: string,
  properties: Record<string, unknown> | null | undefined,
): string | null {
  if (!countryCode || !properties) return null;
  const inCountry = cities.filter((c) => c.country_code === countryCode);
  for (const key of CITY_PROPERTY_ORDER) {
    const candidate = normalizePlaceName(typeof properties[key] === "string" ? (properties[key] as string) : "");
    if (!candidate) continue;
    const match = inCountry.find((c) => normalizePlaceName(c.name) === candidate);
    if (match) return match.id;
  }
  return null;
}

function isEffective(rate: ScopeRateCard, now: number): boolean {
  if (!rate.is_active) return false;
  if (rate.effective_from && new Date(rate.effective_from).getTime() > now) return false;
  if (rate.effective_until && new Date(rate.effective_until).getTime() <= now) return false;
  return true;
}

function newestFirst(a: ScopeRateCard, b: ScopeRateCard): number {
  const ta = a.effective_from ? new Date(a.effective_from).getTime() : 0;
  const tb = b.effective_from ? new Date(b.effective_from).getTime() : 0;
  if (tb !== ta) return tb - ta;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export type RateSelection<T extends ScopeRateCard> = { rate: T; scope: "city" | "country" } | null;

export function selectRateCard<T extends ScopeRateCard>(
  rates: T[],
  market: { countryCode: string; cityId: string | null; serviceCode: string; currencyCode: string },
  now = Date.now(),
): RateSelection<T> {
  const pool = rates.filter((r) =>
    r.country_code === market.countryCode &&
    r.service_code === market.serviceCode &&
    r.currency_code === market.currencyCode &&
    isEffective(r, now)
  );
  if (market.cityId) {
    const city = pool.filter((r) => r.city_id === market.cityId).sort(newestFirst)[0];
    if (city) return { rate: city, scope: "city" };
  }
  const country = pool.filter((r) => r.city_id == null).sort(newestFirst)[0];
  return country ? { rate: country, scope: "country" } : null;
}

/** The exact row the admin editor edits for a scope (null city = country). Prefers the row quotes would use. */
export function rateForScope<T extends ScopeRateCard>(
  rates: T[],
  scope: { countryCode: string; cityId: string | null; serviceCode: string; currencyCode: string },
  now = Date.now(),
): T | null {
  const exact = rates.filter((r) =>
    r.country_code === scope.countryCode &&
    r.service_code === scope.serviceCode &&
    r.currency_code === scope.currencyCode &&
    (r.city_id ?? null) === scope.cityId
  );
  return exact.filter((r) => isEffective(r, now)).sort(newestFirst)[0]
    ?? exact.sort(newestFirst)[0]
    ?? null;
}
