declare global { interface Window { google?: any; __oberGoogleMapsPromise?: Promise<void>; } }
const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
export function loadGoogleMaps() {
  if (!apiKey) return Promise.reject(new Error("Falta configurar VITE_GOOGLE_MAPS_API_KEY."));
  if (window.google?.maps) return Promise.resolve();
  if (window.__oberGoogleMapsPromise) return window.__oberGoogleMapsPromise;
  window.__oberGoogleMapsPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(apiKey) + "&libraries=places&language=es&region=NI";
    script.async = true; script.defer = true;
    script.onload = () => window.google?.maps ? resolve() : reject(new Error("Google Maps no se inicializó."));
    script.onerror = () => reject(new Error("No se pudo cargar Google Maps. Revisa la API key y sus restricciones."));
    document.head.appendChild(script);
  });
  return window.__oberGoogleMapsPromise;
}
export async function geocodeWithGoogle(address: string) {
  await loadGoogleMaps();
  const geocoder = new window.google.maps.Geocoder();
  const result = await geocoder.geocode({ address: address + ", Nicaragua", region: "ni" });
  const place = result.results?.[0];
  if (!place) throw new Error("Google Maps no encontró esa dirección. Agrega barrio o punto de referencia.");
  return { lat: place.geometry.location.lat(), lng: place.geometry.location.lng(), label: place.formatted_address };
}
