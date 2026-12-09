import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LiveMap.css";

export type MapLocation = {
  label: string;
  latitude: number;
  longitude: number;
};

export type MapVehicle = {
  id: string;
  latitude: number;
  longitude: number;
  service_code: "taxi" | "moto_taxi";
  make?: string | null;
  model?: string | null;
  color?: string | null;
  registration_number?: string | null;
  distance_km?: number;
};

type Props = {
  origin?: MapLocation | null;
  destination?: MapLocation | null;
  driver?: MapLocation | null;
  availableDrivers?: MapVehicle[];
  dispatchRadiusKm?: number;
};

type RouteStep = { instruction: string; distance: number; road: string };

function describeManeuver(step: any): string {
  const type = String(step?.maneuver?.type ?? "continue");
  const modifier = String(step?.maneuver?.modifier ?? "");
  const road = String(step?.name ?? "").trim();
  const directions: Record<string, string> = {
    depart: "Inicia el recorrido",
    arrive: "Has llegado a tu destino",
    turn: modifier ? `Gira ${modifier === "slight right" ? "ligeramente a la derecha" : modifier === "sharp right" ? "cerrado a la derecha" : modifier === "right" ? "a la derecha" : modifier === "slight left" ? "ligeramente a la izquierda" : modifier === "sharp left" ? "cerrado a la izquierda" : modifier === "uturn" ? "en U" : "a la izquierda"}` : "Gira",
    continue: "Continúa",
    "new name": "Continúa",
    merge: "Incorpórate",
    fork: modifier.includes("right") ? "Mantente a la derecha en la bifurcación" : "Mantente a la izquierda en la bifurcación",
    "on ramp": "Toma la vía de acceso",
    "off ramp": "Toma la salida",
    roundabout: "Entra en la rotonda",
    rotary: "Continúa por la rotonda",
    "roundabout turn": "Toma la salida indicada de la rotonda",
    notification: "Continúa por la ruta",
  };
  const base = directions[type] ?? "Continúa por la ruta";
  return road ? `${base} por ${road}` : base;
}

const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER: [number, number] = [-86.2514, 12.1364];
const ROUTE_SOURCE = "ober-route";
const AVAILABLE_LOGO = "/over-logo-dark.svg";

function createOberVehicleMarker(maplibre: typeof import("maplibre-gl"), label: string) {
  const element = document.createElement("div");
  element.className = "ober-vehicle-marker";
  element.setAttribute("aria-label", label);
  element.title = label;
  const image = document.createElement("img");
  image.src = AVAILABLE_LOGO;
  image.alt = "Ober";
  image.draggable = false;
  element.appendChild(image);
  return new maplibre.Marker({ element, anchor: "center" });
}

export function LiveMap({ origin = null, destination = null, driver = null, availableDrivers = [], dispatchRadiusKm = 25 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const driverMarkerRef = useRef<Marker | null>(null);
  const availableMarkersRef = useRef<Map<string, Marker>>(new Map());
  const lastLiveRouteRef = useRef<{ latitude: number; longitude: number; target: string } | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [routeStatus, setRouteStatus] = useState("");
  const [routeSteps, setRouteSteps] = useState<RouteStep[]>([]);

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
        console.error("OBER map initialization failed", error);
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
      availableMarkersRef.current.forEach((marker) => marker.remove());
      availableMarkersRef.current.clear();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    const targetKey = destination ? destination.latitude + "," + destination.longitude : "";
    if (driver && origin?.label === "Vehículo en camino" && destination && map.getSource(ROUTE_SOURCE)) {
      const previous = lastLiveRouteRef.current;
      const dLat = (origin.latitude - (previous?.latitude ?? origin.latitude)) * 111;
      const dLon = (origin.longitude - (previous?.longitude ?? origin.longitude)) * 111 * Math.cos(origin.latitude * Math.PI / 180);
      if (previous?.target === targetKey && Math.hypot(dLat, dLon) < 0.2) return;
    }
    const clearRoute = () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if (map.getLayer(ROUTE_SOURCE)) map.removeLayer(ROUTE_SOURCE);
      if (map.getSource(ROUTE_SOURCE)) map.removeSource(ROUTE_SOURCE);
    };

    clearRoute();
    if (!origin) {
      setRouteStatus("");
      setRouteSteps([]);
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
        setRouteSteps([]);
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
        url.searchParams.set("steps", "true");
        url.searchParams.set("alternatives", "false");
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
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
        if (driver && origin?.label === "Vehículo en camino" && destination) {
          lastLiveRouteRef.current = { latitude: origin.latitude, longitude: origin.longitude, target: targetKey };
        }
        const legs = Array.isArray(route.legs) ? route.legs : [];
        const steps = legs.flatMap((leg: any) => Array.isArray(leg.steps) ? leg.steps : []);
        setRouteSteps(steps.map((step: any) => ({
          instruction: describeManeuver(step),
          distance: Number(step.distance) || 0,
          road: String(step.name ?? ""),
        })).filter((step: RouteStep) => step.instruction).slice(0, 30));
      } catch (error) {
        if (!cancelled) {
          console.error("OBER route preview failed", error);
          setRouteStatus("No se pudo calcular la ruta en este momento. Las ubicaciones sí están seleccionadas; inténtalo nuevamente.");
          setRouteSteps([]);
        }
      }
    };

    void drawRoute();
    return () => { cancelled = true; };
  }, [origin?.latitude, origin?.longitude, origin?.label, destination?.latitude, destination?.longitude, destination?.label, mapReady]);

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
        driverMarkerRef.current = createOberVehicleMarker(maplibre, "Tu vehículo asignado")
          .setLngLat([driver.longitude, driver.latitude])
          .setPopup(new maplibre.Popup().setText(driver.label))
          .addTo(map);
      } else {
        driverMarkerRef.current.setLngLat([driver.longitude, driver.latitude]);
      }
    }).catch(() => undefined);
  }, [driver?.latitude, driver?.longitude, driver?.label, mapReady]);


  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    void import("maplibre-gl").then((maplibre) => {
      if (!mapRef.current || mapRef.current !== map) return;
      const nextIds = new Set(availableDrivers.map((vehicle) => vehicle.id));
      availableMarkersRef.current.forEach((marker, id) => {
        if (!nextIds.has(id)) { marker.remove(); availableMarkersRef.current.delete(id); }
      });
      for (const vehicle of availableDrivers) {
        const label = (vehicle.service_code === "moto_taxi" ? "Motocicleta" : "Taxi") + " OBER · " + [vehicle.make, vehicle.model].filter(Boolean).join(" ");
        let marker = availableMarkersRef.current.get(vehicle.id);
        if (!marker) {
          marker = createOberVehicleMarker(maplibre, label)
            .setLngLat([vehicle.longitude, vehicle.latitude])
            .setPopup(new maplibre.Popup({ offset: 22 }).setText(label))
            .addTo(map);
          availableMarkersRef.current.set(vehicle.id, marker);
        } else {
          marker.setLngLat([vehicle.longitude, vehicle.latitude]);
        }
      }
    }).catch(() => undefined);
  }, [availableDrivers, mapReady]);

  return (
    <section className="live-map-shell" aria-label="Mapa interactivo de OBER">
      <div className="live-map-heading">
        <span className="live-map-kicker"><i></i> MAPA EN VIVO</span>
        <span className="live-map-provider">{availableDrivers.length} vehículos disponibles · radio {dispatchRadiusKm} km</span>
      </div>
      <div className="live-map-canvas" ref={containerRef}>
        {!mapReady && <div className="live-map-loading">{mapError || "Cargando mapa de calles…"}</div>}
        <div className="live-map-brand">OBER<span>.</span></div>
        {routeStatus && <div className="live-map-route-status" role="status">{routeStatus}</div>}
      </div>
      {routeSteps.length > 0 && <div className="live-map-directions" aria-label="Indicaciones del recorrido"><div className="live-map-directions-title">Indicaciones del recorrido <span>{routeSteps.length} pasos</span></div><ol>{routeSteps.map((step, index) => <li key={index}><span className="live-map-step-number">{index + 1}</span><span className="live-map-step-copy"><b>{step.instruction}</b><small>{step.distance >= 1000 ? `${(step.distance / 1000).toFixed(1)} km` : `${Math.round(step.distance)} m`}</small></span></li>)}</ol></div>}
      <div className="live-map-footer">
        <span><b>{origin && destination ? "Ruta seleccionada" : "Explora tu ciudad"}</b><small>{origin && destination ? "Recorrido trazado con datos de OpenStreetMap." : "Acerca, aleja y usa tu ubicación actual."}</small></span>
        <span className="live-map-free">Sin API key</span>
      </div>
    </section>
  );
}
