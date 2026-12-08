import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LiveMap.css";

const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER: [number, number] = [-86.2514, 12.1364];

export function LiveMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");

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
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <section className="live-map-shell" aria-label="Mapa interactivo de OBER">
      <div className="live-map-heading">
        <span className="live-map-kicker"><i /> MAPA EN VIVO</span>
        <span className="live-map-provider">OpenStreetMap · OpenFreeMap</span>
      </div>
      <div className="live-map-canvas" ref={containerRef}>
        {!mapReady && <div className="live-map-loading">{mapError || "Cargando mapa mundial…"}</div>}
        <div className="live-map-brand">OBER<span>.</span></div>
      </div>
      <div className="live-map-footer">
        <span><b>Explora tu ciudad</b><small>Acerca, aleja y usa tu ubicación actual.</small></span>
        <span className="live-map-free">Sin API key</span>
      </div>
    </section>
  );
}
