import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { supabaseConfig, type OberSession } from "../lib/auth";
import "./GlobalFleetMonitor.css";

type Driver = { user_id: string; country_code: string; city_id: string | null; availability_status: string; onboarding_status: string; archived_at?: string | null };
type Location = { driver_user_id: string; latitude: number; longitude: number; heading_degrees: number | null; speed_mps: number | null; recorded_at: string; ride_id: string | null };
type Ride = { id: string; driver_user_id: string; customer_user_id: string; vehicle_id: string | null; service_code: string; passenger_count: number; country_code: string; city_id: string | null; status: string; pickup_label: string; pickup_latitude: number | null; pickup_longitude: number | null; destination_label: string; destination_latitude: number | null; destination_longitude: number | null; requested_at: string; accepted_at: string | null };
type Country = { code: string; name: string; is_enabled: boolean };
type City = { id: string; name: string; country_code: string; is_enabled: boolean };
type Vehicle = { id: string; driver_user_id: string; service_code: string; vehicle_type: string; make: string | null; model: string | null; model_year: number | null; color: string | null; registration_country: string | null; registration_number: string | null; is_active: boolean; verification_status: string };
type DriverApplication = { user_id: string; legal_name: string | null; submitted_at: string };
type UserProfile = { id: string; display_name: string | null; phone_e164: string | null; country_code: string | null; created_at: string | null };
type FleetPerson = { user_id: string; email: string | null; display_name: string | null; phone_e164: string | null; username: string | null; country_code: string | null; created_at: string | null };
type FleetDetail = { driver: FleetPerson | null; vehicle: Vehicle | null; ride: Ride | null; passenger: FleetPerson | null };
type HistoryPoint = { latitude: number; longitude: number; recorded_at: string; ride_id: string | null };

type NavigationInfo = { distance: string; duration: string; instruction: string; targetLabel: string; phase: string; };
const formatMeters = (meters: number) => meters >= 1000 ? (meters / 1000).toFixed(1) + " km" : Math.round(meters) + " m";
const maneuverLabel = (step: any) => {
  const type = step?.maneuver?.type;
  const modifier = step?.maneuver?.modifier;
  if (type === "arrive") return "Has llegado al destino";
  if (type === "depart") return "Continúa por la vía";
  if (type === "roundabout" || type === "rotary") return "Entra en la rotonda";
  const direction: Record<string, string> = { left: "a la izquierda", "slight left": "ligeramente a la izquierda", "sharp left": "cerrado a la izquierda", right: "a la derecha", "slight right": "ligeramente a la derecha", "sharp right": "cerrado a la derecha", straight: "de frente", uturn: "haz un retorno" };
  if (type === "turn" || type === "end of road" || type === "fork" || type === "merge" || type === "on ramp" || type === "off ramp") return "Gira " + (direction[modifier] || "siguiendo la vía");
  if (type === "new name" || type === "continue") return "Continúa por la vía";
  return "Sigue la ruta indicada";
};

const labelStatus: Record<string, string> = { available: "Disponible", on_trip: "En viaje", offline: "Desconectado", accepted: "Aceptado", driver_arriving: "En camino al origen", in_progress: "En servicio" };
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("es-NI", { dateStyle: "medium", timeStyle: "medium" }) : "—";
const ageSeconds = (value: string) => Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
const fresh = (value: string) => ageSeconds(value) <= 90;

export function GlobalFleetMonitor({ session }: { session: OberSession }) {
  const mapNode = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef<Map<string, Marker>>(new Map());
  const routeRef = useRef<string[]>([]);
  const targetMarkerRef = useRef<Marker | null>(null);
  const currentLocationRef = useRef<Location | null>(null);
  const selectedRideRef = useRef<Ride | null>(null);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [rides, setRides] = useState<Ride[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [driverApplications, setDriverApplications] = useState<DriverApplication[]>([]);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [fleetDetail, setFleetDetail] = useState<FleetDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [driverSearch, setDriverSearch] = useState("");
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [navigationInfo, setNavigationInfo] = useState<NavigationInfo | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [countryFilter, setCountryFilter] = useState("ALL");
  const [cityFilter, setCityFilter] = useState("ALL");
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState<Date | null>(null);
  const [follow, setFollow] = useState(true);
  const [mapReady, setMapReady] = useState(false);

  const api = useCallback(async (path: string, range?: string) => {
    const { url, key } = supabaseConfig();
    const response = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, Accept: "application/json", ...(range ? { Range: range } : {}) },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Error ${response.status} al consultar el centro de monitoreo.`);
    return response.json();
  }, [session.access_token]);

  const apiAll = useCallback(async (path: string) => {
    const all: any[] = [];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const page = await api(path, `${offset}-${offset + 999}`);
      all.push(...page);
      if (page.length < 1000) break;
    }
    return all;
  }, [api]);

  const refresh = useCallback(async () => {
    try {
      const [d, l, r, c, ci, v, apps, p] = await Promise.all([
        apiAll("driver_profiles?select=user_id,country_code,city_id,availability_status,onboarding_status,archived_at&onboarding_status=eq.approved&archived_at=is.null"),
        apiAll("driver_live_locations?select=driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id&order=recorded_at.desc"),
        apiAll("ride_requests?select=id,driver_user_id,customer_user_id,vehicle_id,service_code,passenger_count,country_code,city_id,status,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,requested_at,accepted_at&status=in.(accepted,driver_arriving,in_progress)&limit=3000"),
        apiAll("countries?select=code,name,is_enabled&is_enabled=eq.true&order=name.asc"),
        apiAll("cities?select=id,name,country_code,is_enabled&is_enabled=eq.true&order=name.asc"),
        apiAll("driver_vehicles?select=id,driver_user_id,service_code,vehicle_type,make,model,model_year,color,registration_country,registration_number,is_active,verification_status&verification_status=eq.approved&is_active=eq.true"),
        apiAll("driver_applications?select=user_id,legal_name,submitted_at&order=submitted_at.desc"),
        apiAll("profiles?select=id,display_name,phone_e164,country_code,created_at"),
      ]);
      setDrivers(d); setLocations(l); setRides(r); setCountries(c); setCities(ci); setVehicles(v); setDriverApplications(apps); setProfiles(p);
      setUpdated(new Date()); setError(""); setLoading(false);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar el monitoreo."); setLoading(false); }
  }, [apiAll]);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 5000); return () => window.clearInterval(timer); }, [refresh]);

  const enabledCodes = useMemo(() => new Set(countries.map(c => c.code.trim())), [countries]);
  const countryByCode = useMemo(() => new Map(countries.map(c => [c.code.trim(), c.name])), [countries]);
  const cityById = useMemo(() => new Map(cities.map(c => [c.id, c.name])), [cities]);
  const driverById = useMemo(() => new Map(drivers.map(d => [d.user_id, d])), [drivers]);
  const locationById = useMemo(() => new Map(locations.map(l => [l.driver_user_id, l])), [locations]);
  const rideByDriver = useMemo(() => new Map(rides.map(r => [r.driver_user_id, r])), [rides]);
  const vehicleByDriver = useMemo(() => new Map(vehicles.map(v => [v.driver_user_id, v])), [vehicles]);
  const profileById = useMemo(() => new Map(profiles.map(p => [p.id, p])), [profiles]);
  const applicationByDriver = useMemo(() => { const map = new Map<string, DriverApplication>(); for (const app of driverApplications) if (!map.has(app.user_id)) map.set(app.user_id, app); return map; }, [driverApplications]);
  const driverDisplayName = useCallback((id: string) => applicationByDriver.get(id)?.legal_name?.trim() || profileById.get(id)?.display_name?.trim() || "Chofer " + id.slice(0, 8), [applicationByDriver, profileById]);
  const monitored = useMemo(() => locations.filter(l => {
    const d = driverById.get(l.driver_user_id);
    return !!d && enabledCodes.has(d.country_code.trim()) && ageSeconds(l.recorded_at) < 86400 &&
      (countryFilter === "ALL" || d.country_code.trim() === countryFilter) &&
      (cityFilter === "ALL" || d.city_id === cityFilter);
  }), [locations, driverById, enabledCodes, countryFilter, cityFilter]);
  const onlineCount = monitored.filter(l => fresh(l.recorded_at)).length;
  const activeCount = monitored.filter(l => !!rideByDriver.get(l.driver_user_id)).length;
  const countriesWithVehicles = new Set(monitored.map(l => driverById.get(l.driver_user_id)?.country_code.trim()).filter(Boolean)).size;
  const searchedVehicles = useMemo(() => { const term = driverSearch.trim().toLocaleLowerCase("es"); if (!term) return monitored; return monitored.filter(loc => { const vehicle = vehicleByDriver.get(loc.driver_user_id); const profile = profileById.get(loc.driver_user_id); const haystack = [driverDisplayName(loc.driver_user_id), loc.driver_user_id, profile?.phone_e164, vehicle?.make, vehicle?.model, vehicle?.registration_number, vehicle?.color, vehicle?.vehicle_type].filter(Boolean).join(" ").toLocaleLowerCase("es"); return haystack.includes(term); }); }, [monitored, driverSearch, vehicleByDriver, profileById, driverDisplayName]);
  const currentLocation = selected ? locationById.get(selected) : null;
  const selectedDriver = selected ? driverById.get(selected) : null;
  const selectedRide = selected ? rideByDriver.get(selected) : null;
  const selectedVehicle = selected ? vehicleByDriver.get(selected) : null;
  currentLocationRef.current = currentLocation ?? null;
  selectedRideRef.current = selectedRide ?? null;

  useEffect(() => {
    if (!mapNode.current || mapRef.current) return;
    const map = new maplibregl.Map({ container: mapNode.current, style: "https://tiles.openfreemap.org/styles/liberty", center: [0, 18], zoom: 1.35, attributionControl: false });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");
    mapRef.current = map;
    map.once("load", () => { map.setProjection({ type: "mercator" }); setMapReady(true); });
    return () => { markers.current.forEach(m => m.remove()); markers.current.clear(); map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const visible = new Set(monitored.map(l => l.driver_user_id));
    markers.current.forEach((marker, id) => { if (!visible.has(id)) { marker.remove(); markers.current.delete(id); } });
    monitored.forEach(loc => {
      const d = driverById.get(loc.driver_user_id)!;
      const vehicle = vehicleByDriver.get(loc.driver_user_id);
      const el = document.createElement("button");
      el.type = "button"; el.className = "gfm-vehicle-pin" + (selected === loc.driver_user_id ? " is-selected" : "");
      el.title = `${countryByCode.get(d.country_code.trim()) || d.country_code} · ${labelStatus[d.availability_status] || d.availability_status}`;
      el.innerHTML = vehicle?.vehicle_type === "moto_taxi" ? "🏍" : vehicle?.vehicle_type === "delivery" ? "▣" : "🚕";
      el.onclick = () => setSelected(loc.driver_user_id);
      const existing = markers.current.get(loc.driver_user_id);
      if (existing) { existing.setLngLat([Number(loc.longitude), Number(loc.latitude)]); existing.getElement().className = el.className; existing.getElement().innerHTML = el.innerHTML; }
      else markers.current.set(loc.driver_user_id, new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([Number(loc.longitude), Number(loc.latitude)]).addTo(map));
    });
  }, [monitored, selected, driverById, vehicleByDriver, countryByCode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || selected) return;
    if (countryFilter === "ALL" && cityFilter === "ALL") {
      map.flyTo({ center: [0, 18], zoom: 1.35, duration: 700 });
      return;
    }
    const points = monitored;
    if (!points.length) return;
    const latitude = points.reduce((sum, point) => sum + Number(point.latitude), 0) / points.length;
    const longitude = points.reduce((sum, point) => sum + Number(point.longitude), 0) / points.length;
    map.flyTo({ center: [longitude, latitude], zoom: cityFilter !== "ALL" ? 12 : 5, duration: 850 });
  }, [countryFilter, cityFilter, monitored, mapReady, selected]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selected || !currentLocation || !mapReady) return;
    if (follow) map.easeTo({
      center: [Number(currentLocation.longitude), Number(currentLocation.latitude)],
      zoom: Math.max(map.getZoom(), 16),
      pitch: 48,
      bearing: currentLocation.heading_degrees == null ? map.getBearing() : Number(currentLocation.heading_degrees),
      duration: 700,
    });
  }, [selected, currentLocation?.latitude, currentLocation?.longitude, currentLocation?.heading_degrees, follow, mapReady]);

  useEffect(() => {
    if (!selected) { setFleetDetail(null); setDetailError(""); return; }
    let cancelled = false;
    let timer: number | undefined;
    const loadDetails = async () => {
      try {
        const { url, key } = supabaseConfig();
        const response = await fetch(url + "/functions/v1/admin-fleet-monitor-details?driver_user_id=" + encodeURIComponent(selected), {
          headers: { apikey: key, Authorization: "Bearer " + session.access_token, Accept: "application/json" },
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error || "No se pudo consultar la ficha privada del vehículo.");
        if (!cancelled) { setFleetDetail(payload as FleetDetail); setDetailError(""); }
      } catch (error) {
        if (!cancelled) setDetailError(error instanceof Error ? error.message : "No se pudo actualizar la ficha privada.");
      }
    };
    void loadDetails();
    timer = window.setInterval(() => void loadDetails(), 5000);
    return () => { cancelled = true; if (timer !== undefined) window.clearInterval(timer); };
  }, [selected, session.access_token]);

  useEffect(() => {
    let cancelled = false;
    const loadHistory = async () => {
      if (!selected) { setHistory([]); return; }
      try {
        const start = new Date(`${day}T00:00:00`).toISOString();
        const end = new Date(new Date(start).getTime() + 86400000).toISOString();
        const points = await apiAll(`driver_route_history?select=latitude,longitude,recorded_at,ride_id&driver_user_id=eq.${selected}&recorded_at=gte.${start}&recorded_at=lt.${end}&order=recorded_at.asc`);
        if (!cancelled) setHistory(points);
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar el historial."); }
    };
    void loadHistory();
    return () => { cancelled = true; };
  }, [selected, day, apiAll]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.isStyleLoaded()) return;
    const sourceId = "gfm-navigation-route";
    let activeController: AbortController | null = null;
    const clearNavigation = () => {
      if (map.getLayer(sourceId)) map.removeLayer(sourceId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      targetMarkerRef.current?.remove();
      targetMarkerRef.current = null;
      routeRef.current = [];
    };
    const updateNavigation = () => {
      const location = currentLocationRef.current;
      const ride = selectedRideRef.current;
      activeController?.abort();
      clearNavigation();
      if (!selected || !location || !ride) {
        setNavigationInfo(null);
        return;
      }
      const headingToDestination = ride.status === "in_progress";
      const targetLatitude = headingToDestination ? ride.destination_latitude : ride.pickup_latitude;
      const targetLongitude = headingToDestination ? ride.destination_longitude : ride.pickup_longitude;
      const targetLabel = headingToDestination ? ride.destination_label : ride.pickup_label;
      const phase = headingToDestination ? "En camino al cliente" : "En camino al punto de recogida";
      if (targetLatitude == null || targetLongitude == null) {
        setNavigationInfo({ distance: "—", duration: "—", instruction: "El servicio no tiene coordenadas de destino.", targetLabel, phase });
        return;
      }
      const origin: [number, number] = [Number(location.longitude), Number(location.latitude)];
      const target: [number, number] = [Number(targetLongitude), Number(targetLatitude)];
      const targetElement = document.createElement("div");
      targetElement.className = "gfm-target-pin";
      targetElement.textContent = headingToDestination ? "D" : "P";
      targetElement.title = targetLabel;
      targetMarkerRef.current = new maplibregl.Marker({ element: targetElement, anchor: "bottom" }).setLngLat(target).addTo(map);
      const addRoute = (coordinates: [number, number][]) => {
        if (coordinates.length < 2 || !map.isStyleLoaded()) return;
        if (map.getLayer(sourceId)) map.removeLayer(sourceId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
        map.addSource(sourceId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } } });
        map.addLayer({ id: sourceId, type: "line", source: sourceId, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1687f8", "line-width": 6, "line-opacity": 0.94 } });
        routeRef.current = [sourceId];
      };
      const controller = new AbortController();
      activeController = controller;
      const routeUrl = "https://router.project-osrm.org/route/v1/driving/" + origin[0] + "," + origin[1] + ";" + target[0] + "," + target[1] + "?overview=full&geometries=geojson&steps=true";
      void fetch(routeUrl, { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error("No se pudo consultar la ruta.");
          return response.json();
        })
        .then(data => {
          if (controller.signal.aborted) return;
          const route = data.routes?.[0];
          if (data.code !== "Ok" || !route?.geometry?.coordinates) throw new Error("Ruta no disponible.");
          addRoute(route.geometry.coordinates as [number, number][]);
          const firstStep = route.legs?.[0]?.steps?.find((step: any) => Number(step.distance) > 5);
          setNavigationInfo({
            distance: formatMeters(Number(route.distance || 0)),
            duration: Math.max(1, Math.round(Number(route.duration || 0) / 60)) + " min",
            instruction: firstStep ? maneuverLabel(firstStep) : "Continúa hacia el destino",
            targetLabel,
            phase,
          });
        })
        .catch(() => {
          if (activeController?.signal.aborted) return;
          addRoute([origin, target]);
          setNavigationInfo({ distance: "Ruta directa", duration: "—", instruction: "No se pudo calcular la ruta por calles. Se muestra la dirección al destino.", targetLabel, phase });
        });
    };
    updateNavigation();
    const timer = window.setInterval(updateNavigation, 15000);
    return () => {
      window.clearInterval(timer);
      activeController?.abort();
      clearNavigation();
    };
  }, [selected, selectedRide?.id, selectedRide?.status, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    const historyId = "gfm-history-route";
    if (!map || !mapReady || !map.isStyleLoaded()) return;
    if (map.getLayer(historyId)) map.removeLayer(historyId);
    if (map.getSource(historyId)) map.removeSource(historyId);
    if (selected && history.length > 1) {
      map.addSource(historyId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: history.map(point => [Number(point.longitude), Number(point.latitude)] as [number, number]) } } });
      map.addLayer({ id: historyId, type: "line", source: historyId, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#e7b34d", "line-width": 4, "line-opacity": 0.82 } });
    }
    return () => {
      if (map.getLayer(historyId)) map.removeLayer(historyId);
      if (map.getSource(historyId)) map.removeSource(historyId);
    };
  }, [history, selected, mapReady]);

  const focus = (id: string) => { setSelected(id); setFollow(true); };
  const selectedCityOptions = countryFilter === "ALL" ? cities : cities.filter(c => c.country_code.trim() === countryFilter);
  const mapAll = () => { setSelected(""); setFollow(false); setNavigationInfo(null); mapRef.current?.flyTo({ center: [0, 18], zoom: 1.35, pitch: 0, bearing: 0, duration: 800 }); };

  return <section className="gfm-shell">
    <header className="gfm-header"><div><span className="gfm-kicker">OBER GLOBAL OPERATIONS</span><h2>Centro mundial de monitoreo</h2><p>Seguimiento de flota en mercados habilitados · posiciones actualizadas cada 5 segundos</p></div><button onClick={() => void refresh()}>↻ Actualizar ahora</button></header>
    <div className="gfm-metrics"><article><b>{countriesWithVehicles}</b><span>Países con vehículos</span></article><article><b>{onlineCount}</b><span>Vehículos conectados · GPS en 90 s</span></article><article><b>{monitored.length}</b><span>Vehículos detectados · últimas 24 h</span></article><article><b>{activeCount}</b><span>Servicios activos</span></article></div>
    <div className="gfm-filters"><label>País<select value={countryFilter} onChange={e => {setCountryFilter(e.target.value);setCityFilter("ALL");}}><option value="ALL">Todos los países habilitados</option>{countries.map(c=><option key={c.code} value={c.code.trim()}>{c.name}</option>)}</select></label><label>Ciudad / región<select value={cityFilter} onChange={e=>setCityFilter(e.target.value)}><option value="ALL">Todas las ciudades</option>{selectedCityOptions.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><span>{updated ? `Actualizado ${updated.toLocaleTimeString("es-NI")}` : "Conectando…"}</span></div>
    {error && <div className="gfm-error">{error}</div>}
    <div className="gfm-workspace"><div className="gfm-map-wrap"><div ref={mapNode} className="gfm-map"/><div className="gfm-map-overlay"><b>{selected ? "Navegación del vehículo" : countryFilter === "ALL" ? "Mapa mundial de flota" : countryByCode.get(countryFilter) || countryFilter}</b><button onClick={mapAll}>Vista global</button></div><small className="gfm-attribution">© OpenStreetMap · OpenMapTiles</small></div>
      <aside className="gfm-side"><div className="gfm-side-head"><div><b>Flota monitoreada</b><span>{monitored.length} vehículos</span></div><span className="gfm-live"><i/> EN VIVO</span></div>
        <label className="gfm-search"><span>Buscar chofer o vehículo</span><input type="search" value={driverSearch} onChange={e=>setDriverSearch(e.target.value)} placeholder="Nombre, usuario, teléfono, placa, marca o modelo"/></label><div className="gfm-driver-list">{searchedVehicles.map(loc=>{const d=driverById.get(loc.driver_user_id)!;const ride=rideByDriver.get(loc.driver_user_id);const v=vehicleByDriver.get(loc.driver_user_id);const isFresh=fresh(loc.recorded_at);const passengerOnboard=ride?.status==="in_progress"&&["taxi","moto_taxi"].includes(ride.service_code);return <button key={loc.driver_user_id} className={"gfm-driver-row"+(selected===loc.driver_user_id?" selected":"")} onClick={()=>focus(loc.driver_user_id)}><span className={"gfm-signal"+(isFresh?" fresh":"")}/><span className="gfm-driver-info"><b>{driverDisplayName(loc.driver_user_id)}</b><small>{v ? `${v.make||""} ${v.model||v.vehicle_type}`.trim() : "Vehículo Ober"} · {v?.registration_number || "Sin placa"}</small><small>{passengerOnboard ? "CON PASAJERO" : ride ? "SIN PASAJERO · " + (labelStatus[ride.status] || ride.status) : "VACÍO · SIN SERVICIO"} · {dateTime(loc.recorded_at)}</small><small>{countryByCode.get(d.country_code.trim()) || d.country_code} · {d.city_id ? cityById.get(d.city_id) || "Ciudad" : "Región no indicada"}</small></span><span>›</span></button>})}{!searchedVehicles.length && <div className="gfm-empty">{loading?"Cargando flota…":driverSearch.trim()?"No hay choferes o vehículos que coincidan con la búsqueda.":"No hay vehículos con GPS reciente en los mercados seleccionados."}</div>}</div>
        {selectedDriver && currentLocation && <div className="gfm-detail"><div className="gfm-detail-title"><b>Seguimiento individual</b><button onClick={()=>setSelected("")}>Cerrar</button></div><strong>{fleetDetail?.driver?.display_name || driverDisplayName(selected)}</strong><small>{countryByCode.get(selectedDriver.country_code.trim())} · {selectedDriver.city_id ? cityById.get(selectedDriver.city_id) : "Ubicación regional"}</small>
          <div className="gfm-detail-grid">
            <div><small>Correo del chofer</small><b>{fleetDetail?.driver?.email || "No registrado"}</b></div>
            <div><small>Teléfono</small><b>{fleetDetail?.driver?.phone_e164 || profileById.get(selected)?.phone_e164 || "No registrado"}</b></div>
            <div><small>Nombre de usuario</small><b>{fleetDetail?.driver?.username || "No registrado"}</b></div>
            <div><small>Usuario / registro</small><b>{selected}</b></div>
            <div><small>Cuenta creada</small><b>{dateTime(fleetDetail?.driver?.created_at)}</b></div>
          </div>
          <div className="gfm-vehicle-card"><b>Vehículo y características</b>
            <p>Tipo: {fleetDetail?.vehicle?.vehicle_type || selectedVehicle?.vehicle_type || "No registrado"} · Servicio: {fleetDetail?.vehicle?.service_code || selectedVehicle?.service_code || "—"}</p>
            <p>Marca / modelo: {[fleetDetail?.vehicle?.make || selectedVehicle?.make, fleetDetail?.vehicle?.model || selectedVehicle?.model].filter(Boolean).join(" ") || "No registrado"}</p>
            <p>Año: {fleetDetail?.vehicle?.model_year || selectedVehicle?.model_year || "—"} · Color: {fleetDetail?.vehicle?.color || selectedVehicle?.color || "—"}</p>
            <p>Placa: <b>{fleetDetail?.vehicle?.registration_number || selectedVehicle?.registration_number || "No registrada"}</b> · País: {fleetDetail?.vehicle?.registration_country || selectedVehicle?.registration_country || "—"}</p>
            <p>Verificación: {fleetDetail?.vehicle?.verification_status || selectedVehicle?.verification_status || "—"}</p>
          </div>
          <p className="gfm-occupancy">{selectedRide?.status === "in_progress" && ["taxi","moto_taxi"].includes(selectedRide.service_code) ? "ESTADO: CON PASAJERO ABORDO" : selectedRide ? "ESTADO: SIN PASAJERO · EN RECOGIDA / SERVICIO" : "ESTADO: VACÍO · SIN SERVICIO ACTIVO"}</p><p>Última posición: {dateTime(currentLocation.recorded_at)} {fresh(currentLocation.recorded_at)?"· GPS reciente":"· Señal antigua"}</p><p>Coordenadas: {Number(currentLocation.latitude).toFixed(5)}, {Number(currentLocation.longitude).toFixed(5)}</p>{selectedRide && <div className="gfm-route-detail"><b>Servicio activo · {selectedRide.id.slice(0,8)}</b><p>Origen: {selectedRide.pickup_label}</p><p>Destino actual: <b>{selectedRide.status === "in_progress" ? selectedRide.destination_label : "Aún se dirige al punto de recogida"}</b></p><p>Pasajeros declarados: {selectedRide.passenger_count || 1}</p><p>Activado: {dateTime(selectedRide.accepted_at || selectedRide.requested_at)}</p></div>}
          {selectedRide?.status === "in_progress" && ["taxi","moto_taxi"].includes(selectedRide.service_code) && <div className="gfm-passenger-card"><span>PASAJERO ABORDO · INFORMACIÓN PRIVADA</span>{detailError && <p>{detailError}</p>}{fleetDetail?.passenger ? <><b>{fleetDetail.passenger.display_name || "Pasajero sin nombre registrado"}</b><p>Correo: {fleetDetail.passenger.email || "No registrado"}</p><p>Teléfono: {fleetDetail.passenger.phone_e164 || "No registrado"}</p><p>Usuario: {fleetDetail.passenger.username || "No registrado"}</p><p>Registro: {fleetDetail.passenger.user_id}</p><p>Cuenta creada: {dateTime(fleetDetail.passenger.created_at)}</p><p>País: {fleetDetail.passenger.country_code || "—"}</p></> : <p>{detailError ? "No se pudo cargar la identidad del pasajero." : "Consultando la identidad del pasajero…"}</p>}</div>}{navigationInfo && <div className="gfm-navigation-card"><span className="gfm-navigation-kicker">NAVEGACIÓN EN VIVO</span><b>{navigationInfo.phase}</b><strong>{navigationInfo.distance} <small>· {navigationInfo.duration}</small></strong><p>{navigationInfo.instruction}</p><small>Próximo punto: {navigationInfo.targetLabel}</small></div>}<label className="gfm-follow-toggle"><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/> Seguir vehículo automáticamente</label><div className="gfm-history-control"><label>Historial del día<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label><span>{history.length} puntos GPS</span></div></div>}
      </aside></div>
    <footer className="gfm-foot">Panel privado de superadministración. Los datos de pasajero y chofer solo se consultan para el monitoreo interno; nunca se publican en las aplicaciones de usuarios ni conductores. La ubicación se marca como desactualizada después de 90 segundos.</footer>
  </section>;
}
