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
  }>;
};

// Public read-only directory endpoint owned by WhatsShop. No credentials or
// connection to Ober's database are used by this lookup.
const DIRECTORY_ENDPOINT =
  "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1/ober-marketplace-directory";

export async function searchWhatsShopGoPlaces(
  query: string,
  countryCode: string | null | undefined,
  signal: AbortSignal,
): Promise<WhatsShopGoPlace[]> {
  const url = new URL(DIRECTORY_ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "30");
  if (countryCode?.trim()) url.searchParams.set("country", countryCode.trim().toUpperCase());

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

    return data.stores.flatMap((item) => {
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
