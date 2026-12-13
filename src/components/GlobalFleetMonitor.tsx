import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { supabaseConfig, type OberSession } from "../lib/auth";
import "./GlobalFleetMonitor.css";

type Driver = { user_id: string; country_code: string; city_id: string | null; availability_status: string; onboarding_status: string; archived_at?: string | null };
type Location = { driver_user_id: string; latitude: number; longitude: number; heading_degrees: number | null; speed_mps: number | null; recorded_at: string; ride_id: string | null };
type Ride = { id: string; driver_user_id: string; country_code: string; city_id: string | null; status: string; pickup_label: string; pickup_latitude: number | null; pickup_longitude: number | null; destination_label: string; destination_latitude: number | null; destination_longitude: number | null; requested_at: string; accepted_at: string | null };
type Country = { code: string; name: string; is_enabled: boolean };
type City = { id: string; name: string; country_code: string; is_enabled: boolean };
type Vehicle = { driver_user_id: string; vehicle_type: string; make: string | null; model: string | null; registration_number: string | null; is_active: boolean; verification_status: string };
type HistoryPoint = { latitude: number; longitude: number; recorded_at: string; ride_id: string | null };

const labelStatus: Record<string, string> = { available: "Disponible", on_trip: "En viaje", offline: "Desconectado", accepted: "Aceptado", driver_arriving: "En camino al origen", in_progress: "En servicio" };
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("es-NI", { dateStyle: "medium", timeStyle: "medium" }) : "—";
const ageSeconds = (value: string) => Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
const fresh = (value: string) => ageSeconds(value) <= 90;

export function GlobalFleetMonitor({ session }: { session: OberSession }) {
  const mapNode = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef<Map<string, Marker>>(new Map());
  const routeRef = useRef<string[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [rides, setRides] = useState<Ride[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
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
      const [d, l, r, c, ci, v] = await Promise.all([
        apiAll("driver_profiles?select=user_id,country_code,city_id,availability_status,onboarding_status,archived_at&onboarding_status=eq.approved&archived_at=is.null"),
        apiAll("driver_live_locations?select=driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id&order=recorded_at.desc"),
        apiAll("ride_requests?select=id,driver_user_id,country_code,city_id,status,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,requested_at,accepted_at&status=in.(accepted,driver_arriving,in_progress)&limit=3000"),
        apiAll("countries?select=code,name,is_enabled&is_enabled=eq.true&order=name.asc"),
        apiAll("cities?select=id,name,country_code,is_enabled&is_enabled=eq.true&order=name.asc"),
        apiAll("driver_vehicles?select=driver_user_id,vehicle_type,make,model,registration_number,is_active,verification_status&verification_status=eq.approved&is_active=eq.true"),
      ]);
      setDrivers(d); setLocations(l); setRides(r); setCountries(c); setCities(ci); setVehicles(v);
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
  const monitored = useMemo(() => locations.filter(l => {
    const d = driverById.get(l.driver_user_id);
    return !!d && enabledCodes.has(d.country_code.trim()) && ageSeconds(l.recorded_at) < 86400 &&
      (countryFilter === "ALL" || d.country_code.trim() === countryFilter) &&
      (cityFilter === "ALL" || d.city_id === cityFilter);
  }), [locations, driverById, enabledCodes, countryFilter, cityFilter]);
  const onlineCount = monitored.filter(l => fresh(l.recorded_at)).length;
  const activeCount = monitored.filter(l => !!rideByDriver.get(l.driver_user_id)).length;
  const currentLocation = selected ? locationById.get(selected) : null;
  const selectedDriver = selected ? driverById.get(selected) : null;
  const selectedRide = selected ? rideByDriver.get(selected) : null;
  const selectedVehicle = selected ? vehicleByDriver.get(selected) : null;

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
    if (!map || !selected || !currentLocation) return;
    if (follow) map.easeTo({ center: [Number(currentLocation.longitude), Number(currentLocation.latitude)], zoom: Math.max(map.getZoom(), 15), duration: 700 });
  }, [selected, currentLocation?.latitude, currentLocation?.longitude, follow]);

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
    routeRef.current.forEach(id => { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); });
    routeRef.current = [];
    const addLine = (id: string, coords: [number, number][], color: string, width: number) => {
      if (coords.length < 2) return;
      map.addSource(id, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } });
      map.addLayer({ id, type: "line", source: id, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": width, "line-opacity": .9 } });
      routeRef.current.push(id);
    };
    if (history.length > 1) addLine("gfm-history", history.map(p => [Number(p.longitude), Number(p.latitude)] as [number, number]), "#f5c451", 4);
    if (selectedRide && selectedRide.pickup_longitude != null && selectedRide.pickup_latitude != null && selectedRide.destination_longitude != null && selectedRide.destination_latitude != null) {
      const start: [number, number] = [Number(selectedRide.pickup_longitude), Number(selectedRide.pickup_latitude)];
      const end: [number, number] = [Number(selectedRide.destination_longitude), Number(selectedRide.destination_latitude)];
      const controller = new AbortController();
      const routeUrl = `https://router.project-osrm.org/route/v1/driving/${start[0]},${start[1]};${end[0]},${end[1]}?overview=full&geometries=geojson&steps=false`;
      void fetch(routeUrl, { signal: controller.signal }).then(response => response.json()).then(data => {
        if (data.code === "Ok" && data.routes?.[0]?.geometry?.coordinates) addLine("gfm-active-route", data.routes[0].geometry.coordinates as [number, number][], "#54d5a1", 5);
        else addLine("gfm-active-route", [start, end], "#54d5a1", 5);
      }).catch(() => addLine("gfm-active-route", [start, end], "#54d5a1", 5));
      return () => controller.abort();
    }
    return undefined;
  }, [history, selectedRide, updated, mapReady]);

  const focus = (id: string) => { setSelected(id); setFollow(true); };
  const selectedCityOptions = countryFilter === "ALL" ? cities : cities.filter(c => c.country_code.trim() === countryFilter);
  const mapAll = () => { setSelected(""); setFollow(false); mapRef.current?.flyTo({ center: [0, 18], zoom: 1.35, duration: 800 }); };

  return <section className="gfm-shell">
    <header className="gfm-header"><div><span className="gfm-kicker">OBER GLOBAL OPERATIONS</span><h2>Centro mundial de monitoreo</h2><p>Seguimiento de flota en mercados habilitados · posiciones actualizadas cada 5 segundos</p></div><button onClick={() => void refresh()}>↻ Actualizar ahora</button></header>
    <div className="gfm-metrics"><article><b>{countries.length}</b><span>Países habilitados</span></article><article><b>{monitored.length}</b><span>Vehículos con ubicación reciente</span></article><article><b>{onlineCount}</b><span>Señal reciente · 90 s</span></article><article><b>{activeCount}</b><span>Servicios activos</span></article></div>
    <div className="gfm-filters"><label>País<select value={countryFilter} onChange={e => {setCountryFilter(e.target.value);setCityFilter("ALL");}}><option value="ALL">Todos los países habilitados</option>{countries.map(c=><option key={c.code} value={c.code.trim()}>{c.name}</option>)}</select></label><label>Ciudad / región<select value={cityFilter} onChange={e=>setCityFilter(e.target.value)}><option value="ALL">Todas las ciudades</option>{selectedCityOptions.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><span>{updated ? `Actualizado ${updated.toLocaleTimeString("es-NI")}` : "Conectando…"}</span></div>
    {error && <div className="gfm-error">{error}</div>}
    <div className="gfm-workspace"><div className="gfm-map-wrap"><div ref={mapNode} className="gfm-map"/><div className="gfm-map-overlay"><b>{countryFilter === "ALL" ? "Mapa mundial" : countryByCode.get(countryFilter) || countryFilter}</b><button onClick={mapAll}>Vista global</button></div><small className="gfm-attribution">© OpenStreetMap · OpenMapTiles</small></div>
      <aside className="gfm-side"><div className="gfm-side-head"><div><b>Flota monitoreada</b><span>{monitored.length} vehículos</span></div><span className="gfm-live"><i/> EN VIVO</span></div>
        <div className="gfm-driver-list">{monitored.map(loc=>{const d=driverById.get(loc.driver_user_id)!;const ride=rideByDriver.get(loc.driver_user_id);const v=vehicleByDriver.get(loc.driver_user_id);const isFresh=fresh(loc.recorded_at);return <button key={loc.driver_user_id} className={"gfm-driver-row"+(selected===loc.driver_user_id?" selected":"")} onClick={()=>focus(loc.driver_user_id)}><span className={"gfm-signal"+(isFresh?" fresh":"")}/><span className="gfm-driver-info"><b>{v ? `${v.make||""} ${v.model||v.vehicle_type}`.trim() : "Vehículo Ober"}</b><small>{countryByCode.get(d.country_code.trim()) || d.country_code} · {d.city_id ? cityById.get(d.city_id) || "Ciudad" : "Región no indicada"}</small><small>{ride ? labelStatus[ride.status] || ride.status : labelStatus[d.availability_status] || d.availability_status} · {dateTime(loc.recorded_at)}</small></span><span>›</span></button>})}{!monitored.length && <div className="gfm-empty">{loading?"Cargando flota…":"No hay vehículos con GPS reciente en los mercados seleccionados."}</div>}</div>
        {selectedDriver && currentLocation && <div className="gfm-detail"><div className="gfm-detail-title"><b>Seguimiento individual</b><button onClick={()=>setSelected("")}>Cerrar</button></div><strong>{selectedVehicle ? `${selectedVehicle.make||""} ${selectedVehicle.model||""}` : "Conductor Ober"}</strong><small>{countryByCode.get(selectedDriver.country_code.trim())} · {selectedDriver.city_id ? cityById.get(selectedDriver.city_id) : "Ubicación regional"}</small><p>Estado: <b>{selectedRide ? labelStatus[selectedRide.status] || selectedRide.status : labelStatus[selectedDriver.availability_status] || selectedDriver.availability_status}</b></p><p>Última posición: {dateTime(currentLocation.recorded_at)} {fresh(currentLocation.recorded_at)?"· GPS reciente":"· Señal antigua"}</p><p>Coordenadas: {Number(currentLocation.latitude).toFixed(5)}, {Number(currentLocation.longitude).toFixed(5)}</p>{selectedRide && <div className="gfm-route-detail"><b>Servicio activo · {selectedRide.id.slice(0,8)}</b><p>Origen: {selectedRide.pickup_label}</p><p>Destino: {selectedRide.destination_label}</p><p>Activado: {dateTime(selectedRide.accepted_at || selectedRide.requested_at)}</p></div>}<label className="gfm-follow-toggle"><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/> Seguir vehículo automáticamente</label><div className="gfm-history-control"><label>Historial del día<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label><span>{history.length} puntos GPS</span></div></div>}
      </aside></div>
    <footer className="gfm-foot">La ubicación se muestra mientras el conductor comparte GPS. Una señal con más de 90 segundos se marca como desactualizada; los recorridos se conservan para consulta histórica.</footer>
  </section>;
}
