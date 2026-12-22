import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { supabaseConfig, type OberSession } from "../lib/auth";
import "./CorporateFleetDashboard.css";

type Company = {
  id: string;
  company_name: string;
  country_code: string;
  city_name: string;
  contact_phone: string | null;
  is_active: boolean;
};
type FleetDriver = {
  driver_user_id: string;
  display_name: string;
  phone_e164: string | null;
  availability_status: string;
  is_online: boolean;
  vehicle: {
    service_code: string;
    vehicle_type: string;
    make: string | null;
    model: string | null;
    registration_number: string | null;
  } | null;
  location: { latitude: number; longitude: number; recorded_at: string } | null;
  active_ride: { id: string; status: string; service_code: string; pickup_label: string; destination_label: string } | null;
  active_delivery: { id: string; status: string; store_name: string; pickup_address: string; delivery_address: string } | null;
};
type Snapshot = { company: Company | null; drivers: FleetDriver[]; updated_at?: string };
type ActionResult = { error?: string; message?: string; success?: boolean } & Partial<Snapshot>;

const statusText = (driver: FleetDriver) => {
  if (driver.active_ride) return "En viaje";
  if (driver.active_delivery) return "En pedido";
  if (driver.is_online) return "Disponible";
  return "Desconectado";
};
const serviceText: Record<string, string> = {
  taxi: "Taxi",
  moto_taxi: "Mototaxi",
  delivery: "Entrega",
  package: "Envíos",
};

export function CorporateFleetDashboard({ session, onSignOut }: { session: OberSession; onSignOut: () => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ company: null, drivers: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [cityName, setCityName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const mapNode = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const [mapReady, setMapReady] = useState(false);

  const call = useCallback(async (action: string, payload: Record<string, unknown> = {}): Promise<ActionResult> => {
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/functions/v1/corporate-fleet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({ action, ...payload }),
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({})) as ActionResult;
    if (!response.ok) throw new Error(body.error || "No se pudo completar la operación.");
    return body;
  }, [session.access_token]);

  const refresh = useCallback(async () => {
    const result = await call("get");
    setSnapshot({ company: result.company || null, drivers: result.drivers || [], ...(result.updated_at ? { ...(result.updated_at ? { updated_at: result.updated_at } : {}) } : {}) });
    setError("");
  }, [call]);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight || !active) return;
      inFlight = true;
      try {
        const result = await call("get");
        if (active) {
          setSnapshot({ company: result.company || null, drivers: result.drivers || [], ...(result.updated_at ? { updated_at: result.updated_at } : {}) });
          setError("");
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "No se pudo actualizar la flota.");
      } finally {
        inFlight = false;
        if (active) setLoading(false);
      }
    };
    void run();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void run(); }, 10000);
    const resume = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [call]);

  useEffect(() => {
    if (!mapNode.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: mapNode.current,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: [-86.25, 12.13],
      zoom: 10,
      attributionControl: true,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");
    mapRef.current = map;
    map.once("load", () => setMapReady(true));
    return () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];
    const located = snapshot.drivers.filter((driver) => driver.location);
    const bounds = new maplibregl.LngLatBounds();
    for (const driver of located) {
      const location = driver.location!;
      const element = document.createElement("div");
      element.className = "ocf-pin" + (driver.active_ride || driver.active_delivery ? " is-busy" : "");
      element.textContent = driver.active_ride || driver.active_delivery ? "●" : "✓";
      element.title = driver.display_name;
      const popup = new maplibregl.Popup({ offset: 20 }).setText(
        driver.display_name + " · " + statusText(driver),
      );
      const marker = new maplibregl.Marker({ element })
        .setLngLat([location.longitude, location.latitude])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
      bounds.extend([location.longitude, location.latitude]);
    }
    if (located.length === 1) map.easeTo({ center: [located[0].location!.longitude, located[0].location!.latitude], zoom: 14 });
    else if (located.length > 1) map.fitBounds(bounds, { padding: 55, maxZoom: 14, duration: 400 });
  }, [snapshot.drivers, mapReady]);

  const counts = useMemo(() => {
    const total = snapshot.drivers.length;
    const online = snapshot.drivers.filter((driver) => driver.is_online).length;
    const busy = snapshot.drivers.filter((driver) => !!driver.active_ride || !!driver.active_delivery).length;
    const available = snapshot.drivers.filter((driver) => driver.is_online && !driver.active_ride && !driver.active_delivery).length;
    return { total, online, busy, available, offline: total - online };
  }, [snapshot.drivers]);

  async function registerCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await call("register_company", {
        company_name: companyName,
        country_code: countryCode,
        city_name: cityName,
        contact_phone: contactPhone,
      });
      await refresh();
      setNotice("Empresa registrada. Ya puedes incorporar tus conductores.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo registrar la empresa."); }
    finally { setBusy(false); }
  }

  async function addDriver(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await call("add_driver", { phone: driverPhone });
      setDriverPhone("");
      await refresh();
      setNotice(result.message || "Conductor agregado a tu flota.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo agregar el conductor."); }
    finally { setBusy(false); }
  }

  async function removeDriver(driver: FleetDriver) {
    if (!window.confirm("¿Retirar a " + driver.display_name + " de tu flota? Su cuenta y su acceso a Ober no se modificarán.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await call("remove_driver", { driver_user_id: driver.driver_user_id });
      await refresh();
      setNotice(result.message || "Conductor retirado de tu flota.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo retirar el conductor."); }
    finally { setBusy(false); }
  }

  return (
    <main className="ocf-page">
      <header className="ocf-header">
        <a className="ocf-brand" href="/">Ober <span>Corporativo</span></a>
        <div className="ocf-account">
          <span>{session.user.email || "Cuenta empresarial"}</span>
          <button type="button" onClick={onSignOut}>Cerrar sesión</button>
        </div>
      </header>

      {!snapshot.company ? (
        <section className="ocf-register">
          <span className="ocf-kicker">REGISTRO EMPRESARIAL</span>
          <h1>Registra tu empresa en Ober</h1>
          <p>Obtén un panel privado para incorporar y monitorear a los conductores que ya trabajan con Ober. El registro no cambia la forma en que se asignan los viajes.</p>
          <form onSubmit={registerCompany} className="ocf-form">
            <label>Nombre de la empresa<input value={companyName} onChange={(e) => setCompanyName(e.target.value)} required minLength={2} maxLength={120} placeholder="Ej. Transporte del Norte" /></label>
            <div className="ocf-form-row">
              <label>País (código ISO de 2 letras)<input value={countryCode} onChange={(e) => setCountryCode(e.target.value.toUpperCase())} required minLength={2} maxLength={2} pattern="[A-Z]{2}" /></label>
              <label>Ciudad<input value={cityName} onChange={(e) => setCityName(e.target.value)} required minLength={2} maxLength={120} placeholder="Ej. Managua" /></label>
            </div>
            <label>Teléfono de contacto<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} type="tel" maxLength={32} placeholder="+505..." /></label>
            <button type="submit" disabled={busy}>{busy ? "Registrando…" : "Registrar empresa"}</button>
          </form>
          {error && <p className="ocf-error" role="alert">{error}</p>}
        </section>
      ) : (
        <div className="ocf-content">
          <section className="ocf-welcome">
            <div>
              <span className="ocf-kicker">CENTRO DE CONTROL DE FLOTA</span>
              <h1>{snapshot.company.company_name}</h1>
              <p>{snapshot.company.city_name}, {snapshot.company.country_code} · Monitoreo de conductores afiliados a Ober</p>
            </div>
            <div className="ocf-refresh">Actualización automática · 10 segundos</div>
          </section>

          <section className="ocf-metrics">
            <article><span>Conductores registrados</span><b>{counts.total}</b></article>
            <article><span>Conectados</span><b>{counts.online}</b></article>
            <article><span>En servicio o con pedido</span><b>{counts.busy}</b></article>
            <article><span>Disponibles</span><b>{counts.available}</b></article>
          </section>

          <section className="ocf-panel">
            <div className="ocf-panel-heading">
              <div><h2>Ubicación de mi flota</h2><p>Solo aparecen los conductores vinculados a esta empresa que están compartiendo una ubicación reciente.</p></div>
              <span className="ocf-online-dot">EN VIVO</span>
            </div>
            <div className="ocf-map" ref={mapNode} />
            <p className="ocf-map-note">La ubicación se actualiza cuando el conductor tiene Ober abierto y comparte su GPS. La central no puede activar el GPS remotamente.</p>
          </section>

          <section className="ocf-panel">
            <div className="ocf-panel-heading">
              <div><h2>Conductores de mi empresa</h2><p>Agrega cuentas de conductores ya aprobados en Ober mediante su teléfono registrado.</p></div>
            </div>
            <form className="ocf-add-form" onSubmit={addDriver}>
              <label>Teléfono del conductor<input type="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder="+505XXXXXXXX" required /></label>
              <button type="submit" disabled={busy}>{busy ? "Procesando…" : "Agregar conductor"}</button>
            </form>
            <div className="ocf-driver-list">
              {snapshot.drivers.length === 0 && <div className="ocf-empty">Todavía no has agregado conductores a tu flota.</div>}
              {snapshot.drivers.map((driver) => (
                <article className="ocf-driver" key={driver.driver_user_id}>
                  <div className="ocf-driver-main">
                    <b>{driver.display_name}</b>
                    <span>{driver.phone_e164 || "Teléfono no disponible"} · {driver.vehicle ? [driver.vehicle.make, driver.vehicle.model, serviceText[driver.vehicle.service_code] || driver.vehicle.service_code].filter(Boolean).join(" · ") : "Vehículo aprobado no disponible"}</span>
                    {driver.active_ride && <small>Viaje: {driver.active_ride.pickup_label} → {driver.active_ride.destination_label}</small>}
                    {driver.active_delivery && <small>Pedido: {driver.active_delivery.store_name} · {driver.active_delivery.pickup_address} → {driver.active_delivery.delivery_address}</small>}
                  </div>
                  <span className={"ocf-status " + (driver.active_ride || driver.active_delivery ? "is-busy" : driver.is_online ? "is-online" : "is-offline")}>{statusText(driver)}</span>
                  <button type="button" className="ocf-remove" disabled={busy} onClick={() => void removeDriver(driver)}>Retirar</button>
                </article>
              ))}
            </div>
            <div className="ocf-legend"><span>Desconectados: {counts.offline}</span><span>Disponibles: {counts.available}</span><span>En servicio o con pedido: {counts.busy}</span></div>
          </section>
        </div>
      )}
      {loading && <div className="ocf-loading">Cargando información corporativa…</div>}
      {error && snapshot.company && <p className="ocf-error" role="alert">{error}</p>}
      {notice && <p className="ocf-notice" role="status">{notice}</p>}
    </main>
  );
}
