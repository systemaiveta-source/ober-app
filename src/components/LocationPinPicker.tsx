import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LocationPinPicker.css";

export type MapPoint = { latitude: number; longitude: number };

type Props = {
  initialCenter?: MapPoint | null;
  onCancel: () => void;
  onConfirm: (point: MapPoint) => void;
};

const DEFAULT_CENTER: MapPoint = { latitude: 12.1364, longitude: -86.2514 };
const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

export function LocationPinPicker({ initialCenter, onCancel, onConfirm }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const [point, setPoint] = useState<MapPoint>(initialCenter ?? DEFAULT_CENTER);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;
    let marker: Marker | null = null;

    async function initialize() {
      try {
        const maplibre = await import("maplibre-gl");
        const worker = await import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url");
        if (cancelled || !containerRef.current) return;

        maplibre.setWorkerUrl(worker.default);
        map = new maplibre.Map({
          container: containerRef.current,
          style: MAP_STYLE,
          center: [point.longitude, point.latitude],
          zoom: 17,
          maxZoom: 20,
          cooperativeGestures: true,
        });
        mapRef.current = map;
        marker = new maplibre.Marker({ color: "#b7e35a", draggable: true })
          .setLngLat([point.longitude, point.latitude])
          .addTo(map);
        markerRef.current = marker;

        const syncPoint = () => {
          if (!marker) return;
          const position = marker.getLngLat();
          setPoint({ latitude: position.lat, longitude: position.lng });
        };
        marker.on("dragend", syncPoint);
        map.on("click", (event) => {
          marker?.setLngLat(event.lngLat);
          syncPoint();
        });
        map.once("load", () => {
          if (!cancelled) setReady(true);
          map?.resize();
        });
        map.on("error", (event) => {
          if (event.error && !cancelled) setError("No se pudo cargar el mapa. Comprueba tu conexión.");
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "No se pudo abrir el mapa.");
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      marker?.remove();
      map?.remove();
      markerRef.current = null;
      mapRef.current = null;
    };
  }, []);

  return (
    <section className="ober-pin-picker" aria-label="Ajustar ubicación exacta">
      <div className="ober-pin-picker-heading">
        <strong>Mueve el pin hasta el punto exacto</strong>
        <span>Toca el mapa o arrastra el marcador.</span>
      </div>
      <div className="ober-pin-picker-map" ref={containerRef}>
        {!ready && <div className="ober-pin-picker-loading">{error || "Cargando mapa…"}</div>}
      </div>
      <p className="ober-pin-picker-coordinates">
        {point.latitude.toFixed(6)}, {point.longitude.toFixed(6)}
      </p>
      {error && ready && <p className="ober-pin-picker-error" role="status">{error}</p>}
      <div className="ober-pin-picker-actions">
        <button type="button" className="ober-pin-picker-cancel" onClick={onCancel}>Cancelar</button>
        <button type="button" className="ober-pin-picker-confirm" disabled={!ready} onClick={() => onConfirm(point)}>
          Confirmar este punto
        </button>
      </div>
    </section>
  );
}
