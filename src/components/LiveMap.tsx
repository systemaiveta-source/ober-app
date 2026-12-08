import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LiveMap.css";

export type MapLocation = {
  label: string;
  latitude: number;
  longitude: number;
};

type Props = {
  origin?: MapLocation | null;
  destination?: MapLocation | null;
};

const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER: [number, number] = [-86.2514, 12.1364];
const ROUTE_SOURCE = "ober-route";

export function LiveMap({ origin = null, destination = null }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [routeStatus, setRouteStatus] = useState("");

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;

    async function initialize() {
      try {
        const maplibre = await import("maplibre-gl");
        const worker = await import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url");
        if (cancelled || !containerRef.current) return;

        maplibre.setWorkerUrl(worker.default);
        map = new maplibre.Map({
          container: containerRef.current,
          style: OPENFREEMAP_STYLE,
          center: DEFAULT_CENTER,
          zoom: 12,
          attributionControl: true,
          cooperativeGestures: true,
        });
        mapRef.current = map;
        map.addControl(new maplibre.NavigationControl({ showCompass: true }), "top-right");
        map.addControl(new maplibre.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          trackUserLocation: true,
          showUserHeading: true,
        }), "top-right");
        map.addControl(new maplibre.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-left");
        map.once("load", () => {
          if (!cancelled) setMapReady(true);
        });
        map.on("error", (event) => {
          if (event.error && !cancelled) setMapError("No se pudo cargar una parte del mapa. Comprueba tu conexión.");
        });
      } catch (error) {
        console.error("OBER map initialization failed", error);
        if (!cancelled) setMapError("El mapa no está disponible en este momento.");
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    const clearRoute = () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if (map.getLayer(ROUTE_SOURCE)) map.removeLayer(ROUTE_SOURCE);
      if (map.getSource(ROUTE_SOURCE)) map.removeSource(ROUTE_SOURCE);
    };

    clearRoute();
    if (!origin || !destination) {
      setRouteStatus("");
      return;
    }

    async function drawRoute() {
      setRouteStatus("Calculando recorrido…");
      try {
        const url = new URL(
          `https://router.project-osrm.org/route/v1/driving/${origin!.longitude},${origin!.latitude};${destination!.longitude},${destination!.latitude}`
        );
        url.searchParams.set("overview", "full");
        url.searchParams.set("geometries", "geojson");
        url.searchParams.set("steps", "false");
        url.searchParams.set("alternatives", "false");
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("Routing service unavailable");
        const data = await response.json();
        const route = data.routes?.[0];
        if (data.code !== "Ok" || !route?.geometry?.coordinates?.length) {
          throw new Error("No route found");
        }
        if (cancelled) return;

        const maplibre = await import("maplibre-gl");
        const geojson = {
          type: "Feature" as const,
          properties: {},
          geometry: route.geometry,
        };
        map.addSource(ROUTE_SOURCE, { type: "geojson", data: geojson });
        map.addLayer({
          id: ROUTE_SOURCE,
          type: "line",
          source: ROUTE_SOURCE,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#b7e35a", "line-width": 5, "line-opacity": 0.92 },
        });
        markersRef.current = [
          new maplibre.Marker({ color: "#b7e35a" }).setLngLat([origin!.longitude, origin!.latitude]).setPopup(new maplibre.Popup().setText(`Origen: ${origin!.label}`)).addTo(map),
          new maplibre.Marker({ color: "#ef8068" }).setLngLat([destination!.longitude, destination!.latitude]).setPopup(new maplibre.Popup().setText(`Destino: ${destination!.label}`)).addTo(map),
        ];
        const bounds = new maplibre.LngLatBounds(
          [origin!.longitude, origin!.latitude],
          [destination!.longitude, destination!.latitude]
        );
        for (const coordinate of route.geometry.coordinates) bounds.extend(coordinate as [number, number]);
        map.fitBounds(bounds, { padding: 64, maxZoom: 15, duration: 800 });
        const distanceKm = (Number(route.distance) / 1000).toFixed(1);
        const minutes = Math.max(1, Math.round(Number(route.duration) / 60));
        setRouteStatus(`${distanceKm} km · ${minutes} min estimados`);
      } catch (error) {
        if (!cancelled) {
          console.error("OBER route preview failed", error);
          setRouteStatus("No se pudo trazar la ruta. Intenta seleccionar nuevamente las direcciones.");
        }
      }
    }

    void drawRoute();
    return () => { cancelled = true; };
  }, [origin, destination, mapReady]);

  return (
    <section className="live-map-shell" aria-label="Mapa interactivo de OBER">
      <div className="live-map-heading">
        <span className="live-map-kicker"><i /> MAPA EN VIVO</span>
        <span className="live-map-provider">OpenStreetMap · OpenFreeMap</span>
      </div>
      <div className="live-map-canvas" ref={containerRef}>
        {!mapReady && <div className="live-map-loading">{mapError || "Cargando mapa mundial…"}</div>}
        <div className="live-map-brand">OBER<span>.</span></div>
        {routeStatus && <div className="live-map-route-status" role="status">{routeStatus}</div>}
      </div>
      <div className="live-map-footer">
        <span><b>{origin && destination ? "Ruta seleccionada" : "Explora tu ciudad"}</b><small>{origin && destination ? "Recorrido trazado con datos de OpenStreetMap." : "Acerca, aleja y usa tu ubicación actual."}</small></span>
        <span className="live-map-free">Sin API key</span>
      </div>
    </section>
  );
}
