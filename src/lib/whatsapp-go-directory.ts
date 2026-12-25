export type WhatsShopGoPlace = {
  id: string;
  name: string;
  address: string;
  city: string;
  region: string;
  latitude: number;
  longitude: number;
  countryCode: string;
  isBusinessBranch: boolean;
  logoUrl: string;
  source: "whatsshop" | "directory";
};

type DirectoryResponse = {
  stores?: Array<{
    id?: unknown;
    name?: unknown;
    address?: unknown;
    city?: unknown;
    region?: unknown;
    latitude?: unknown;
    longitude?: unknown;
    countryCode?: unknown;
    isBusinessBranch?: unknown;
    logoUrl?: unknown;
    hasStore?: unknown;
    source?: unknown;
    googleMapsUrl?: unknown;
    phone?: unknown;
    whatsappNumber?: unknown;
  }>;
};

// Public read-only WhatsShop endpoint. The caller selects stores_only for
// Ober Eats or all for Ober's general destination search.
const DIRECTORY_ENDPOINT =
  "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1/ober-marketplace-directory";

export async function searchWhatsShopGoPlaces(
  query: string,
  countryCode: string | null | undefined,
  signal: AbortSignal,
  scope: "stores_only" | "all" = "stores_only",
): Promise<WhatsShopGoPlace[]> {
  const url = new URL(DIRECTORY_ENDPOINT);
  // WhatsShop stores phone calling codes (+505), while Ober market context uses
  // ISO codes (NI). Search the meaningful business-name terms so category words
  // and Spanish articles do not prevent a registered merchant from matching.
  const normalizedTerms = query.trim().split(/\s+/).filter(Boolean);
  const categoryTerms = new Set(["pulperia", "pulpería", "farmacia", "tienda", "restaurante", "supermercado"]);
  const searchTerms = normalizedTerms.filter((term, index) =>
    !["el", "la", "los", "las", "de", "del"].includes(term.toLocaleLowerCase()) &&
    !(index === 0 && categoryTerms.has(term.toLocaleLowerCase()))
  );
  url.searchParams.set("q", searchTerms.join(" ") || query);
  url.searchParams.set("limit", "30");
  url.searchParams.set("scope", scope);
  if (countryCode?.trim()) {
    const isoCode = countryCode.trim().toUpperCase();
    const callingCodeByIso: Record<string, string> = { NI: "+505" };
    url.searchParams.set("country", callingCodeByIso[isoCode] || isoCode);
  }

  const controller = new AbortController();
  const abortParent = () => controller.abort();
  signal.addEventListener("abort", abortParent, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const data = await response.json() as DirectoryResponse;
    if (!Array.isArray(data.stores)) return [];

    // Keep Ober Eats restricted to storefronts. General destination search
    // accepts both sources; linked directory profiles are deduplicated by the
    // endpoint and represented by their WhatsShop storefront record.
    return data.stores.flatMap((item) => {
      const source = item.source === "directory" && item.hasStore === false ? "directory" :
        item.source === "whatsshop" && item.hasStore === true ? "whatsshop" : null;
      if (!source || (scope === "stores_only" && source !== "whatsshop")) return [];
      if (item.latitude == null || item.longitude == null) return [];
      const latitude = Number(item.latitude);
      const longitude = Number(item.longitude);
      const id = String(item.id ?? "").trim();
      const name = String(item.name ?? "").trim();
      if (
        !id || !name ||
        !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
      ) return [];

      return [{
        id,
        name,
        address: String(item.address ?? "").trim(),
        city: String(item.city ?? "").trim(),
        region: String(item.region ?? "").trim(),
        latitude,
        longitude,
        countryCode: String(item.countryCode ?? "").trim().toUpperCase(),
        isBusinessBranch: item.isBusinessBranch === true,
        logoUrl: /^https?:\/\//i.test(String(item.logoUrl ?? "").trim()) ? String(item.logoUrl).trim() : "",
        source,
      }];
    });
  } catch {
    // Directory downtime must not disable the existing map geocoders.
    return [];
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", abortParent);
  }
}
