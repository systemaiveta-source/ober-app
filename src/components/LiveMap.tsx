import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker, MapOptions } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./LiveMap.css";

export type MapLocation = {
  label: string;
  latitude: number;
  longitude: number;
  id?: string;
  vehicleType?: string;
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

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function createOberVehicleMarker(vehicleType?: string): HTMLDivElement {
  const type = (vehicleType ?? "taxi").toLowerCase();
  const label = type === "moto_taxi" || type === "moto" ? "MOTO" : type === "delivery" ? "DELIVERY" : type === "package" ? "ENVÍOS" : "TAXI";
  const element = document.createElement("div");
  element.className = `ober-vehicle-marker ober-vehicle-marker-${label.toLowerCase()}`;
  const logo = document.createElement("img");
  logo.src = "/favicon.svg";
  logo.alt = "Símbolo oficial de Ober";
  logo.width = 30;
  logo.height = 30;
  logo.draggable = false;
  const badge = document.createElement("span");
  badge.textContent = label;
  element.append(logo, badge);
  return element;
}

function bearingBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const degrees = (value: number) => (value * 180 / Math.PI + 360) % 360;
  const dLon = radians(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(radians(lat2));
  const x = Math.cos(radians(lat1)) * Math.sin(radians(lat2)) - Math.sin(radians(lat1)) * Math.cos(radians(lat2)) * Math.cos(dLon);
  return degrees(Math.atan2(y, x));
}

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
  const routeProgressRef = useRef(0);
  const routeMetricsRef = useRef<{ coordinates: [number, number][]; cumulativeMeters: number[]; totalMeters: number; totalSeconds: number } | null>(null);
  const lastCameraFixRef = useRef<{ longitude: number; latitude: number; at: number } | null>(null);

  // Android may pause the map renderer and geolocation while an external
  // navigation app is foregrounded. Restore the existing map on return;
  // do not destroy/recreate it or reload the Ober route.
  useEffect(() => {
    const restoreMap = () => {
      if (document.visibilityState !== "visible") return;
      const map = mapRef.current;
      if (map) {
        window.requestAnimationFrame(() => {
          try { map.resize(); } catch { /* Map can still be initializing. */ }
        });
      }
    };
    document.addEventListener("visibilitychange", restoreMap);
    window.addEventListener("focus", restoreMap);
    window.addEventListener("pageshow", restoreMap);
    window.addEventListener("online", restoreMap);
    return () => {
      document.removeEventListener("visibilitychange", restoreMap);
      window.removeEventListener("focus", restoreMap);
      window.removeEventListener("pageshow", restoreMap);
      window.removeEventListener("online", restoreMap);
    };
  }, []);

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
          // Use a conventional street-navigation map, never a globe projection.
          projection: { type: "mercator" },
          center: DEFAULT_CENTER,
          zoom: 15,
          pitch: 0,
          bearing: 0,
          maxPitch: 0,
          cooperativeGestures: true,
          attributionControl: false,
        } as MapOptions);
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
        console.error("Ober: error al iniciar el mapa", error);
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
    const startMapLocationWatch = () => {
      if (cancelled || document.visibilityState !== "visible" || watchId !== null) return;
      watchId = navigator.geolocation.watchPosition(async (position) => {
      if (cancelled || !mapRef.current || mapRef.current !== map) return;
      const { latitude, longitude, heading, accuracy, speed } = position.coords;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (Number.isFinite(accuracy) && accuracy > 65)) return;
      const now = Date.now();
      const previous = lastCameraFixRef.current;
      if (previous) {
        const moved = haversineMeters(previous.latitude, previous.longitude, latitude, longitude);
        const elapsedSeconds = Math.max(1, (now - previous.at) / 1000);
        const reportedSpeed = Number.isFinite(speed) && speed !== null ? speed : moved / elapsedSeconds;
        if (moved < 4 || (elapsedSeconds < 2 && moved / elapsedSeconds > 45) || reportedSpeed > 55) return;
      }
      lastCameraFixRef.current = { latitude, longitude, at: now };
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
        zoom: Math.max(map.getZoom(), 17),
        pitch: 0,
        bearing: typeof heading === "number" && Number.isFinite(heading) && heading >= 0 ? heading : map.getBearing(),
        duration: firstFix ? 900 : 1000,
        essential: true,
      });
      firstFix = false;
    }, (error) => {
      if (!cancelled) setMapError(error.code === error.PERMISSION_DENIED
        ? "Permite el acceso a tu ubicación para activar la navegación en vivo."
        : "No se pudo actualizar tu ubicación. Comprueba que el GPS esté activo.");
      }, (error) => {
        if (!cancelled) setMapError(error.code === error.PERMISSION_DENIED
          ? "Permite el acceso a tu ubicación para activar la navegación en vivo."
          : "No se pudo actualizar tu ubicación. Comprueba que el GPS esté activo.");
      }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    };
    startMapLocationWatch();
    const refreshMapLocation = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      startMapLocationWatch();
      navigator.geolocation.getCurrentPosition((position) => {
        if (cancelled || !mapRef.current || mapRef.current !== map) return;
        const { latitude, longitude } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        map.resize();
        map.easeTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 17), duration: 500, essential: true });
      }, () => undefined, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    };
    const onMapVisibility = () => { if (document.visibilityState === "visible") refreshMapLocation(); };
    document.addEventListener("visibilitychange", onMapVisibility);
    window.addEventListener("focus", refreshMapLocation);
    window.addEventListener("pageshow", refreshMapLocation);
    window.addEventListener("online", refreshMapLocation);
    return () => {
      cancelled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      document.removeEventListener("visibilitychange", onMapVisibility);
      window.removeEventListener("focus", refreshMapLocation);
      window.removeEventListener("pageshow", refreshMapLocation);
      window.removeEventListener("online", refreshMapLocation);
      marker?.remove();
      if (userMarkerRef.current === marker) userMarkerRef.current = null;
    };
  }, [autoTrack, driver?.id, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    const clearRoute = () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if (map.getLayer(ROUTE_SOURCE)) map.removeLayer(ROUTE_SOURCE);
      if (map.getSource(ROUTE_SOURCE)) map.removeSource(ROUTE_SOURCE);
      routeMetricsRef.current = null;
      routeProgressRef.current = 0;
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
        map.flyTo({ center: [origin.longitude, origin.latitude], zoom: 15, pitch: 0, duration: 900 });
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
        const coordinates = route.geometry.coordinates as [number, number][];
        const cumulativeMeters = [0];
        for (let index = 1; index < coordinates.length; index += 1) {
          cumulativeMeters.push(cumulativeMeters[index - 1]! + haversineMeters(coordinates[index - 1]![1], coordinates[index - 1]![0], coordinates[index]![1], coordinates[index]![0]));
        }
        const totalMeters = cumulativeMeters[cumulativeMeters.length - 1] || Number(route.distance) || 0;
        routeMetricsRef.current = { coordinates, cumulativeMeters, totalMeters, totalSeconds: Number(route.duration) || 0 };
        routeProgressRef.current = 0;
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
        const activeDriverPosition = driverMarkerRef.current?.getLngLat();
        if (activeDriverPosition) {
          map.easeTo({ center: [activeDriverPosition.lng, activeDriverPosition.lat], zoom: 16, pitch: 0, duration: 900, essential: true });
        } else {
          map.fitBounds(bounds, { padding: 64, maxZoom: 15, duration: 800 });
        }
        const distanceKm = (totalMeters / 1000).toFixed(1);
        const minutes = Math.max(1, Math.round((Number(route.duration) || 0) / 60));
        setRouteStatus(`${distanceKm} km · ${minutes} min estimados`);
      } catch (error) {
        if (!cancelled) {
          console.error("Ober: error al mostrar la ruta", error);
          setRouteStatus("No se pudo calcular la ruta en este momento. Las ubicaciones sí están seleccionadas; inténtalo nuevamente.");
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
        const element = createOberVehicleMarker(driver.vehicleType);
        driverMarkerRef.current = new maplibre.Marker({ element, anchor: "center" })
          .setLngLat([driver.longitude, driver.latitude])
          .setPopup(new maplibre.Popup({ offset: 24 }).setText(driver.label))
          .addTo(map);
      } else {
        driverMarkerRef.current.setLngLat([driver.longitude, driver.latitude]);
      }
      if (destination) {
        const metrics = routeMetricsRef.current;
        if (metrics && metrics.coordinates.length > 1) {
          let nearestIndex = 0;
          let nearestMeters = Number.POSITIVE_INFINITY;
          for (let index = 0; index < metrics.coordinates.length; index += 1) {
            const point = metrics.coordinates[index]; if (!point) continue;
            const distance = haversineMeters(driver.latitude, driver.longitude, point[1], point[0]);
            if (distance < nearestMeters) { nearestMeters = distance; nearestIndex = index; }
          }
          const projectedProgress = metrics.cumulativeMeters[nearestIndex] ?? 0;
          routeProgressRef.current = Math.max(routeProgressRef.current, projectedProgress);
          const remainingMeters = Math.max(0, metrics.totalMeters - routeProgressRef.current);
          const remainingSeconds = metrics.totalMeters > 0 ? metrics.totalSeconds * remainingMeters / metrics.totalMeters : 0;
          setRouteStatus(`${(remainingMeters / 1000).toFixed(1)} km restantes · ${Math.max(1, Math.round(remainingSeconds / 60))} min`);
        }
        const previous = lastCameraFixRef.current;
        const moved = previous ? haversineMeters(previous.latitude, previous.longitude, driver.latitude, driver.longitude) : Number.POSITIVE_INFINITY;
        if (!autoTrack && (moved >= 5 || !previous)) {
          const bearing = previous
            ? bearingBetween(previous.latitude, previous.longitude, driver.latitude, driver.longitude)
            : map.getBearing();
          lastCameraFixRef.current = { latitude: driver.latitude, longitude: driver.longitude, at: Date.now() };
          map.easeTo({ center: [driver.longitude, driver.latitude], zoom: Math.max(map.getZoom(), 16), pitch: 0, bearing, duration: 1100, essential: true });
        }
      }
    }).catch(() => undefined);
  }, [driver?.latitude, driver?.longitude, driver?.label, destination?.latitude, destination?.longitude, autoTrack, mapReady]);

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
        const element = createOberVehicleMarker(item.vehicleType);
        const marker = new maplibre.Marker({ element, anchor: "center" })
          .setLngLat([item.longitude, item.latitude])
          .setPopup(new maplibre.Popup({ offset: 24 }).setText(item.label || "Vehículo conectado de Ober"))
          .addTo(map);
        onlineDriverMarkersRef.current.set(id, marker);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [onlineDrivers, driver?.id, mapReady]);

  return (
    <section className="live-map-shell" aria-label="Mapa interactivo de Ober">
      <div className="live-map-heading">
        <span className="live-map-kicker"><i></i> MAPA DE NAVEGACIÓN · {onlineDrivers.length} CONECTADOS</span>
      </div>
      <div className="live-map-canvas" ref={containerRef}>
        {!mapReady && <div className="live-map-loading">{mapError || "Cargando mapa de calles…"}</div>}
        <div className="live-map-brand"><img src="/favicon.svg" alt="" /> ber</div>
        <div className="live-map-attribution" aria-label="Atribución del mapa">© OpenMapTiles · © OpenStreetMap contributors</div>
        {routeStatus && <div className="live-map-route-status" role="status">{routeStatus}</div>}
      </div>
    </section>
  );
}
