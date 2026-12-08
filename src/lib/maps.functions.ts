import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase";

export type GeocodeResult =
  | { status: "ok"; lat: number; lng: number; label: string }
  | { status: "not_found" }
  | { status: "unavailable" };

const inputSchema = z.object({
  address: z.string().trim().min(3).max(160),
  accessToken: z.string().max(4096).default(""),
});

// Use the owner's Google Maps server key directly. This deliberately avoids
// Lovable connector gateways/API keys so geocoding does not consume Lovable AI credits.
export const googleGeocode = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => inputSchema.parse(data))
  .handler(async ({ data }): Promise<GeocodeResult> => {
    const mapsKey = process.env["GOOGLE_MAPS_API_KEY"];
    if (!mapsKey || !data.accessToken) return { status: "unavailable" };

    const session = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.accessToken}` },
    });
    if (session.status === 401 || session.status === 403) return { status: "unavailable" };
    if (!session.ok) {
      console.error(`Ober session check failed [${session.status}]`);
      return { status: "unavailable" };
    }

    const address = `${data.address}, Nicaragua`;
    const params = new URLSearchParams({
      address,
      region: "ni",
      components: "country:NI",
      key: mapsKey,
    });
    const response = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`,
    );
    if (!response.ok) {
      console.error(`Google Geocoding request failed [${response.status}]`);
      throw new Error(`Google Maps no pudo buscar la dirección (${response.status}).`);
    }

    const payload = await response.json() as {
      status?: string;
      error_message?: string;
      results?: Array<{
        geometry?: { location?: { lat?: number; lng?: number } };
        formatted_address?: string;
      }>;
    };
    if (payload.status === "ZERO_RESULTS") return { status: "not_found" };
    if (payload.status !== "OK") {
      console.error("Google Geocoding status:", payload.status, payload.error_message);
      throw new Error("Google Maps no pudo completar la búsqueda. Revisa la clave y que Geocoding API esté habilitada.");
    }

    const place = payload.results?.[0];
    const lat = place?.geometry?.location?.lat;
    const lng = place?.geometry?.location?.lng;
    if (!place || typeof lat !== "number" || typeof lng !== "number") return { status: "not_found" };
    return { status: "ok", lat, lng, label: place.formatted_address ?? data.address };
  });
