import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";
import { LiveMap, type MapLocation } from "./LiveMap";

type Row = Record<string, any>;
type Summary = {
  country_code: string;
  country_name?: string;
  users: number;
  drivers: number;
  available_drivers: number;
  vehicles: number;
  active_vehicles: number;
  rides: number;
  active_rides: number;
  applications: number;
  pending_applications: number;
  gps_recent: number;
  topups: number;
  pending_topups: number;
};

const panel: CSSProperties = { background: "#101d2c", border: "1px solid #26384b", borderRadius: 16, padding: 16, minWidth: 0 };
const secondary: CSSProperties = { border: "1px solid #34495e", borderRadius: 10, padding: "10px 13px", background: "#17283a", color: "#e5edf6", fontWeight: 750, cursor: "pointer" };

async function readJson(url: string, token: string, path: string) {
  const { key } = supabaseConfig();
  const response = await fetch(url + path, {
    headers: { apikey: key, Authorization: "Bearer " + token, Accept: "application/json" },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "No se pudieron cargar los datos nacionales.");
  return body;
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article style={{ ...panel, padding: 13 }}>
    <small style={{ color: "#94a3b8", fontWeight: 750 }}>{label}</small>
    <div style={{ fontSize: 27, fontWeight: 900, margin: "7px 0 3px" }}>{value.toLocaleString("es-NI")}</div>
    <small style={{ color: "#71869c" }}>{detail}</small>
  </article>;
}

export function CountryOperationsDashboard({ session, countryCodes }: { session: OberSession; countryCodes: string[] }) {
  const [countryCode, setCountryCode] = useState(countryCodes[0] || "");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [profiles, setProfiles] = useState<Row[]>([]);
  const [drivers, setDrivers] = useState<Row[]>([]);
  const [vehicles, setVehicles] = useState<Row[]>([]);
  const [rides, setRides] = useState<Row[]>([]);
  const [applications, setApplications] = useState<Row[]>([]);
  const [locations, setLocations] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    if (!countryCode) return;
    setLoading(true);
    setError("");
    try {
      const { url, key } = supabaseConfig();
      const headers = { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json", Accept: "application/json" };
      const rpcResponse = await fetch(url + "/rest/v1/rpc/ober_country_monitoring_summary", {
        method: "POST", headers, body: JSON.stringify({ p_country_code: countryCode }), cache: "no-store",
      });
      const rpcBody = await rpcResponse.json().catch(() => ({}));
      if (!rpcResponse.ok) throw new Error(rpcBody.message || "No se pudo validar el alcance nacional.");
      const encoded = encodeURIComponent(countryCode);
      const [profileRows, driverRows, rideRows, applicationRows] = await Promise.all([
        readJson(url, session.access_token, `/rest/v1/profiles?select=id,display_name,phone_e164,created_at&country_code=eq.${encoded}&order=created_at.desc&limit=1000`),
        readJson(url, session.access_token, `/rest/v1/driver_profiles?select=user_id,country_code,phone_number,onboarding_status,availability_status,rating,completed_trips,archived_at,created_at&country_code=eq.${encoded}&order=created_at.desc&limit=1000`),
        readJson(url, session.access_token, `/rest/v1/ride_requests?select=id,country_code,service_code,status,requested_at,final_fare_minor,estimated_fare_minor,currency_code&country_code=eq.${encoded}&order=requested_at.desc&limit=1000`),
        readJson(url, session.access_token, `/rest/v1/driver_applications?select=id,country_code,status,requested_service,submitted_at&country_code=eq.${encoded}&order=submitted_at.desc&limit=500`),
      ]);
      const driverIds = driverRows.map((driver: Row) => driver["user_id"]).filter(Boolean);
      const [vehicleRows, locationRows] = driverIds.length ? await Promise.all([
        readJson(url, session.access_token, `/rest/v1/driver_vehicles?select=id,driver_user_id,make,model,vehicle_category,verification_status,is_active&driver_user_id=in.(${driverIds.join(",")})&limit=2000`),
        readJson(url, session.access_token, `/rest/v1/driver_live_locations?select=driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id&driver_user_id=in.(${driverIds.join(",")})&order=recorded_at.desc&limit=2000`),
      ]) : [[], []];
      setSummary(rpcBody as Summary);
      setProfiles(Array.isArray(profileRows) ? profileRows : []);
      setDrivers(Array.isArray(driverRows) ? driverRows : []);
      setVehicles(Array.isArray(vehicleRows) ? vehicleRows : []);
      setRides(Array.isArray(rideRows) ? rideRows : []);
      setApplications(Array.isArray(applicationRows) ? applicationRows : []);
      setLocations(Array.isArray(locationRows) ? locationRows : []);
      setUpdatedAt(new Date());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar el tablero nacional.");
    } finally {
      setLoading(false);
    }
  }, [countryCode, session.access_token]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void refresh();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const driverById = useMemo(() => new Map(drivers.map((driver) => [driver["user_id"], driver])), [drivers]);
  const latestLocations = useMemo(() => {
    const latest = new Map<string, Row>();
    for (const location of locations) {
      const previous = latest.get(location["driver_user_id"]);
      if (!previous || new Date(location["recorded_at"]).getTime() > new Date(previous["recorded_at"]).getTime()) latest.set(location["driver_user_id"], location);
    }
    return [...latest.values()].filter((location) => Date.now() - new Date(location["recorded_at"]).getTime() < 120000);
  }, [locations]);
  const mapDrivers: MapLocation[] = useMemo(() => latestLocations
    .filter((location) => driverById.get(location["driver_user_id"])?.["availability_status"] === "available")
    .map((location) => ({
      id: location["driver_user_id"],
      label: driverById.get(location["driver_user_id"])?.["phone_number"] || "Chofer Ober",
      latitude: Number(location["latitude"]),
      longitude: Number(location["longitude"]),
      vehicleType: "taxi",
    })), [latestLocations, driverById]);
  const mapCenter = mapDrivers[0] ? { label: summary?.country_name || countryCode, latitude: mapDrivers[0].latitude, longitude: mapDrivers[0].longitude } : null;
  const activeRides = rides.filter((ride) => ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(ride["status"]));
  const driverName = (id: string) => profiles.find((profile) => profile["id"] === id)?.["display_name"] || driverById.get(id)?.["phone_number"] || id.slice(0, 8);

  return <section style={{ display: "grid", gap: 14, color: "#e5edf6", minWidth: 0 }}>
    <header style={{ ...panel, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
      <div>
        <span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>ADMINISTRACIÓN NACIONAL · SOLO LECTURA</span>
        <h2 style={{ margin: "6px 0" }}>Operaciones {summary?.country_name || countryCode}</h2>
        <p style={{ margin: 0, color: "#94a3b8", fontSize: 12 }}>Tu acceso está limitado a los países que te fueron asignados. GPS y actividad se actualizan cada 20 segundos.</p>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {countryCodes.length > 1 && <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)} style={{ ...secondary, background: "#0a1421" }}>{countryCodes.map((code) => <option key={code} value={code}>{code}</option>)}</select>}
        <button style={secondary} onClick={() => void refresh()} disabled={loading}>↻ Actualizar</button>
      </div>
    </header>
    {error && <div role="alert" style={{ ...panel, borderColor: "#7f1d1d", color: "#fda4af" }}>{error}</div>}
    {loading && !summary && <div style={panel}>Cargando operaciones del país…</div>}
    {summary && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 9 }}>
        <Metric label="Usuarios" value={summary.users} detail="Cuentas del país" />
        <Metric label="Choferes" value={summary.drivers} detail={summary.available_drivers + " disponibles"} />
        <Metric label="Vehículos" value={summary.vehicles} detail={summary.active_vehicles + " habilitados"} />
        <Metric label="Viajes" value={summary.rides} detail={summary.active_rides + " activos"} />
        <Metric label="Solicitudes" value={summary.applications} detail={summary.pending_applications + " pendientes"} />
        <Metric label="GPS reciente" value={summary.gps_recent} detail="Últimos 2 minutos" />
        <Metric label="Recargas" value={summary.topups} detail={summary.pending_topups + " pendientes"} />
      </div>
      <article style={{ ...panel, display: "grid", gap: 10 }}>
        <div><h3 style={{ margin: "0 0 4px" }}>Mapa de flota nacional</h3><small style={{ color: "#94a3b8" }}>{mapDrivers.length} choferes disponibles con GPS reciente · Solo se muestran ubicaciones del país asignado.</small></div>
        {mapDrivers.length > 0 ? <div style={{ height: 360, minHeight: 300, overflow: "hidden", borderRadius: 12 }}>
          <LiveMap origin={mapCenter} onlineDrivers={mapDrivers} autoTrack={false} />
        </div> : <div role="status" style={{ minHeight: 120, display: "grid", placeItems: "center", border: "1px dashed #34495e", borderRadius: 12, color: "#94a3b8", textAlign: "center", padding: 16 }}>No hay choferes disponibles con GPS reciente en este país. El mapa aparecerá cuando se reciban ubicaciones activas.</div>}
      </article>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: 12 }}>
        <article style={{ ...panel, display: "grid", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Choferes del país</h3>
          {drivers.slice(0, 30).map((driver) => {
            const location = latestLocations.find((item) => item["driver_user_id"] === driver["user_id"]);
            return <div key={driver["user_id"]} style={{ display: "flex", justifyContent: "space-between", gap: 10, borderTop: "1px solid #26384b", paddingTop: 8 }}>
              <div><b>{driverName(driver["user_id"])}</b><small style={{ display: "block", color: "#94a3b8" }}>{driver["onboarding_status"]} · {driver["availability_status"]} · {Number(driver["completed_trips"] || 0)} viajes</small></div>
              <small style={{ color: location ? "#86efac" : "#94a3b8", whiteSpace: "nowrap" }}>{location ? new Date(location["recorded_at"]).toLocaleTimeString("es-NI") : "Sin GPS reciente"}</small>
            </div>;
          })}
          {!drivers.length && <small style={{ color: "#94a3b8" }}>Todavía no hay choferes registrados.</small>}
        </article>
        <article style={{ ...panel, display: "grid", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Usuarios registrados</h3>
          {profiles.slice(0, 30).map((profile) => <div key={profile["id"]} style={{ borderTop: "1px solid #26384b", paddingTop: 8 }}>
            <b>{profile["display_name"] || "Usuario Ober"}</b><small style={{ display: "block", color: "#94a3b8" }}>{profile["phone_e164"] || "Sin teléfono"} · {new Date(profile["created_at"]).toLocaleDateString("es-NI")}</small>
          </div>)}
          {!profiles.length && <small style={{ color: "#94a3b8" }}>Todavía no hay usuarios registrados.</small>}
        </article>
      </div>
      <article style={{ ...panel, display: "grid", gap: 8 }}>
        <h3 style={{ margin: 0 }}>Actividad reciente</h3>
        {rides.slice(0, 25).map((ride) => <div key={ride["id"]} style={{ display: "flex", justifyContent: "space-between", gap: 10, borderTop: "1px solid #26384b", paddingTop: 8 }}>
          <div><b>{ride["service_code"]}</b><small style={{ display: "block", color: "#94a3b8" }}>{ride["status"]} · {new Date(ride["requested_at"]).toLocaleString("es-NI")}</small></div>
          <small>{ride["currency_code"] || ""}</small>
        </div>)}
        {!rides.length && <small style={{ color: "#94a3b8" }}>No hay viajes registrados.</small>}
      </article>
      <footer style={{ color: "#94a3b8", fontSize: 11 }}>Consultado: {updatedAt?.toLocaleTimeString("es-NI") || "—"} · {vehicles.length} vehículos visibles · {applications.length} solicitudes visibles · {activeRides.length} servicios activos.</footer>
    </>}
  </section>;
}
