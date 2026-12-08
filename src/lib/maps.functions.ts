import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/google_maps";

export type GeocodeResult =
  | { status: "ok"; lat: number; lng: number; label: string }
  | { status: "not_found" }
  | { status: "unavailable" };

const inputSchema = z.object({
  address: z.string().trim().min(3).max(160),
  accessToken: z.string().max(4096).default(""),
});

// Geocoding runs on the server: the managed browser key is not authorized for the
// Geocoding API, and the metered call stays behind a logged-in Ober session.
export const googleGeocode = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => inputSchema.parse(data))
  .handler(async ({ data }): Promise<GeocodeResult> => {
    const lovableKey = process.env['LOVABLE_API_KEY'];
    const mapsKey = process.env['GOOGLE_MAPS_API_KEY'];
    if (!lovableKey || !mapsKey) return { status: "unavailable" };

    const session = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.accessToken}` },
    });
    if (session.status === 401 || session.status === 403) return { status: "unavailable" };
    if (!session.ok) {
      const body = await session.text();
      console.error(`Ober session check failed [${session.status}]: ${body}`);
      return { status: "unavailable" };
    }

    const address = `${data.address}, Nicaragua`;
    const response = await fetch(
      `${GATEWAY_URL}/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=ni&components=country:NI`,
      { headers: { Authorization: `Bearer ${lovableKey}`, 'X-Connection-Api-Key': mapsKey } },
    );

    if (response.status === 403) {
      const details: Array<{ reason?: string }> = (await response.json().catch(() => null))?.error?.details ?? [];
      const reason = details.find((detail) => detail.reason)?.reason;
      if (reason === "API_KEY_HTTP_REFERRER_BLOCKED") {
        throw new Error("La clave de servidor de Google Maps tiene restricción de referidor. En Google Cloud Console, pon sus restricciones de aplicación en «Ninguna» o «Direcciones IP».");
      }
      if (reason === "API_KEY_SERVICE_BLOCKED") {
        throw new Error("La clave de servidor de Google Maps no permite Geocoding. En Google Cloud Console, agrega Geocoding API a las API permitidas.");
      }
      throw new Error("Google Maps rechazó la búsqueda de direcciones (403). Revisa las restricciones de la clave en Google Cloud Console.");
    }
    if (!response.ok) {
      const body = await response.text();
      console.error(`Geocoding request failed [${response.status}]: ${body}`);
      throw new Error(`Google Maps no pudo buscar la dirección (${response.status}).`);
    }

    const payload = await response.json() as {
      results?: Array<{ geometry?: { location?: { lat?: number; lng?: number } }; formatted_address?: string }>;
    };
    const place = payload.results?.[0];
    const lat = place?.geometry?.location?.lat;
    const lng = place?.geometry?.location?.lng;
    if (!place || typeof lat !== "number" || typeof lng !== "number") return { status: "not_found" };
    return { status: "ok", lat, lng, label: place.formatted_address ?? data.address };
  });
