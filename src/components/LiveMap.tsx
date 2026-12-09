import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LiveMap.css";

export type MapLocation = {
  label: string;
  latitude: number;
  longitude: number;
  id?: string;
};

type Props = {
  origin?: MapLocation | null;
  destination?: MapLocation | null;
  driver?: MapLocation | null;
  onlineDrivers?: MapLocation[];
  autoTrack?: boolean;
};

const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER: [number, number] = [-86.2514, 12.1364];
const ROUTE_SOURCE = "ober-route";

export function LiveMap({ origin = null, destination = null, driver = null, onlineDrivers = [], autoTrack = false }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const driverMarkerRef = useRef<Marker | null>(null);
  const onlineDriverMarkersRef = useRef<Map<string, Marker>>(new Map());
  const userMarkerRef = useRef<Marker | null>(null);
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
          zoom: 13,
          cooperativeGestures: true,
        });
        mapRef.current = map;
        map.addControl(new maplibre.NavigationControl({ showCompass: true }), "top-right");
        map.addControl(new maplibre.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          trackUserLocation: true,
        }), "top-right");
        map.addControl(new maplibre.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-left");
        map.once("load", () => {
          if (!cancelled) setMapReady(true);
        });
        map.on("error", (event) => {
          if (event.error && !cancelled) setMapError("No se pudo cargar una parte del mapa. Comprueba tu conexión.");
        });
      } catch (error) {
        console.error("OBER: error al iniciar el mapa", error);
        if (!cancelled) setMapError("El mapa no está disponible en este momento.");
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      onlineDriverMarkersRef.current.forEach((marker) => marker.remove());
      onlineDriverMarkersRef.current.clear();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!autoTrack || !mapReady || !mapRef.current || !("geolocation" in navigator)) return;
    const map = mapRef.current;
    let cancelled = false;
    let marker: Marker | null = null;
    let maplibreModule: typeof import("maplibre-gl") | null = null;
    let firstFix = true;
    let watchId: number | null = null;
    void import("maplibre-gl").then((module) => {
      if (!cancelled) maplibreModule = module;
    }).catch(() => undefined);
    watchId = navigator.geolocation.watchPosition(async (position) => {
      if (cancelled || !mapRef.current || mapRef.current !== map) return;
      const { latitude, longitude, heading } = position.coords;
      const module = maplibreModule ?? await import("maplibre-gl");
      if (cancelled) return;
      if (!marker) {
        marker = new module.Marker({ color: "#4da3ff" })
          .setLngLat([longitude, latitude])
          .setPopup(new module.Popup().setText("Tu ubicación actual"))
          .addTo(map);
        userMarkerRef.current = marker;
      } else {
        marker.setLngLat([longitude, latitude]);
      }
      map.easeTo({
        center: [longitude, latitude],
        zoom: Math.max(map.getZoom(), 15),
        bearing: typeof heading === "number" && Number.isFinite(heading) ? heading : map.getBearing(),
        duration: firstFix ? 700 : 450,
        essential: true,
      });
      firstFix = false;
    }, (error) => {
      if (!cancelled) setMapError(error.code === error.PERMISSION_DENIED
        ? "Permite el acceso a tu ubicación para activar la navegación en vivo."
        : "No se pudo actualizar tu ubicación. Comprueba que el GPS esté activo.");
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 });
    return () => {
      cancelled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      marker?.remove();
      if (userMarkerRef.current === marker) userMarkerRef.current = null;
    };
  }, [autoTrack, mapReady]);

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
    if (!origin) {
      setRouteStatus("");
      return;
    }

    if (!destination) {
      void import("maplibre-gl").then((maplibre) => {
        if (cancelled) return;
        const pickupMarker = new maplibre.Marker({ color: "#b7e35a" })
          .setLngLat([origin.longitude, origin.latitude])
          .setPopup(new maplibre.Popup().setText("Punto de recogida: " + origin.label))
          .addTo(map);
        markersRef.current = [pickupMarker];
        map.flyTo({ center: [origin.longitude, origin.latitude], zoom: 15, duration: 900 });
        setRouteStatus("Ubicación de recogida detectada");
      }).catch(() => setRouteStatus("Ubicación detectada; no se pudo mostrar el marcador."));
      return () => { cancelled = true; markersRef.current.forEach((marker) => marker.remove()); markersRef.current = []; };
    }

    const drawRoute = async (): Promise<void> => {
      setRouteStatus("Calculando recorrido…");
      try {
        const url = new URL(
          `https://router.project-osrm.org/route/v1/driving/${origin!.longitude},${origin!.latitude};${destination!.longitude},${destination!.latitude}`
        );
        url.searchParams.set("overview", "full");
        url.searchParams.set("geometries", "geojson");
        url.searchParams.set("steps", "false");
        url.searchParams.set("alternatives", "false");
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error("El servicio de rutas no está disponible.");
        const data = await response.json();
        const route = data.routes?.[0];
        if (data.code !== "Ok" || !route?.geometry?.coordinates?.length) {
          throw new Error("No se encontró una ruta.");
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
          console.error("OBER: error al mostrar la ruta", error);
          setRouteStatus("No se pudo calcular la ruta en este momento. Las ubicaciones sí están seleccionadas; inténtalo nuevamente.");
        }
      }
    };

    void drawRoute();
    return () => { cancelled = true; };
  }, [origin, destination, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!driver) {
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      return;
    }
    void import("maplibre-gl").then((maplibre) => {
      if (!mapRef.current || mapRef.current !== map) return;
      if (!driverMarkerRef.current) {
        const element = document.createElement("div");
        element.style.width = "66px";
        element.style.height = "36px";
        element.style.display = "grid";
        element.style.placeItems = "center";
        element.style.borderRadius = "18px";
        element.style.background = "#111a12";
        element.style.border = "3px solid #d9ff54";
        element.style.boxShadow = "0 3px 12px #0009";
        const logo = document.createElement("img");
        logo.src = "/over-logo-dark.svg";
        logo.alt = "OBER";
        logo.width = 58;
        logo.height = 22;
        logo.style.width = "58px";
        logo.style.height = "22px";
        logo.style.objectFit = "contain";
        element.appendChild(logo);
        driverMarkerRef.current = new maplibre.Marker({ element, anchor: "center" })
          .setLngLat([driver.longitude, driver.latitude])
          .setPopup(new maplibre.Popup({ offset: 24 }).setText(driver.label))
          .addTo(map);
      } else {
        driverMarkerRef.current.setLngLat([driver.longitude, driver.latitude]);
      }
    }).catch(() => undefined);
  }, [driver?.latitude, driver?.longitude, driver?.label, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    void import("maplibre-gl").then((maplibre) => {
      if (cancelled || mapRef.current !== map) return;
      const visibleDrivers = onlineDrivers.filter((item) => !driver?.id || item.id !== driver.id);
      const current = new Set(visibleDrivers.map((item) => item.id ?? `${item.latitude}:${item.longitude}`));
      onlineDriverMarkersRef.current.forEach((marker, id) => {
        if (!current.has(id)) {
          marker.remove();
          onlineDriverMarkersRef.current.delete(id);
        }
      });
      for (const item of visibleDrivers) {
        const id = item.id ?? `${item.latitude}:${item.longitude}`;
        const existing = onlineDriverMarkersRef.current.get(id);
        if (existing) {
          existing.setLngLat([item.longitude, item.latitude]);
          continue;
        }
        const element = document.createElement("div");
        element.className = "ober-online-driver-marker";
        element.style.width = "66px";
        element.style.height = "36px";
        element.style.display = "grid";
        element.style.placeItems = "center";
        element.style.borderRadius = "18px";
        element.style.background = "#111a12";
        element.style.border = "3px solid #d9ff54";
        element.style.boxShadow = "0 3px 12px #0009";
        element.style.overflow = "hidden";
        const logo = document.createElement("img");
        logo.src = "/over-logo-dark.svg";
        logo.alt = "OBER";
        logo.width = 58;
        logo.height = 22;
        logo.style.width = "58px";
        logo.style.height = "22px";
        logo.style.objectFit = "contain";
        element.appendChild(logo);
        const marker = new maplibre.Marker({ element, anchor: "center" })
          .setLngLat([item.longitude, item.latitude])
          .setPopup(new maplibre.Popup({ offset: 24 }).setText(item.label || "Vehículo conectado de OBER"))
          .addTo(map);
        onlineDriverMarkersRef.current.set(id, marker);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [onlineDrivers, driver?.id, mapReady]);

  return (
    <section className="live-map-shell" aria-label="Mapa interactivo de OBER">
      <div className="live-map-heading">
        <span className="live-map-kicker"><i></i> MAPA EN VIVO · {onlineDrivers.length} CONECTADOS</span>
        <span className="live-map-provider">OpenStreetMap · OpenFreeMap</span>
      </div>
      <div className="live-map-canvas" ref={containerRef}>
        {!mapReady && <div className="live-map-loading">{mapError || "Cargando mapa de calles…"}</div>}
        <div className="live-map-brand">OVER<span>.</span></div>
        {routeStatus && <div className="live-map-route-status" role="status">{routeStatus}</div>}
      </div>
    </section>
  );
}
