declare global {
  interface Window {
    google?: any;
    __oberGoogleMapsPromise?: Promise<void>;
    __oberGoogleMapsInit?: () => void;
  }
}

// The browser key comes from the Lovable Google Maps connector when it is linked,
// and falls back to a key the owner configures by hand for full independence.
const connectorBrowserKey = import.meta.env['VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY'] as string | undefined;
const ownerBrowserKey = import.meta.env['VITE_GOOGLE_MAPS_API_KEY'] as string | undefined;
const trackingId = import.meta.env['VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_TRACKING_ID'] as string | undefined;
const browserKey = connectorBrowserKey || ownerBrowserKey;

export function hasGoogleMaps() {
  return Boolean(browserKey);
}

export function hasOwnerGoogleMapsKey() {
  return Boolean(ownerBrowserKey);
}

export function loadGoogleMaps(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Maps solo está disponible en el navegador."));
  }
  if (!browserKey) {
    return Promise.reject(new Error("Falta la clave de Google Maps. Conecta el conector de Google Maps o configura VITE_GOOGLE_MAPS_API_KEY."));
  }
  if (window.google?.maps) return Promise.resolve();
  if (window.__oberGoogleMapsPromise) return window.__oberGoogleMapsPromise;

  window.__oberGoogleMapsPromise = new Promise<void>((resolve, reject) => {
    window.__oberGoogleMapsInit = () => {
      if (window.google?.maps) resolve();
      else reject(new Error("Google Maps no se inicializó."));
    };
    const params = new URLSearchParams({
      key: browserKey,
      loading: "async",
      callback: "__oberGoogleMapsInit",
      language: "es",
      region: "NI",
    });
    if (trackingId) params.set("channel", trackingId);
    const script = document.createElement("script");
    script.src = "https://maps.googleapis.com/maps/api/js?" + params.toString();
    script.async = true;
    script.onerror = () => reject(new Error("No se pudo cargar Google Maps. Revisa la clave y sus restricciones de sitio."));
    document.head.appendChild(script);
  });

  return window.__oberGoogleMapsPromise;
}

// Only useful with an owner key that has the Geocoding API enabled: the managed
// browser key is not authorized for Geocoding, so the app geocodes on the server.
export async function geocodeWithGoogle(address: string) {
  await loadGoogleMaps();
  const geocoder = new window.google.maps.Geocoder();
  const result = await geocoder.geocode({ address: address + ", Nicaragua", region: "ni" });
  const place = result.results?.[0];
  if (!place) throw new Error("Google Maps no encontró esa dirección. Agrega barrio o punto de referencia.");
  return { lat: place.geometry.location.lat(), lng: place.geometry.location.lng(), label: place.formatted_address };
}
