import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";

declare global {
  interface Window { google?: any; __oberGoogleMapsPromise?: Promise<void>; }
}

type Point = { lat: number; lng: number; label?: string };
const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

function loadGoogleMaps() {
  if (window.google?.maps) return Promise.resolve();
  if (window.__oberGoogleMapsPromise) return window.__oberGoogleMapsPromise;
  window.__oberGoogleMapsPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(apiKey || "") + "&libraries=places&language=es&region=NI";
    script.async = true;
    script.defer = true;
    script.onload = () => window.google?.maps ? resolve() : reject(new Error("Google Maps no se inicializó."));
    script.onerror = () => reject(new Error("No se pudo cargar Google Maps. Revisa la API key y sus restricciones."));
    document.head.appendChild(script);
  });
  return window.__oberGoogleMapsPromise;
}

export function OberMap({ pickup, destination, className = "" }: { pickup?: Point | null; destination?: Point | null; className?: string }) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!apiKey) { setError("Google Maps se activa al configurar VITE_GOOGLE_MAPS_API_KEY."); return; }
    loadGoogleMaps().then(() => {
      if (!active || !element.current) return;
      const center = pickup || destination || { lat: 12.1364, lng: -86.2514 };
      if (!map.current) map.current = new window.google.maps.Map(element.current, {
        center, zoom: 14, mapTypeControl: false, streetViewControl: false, fullscreenControl: true,
        clickableIcons: false, gestureHandling: "greedy",
        styles: [{ featureType: "poi", stylers: [{ visibility: "simplified" }] }],
      });
      markers.current.forEach((marker) => marker.setMap(null));
      markers.current = [];
      [pickup, destination].filter(Boolean).forEach((point: any, index) => {
        const marker = new window.google.maps.Marker({
          map: map.current, position: point, title: point.label || (index === 0 ? "Recogida" : "Destino"),
          label: index === 0 ? "A" : "B",
        });
        markers.current.push(marker);
      });
      const points = [pickup, destination].filter(Boolean) as Point[];
      if (points.length > 1) {
        const bounds = new window.google.maps.LatLngBounds();
        points.forEach((point) => bounds.extend(point));
        map.current.fitBounds(bounds, 55);
      } else if (points.length === 1) map.current.setCenter(points[0]);
    }).catch((err) => { if (active) setError(err instanceof Error ? err.message : "Error al cargar Google Maps."); });
    return () => { active = false; };
  }, [pickup?.lat, pickup?.lng, destination?.lat, destination?.lng]);
  return <div className={"ober-map-wrap " + className}>
    <div ref={element} className="ober-map-canvas" aria-label="Mapa de recogida y destino"/>
    {error && <div className="ober-map-overlay"><MapPin size={18}/><span>{error}</span></div>}
  </div>;
}
