import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { loadGoogleMaps } from "@/lib/google-maps";

type Point = { lat: number; lng: number; label?: string };
export function OberMap({ pickup, destination, driver, className = "" }: { pickup?: Point | null; destination?: Point | null; driver?: Point | null; className?: string }) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const framed = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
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
      [pickup, destination, driver].forEach((point, index) => {
        if (!point) return;
        const marker = new window.google.maps.Marker({
          map: map.current, position: point, title: point.label || (index === 0 ? "Recogida" : "Destino"),
          label: ["A", "B", "C"][index],
        });
        markers.current.push(marker);
      });
      const points = [pickup, destination, driver].filter(Boolean) as Point[];
      if (framed.current) return;
      framed.current = points.length > 0;
      if (points.length > 1) {
        const bounds = new window.google.maps.LatLngBounds();
        points.forEach((point) => bounds.extend(point));
        map.current.fitBounds(bounds, 55);
      } else if (points.length === 1) map.current.setCenter(points[0]);
    }).catch((err) => { if (active) setError(err instanceof Error ? err.message : "Error al cargar Google Maps."); });
    return () => { active = false; };
  }, [pickup?.lat, pickup?.lng, destination?.lat, destination?.lng, driver?.lat, driver?.lng]);
  return <div className={"ober-map-wrap " + className}>
    <div ref={element} className="ober-map-canvas" aria-label="Mapa de recogida, destino y chofer"/>
    {error && <div className="ober-map-overlay"><MapPin size={18}/><span>{error}</span></div>}
  </div>;
}
