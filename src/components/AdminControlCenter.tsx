import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { statusLabel, toSpanishMessage } from "../lib/locale";
import { getCurrentSession, supabaseConfig, type OberSession } from "../lib/auth";
import { notifyAdminDecision } from "../lib/email-events";

type Row = Record<string, any>;
type Section = "overview" | "drivers" | "vehicles" | "dispatch" | "payments";
type Snapshot = {
  drivers: Row[];
  applications: Row[];
  vehicles: Row[];
  documents: Row[];
  profiles: Row[];
  rides: Row[];
  locations: Row[];
  topups: Row[];
  wallets: Row[];
  currencies: Row[];
  paymentMethods: Row[];
  pwaInstalls: Row[];
};
const emptySnapshot: Snapshot = { drivers: [], applications: [], vehicles: [], documents: [], profiles: [], rides: [], locations: [], topups: [], wallets: [], currencies: [], paymentMethods: [], pwaInstalls: [] };
const labels: Record<Section, string> = { overview: "Resumen", drivers: "Choferes", vehicles: "Vehículos", dispatch: "Viajes y rutas", payments: "Finanzas" };
const services: Record<string, string> = { taxi: "Taxi", moto_taxi: "Mototaxi", delivery: "Entregas", package: "Envíos" };
const requiredDriverDocuments = ["vehicle_front","vehicle_side"] as const;
const field: CSSProperties = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: "1px solid #26384b", background: "#0b1420", color: "#e7eef7" };
const panel: CSSProperties = { padding: 16, borderRadius: 15, border: "1px solid rgba(148,163,184,.16)", background: "linear-gradient(145deg,#111e2c,#0b1420)" };
const primary: CSSProperties = { border: 0, borderRadius: 9, padding: "9px 12px", background: "#38bdf8", color: "#07131f", fontWeight: 800, cursor: "pointer" };
const secondary: CSSProperties = { border: "1px solid #33475b", borderRadius: 9, padding: "9px 12px", background: "#142235", color: "#e2e8f0", fontWeight: 700, cursor: "pointer" };

async function request(session: OberSession, path: string, init: RequestInit = {}) {
  const { url, key } = supabaseConfig();
  const current = await getCurrentSession();
  let activeSession = current || session;
  const send = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set("apikey", key);
    headers.set("Authorization", "Bearer " + token);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return fetch(url + path, { ...init, headers, cache: "no-store" });
  };
  let response = await send(activeSession.access_token);
  if (response.status === 401) {
    const renewed = await getCurrentSession(true, activeSession.access_token);
    if (renewed) {
      activeSession = renewed;
      response = await send(activeSession.access_token);
    }
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(toSpanishMessage(data?.message || data?.error, "No se pudo completar la operación."));
  return data;
}
function time(value?: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-NI", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
function minorUnit(currency: string, currencies: Row[]) {
  return Number(currencies.find((x) => x["code"] === currency)?.["minor_unit"] ?? 2);
}
function amount(value: unknown, currency = "NIO", exponent = 2) {
  const n = Number(value || 0) / Math.pow(10, exponent);
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format(n); }
  catch { return n.toFixed(exponent) + " " + currency; }
}
function Status({ value }: { value: string }) {
  const good = ["approved", "completed", "online", "available"].includes(value);
  const bad = ["rejected", "suspended", "cancelled", "offline", "archived"].includes(value);
  const color = good ? "#34d399" : bad ? "#fb7185" : "#fbbf24";
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 999, padding: "4px 9px", background: color + "18", color, fontSize: 11, fontWeight: 800 }}>{value.replaceAll("_", " ")}</span>;
}
function Metric({ title, value, hint }: { title: string; value: number | string; hint: string }) {
  return <article style={panel}><small style={{ color: "#91a4b8", fontWeight: 700 }}>{title}</small><div style={{ fontSize: 29, fontWeight: 900, letterSpacing: -1, margin: "8px 0 4px" }}>{value}</div><small style={{ color: "#71869c" }}>{hint}</small></article>;
}
function profileName(userId: string, profiles: Row[], applications: Row[]) {
  const app = applications.find((x) => x["user_id"] === userId);
  const profile = profiles.find((x) => x["id"] === userId);
  return app?.["legal_name"] || profile?.["display_name"] || "Chofer " + userId.slice(0, 8);
}

export function AdminControlCenter({ session, initialSection = "overview", hideNavigation = false }: { session: OberSession | null; initialSection?: Section; hideNavigation?: boolean }) {
  const [section, setSection] = useState<Section>(initialSection);
  const [data, setData] = useState<Snapshot>(emptySnapshot);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");

  const refresh = useCallback(async () => {
    if (!session) return;
    try {
      const paths = [
        "/rest/v1/driver_profiles?select=*&order=created_at.desc",
        "/rest/v1/driver_applications?select=*&order=submitted_at.desc",
        "/rest/v1/driver_vehicles?select=*&order=created_at.desc",
        "/rest/v1/driver_documents?select=*&order=created_at.desc",
        "/rest/v1/profiles?select=id,display_name,phone_e164,country_code",
        "/rest/v1/ride_requests?select=*&order=requested_at.desc&limit=100",
        "/rest/v1/driver_live_locations?select=*&order=recorded_at.desc",
        "/rest/v1/wallet_topup_requests?select=*&order=created_at.desc",
        "/rest/v1/driver_wallets?select=*",
        "/rest/v1/currencies?select=code,minor_unit&is_enabled=eq.true",
        "/rest/v1/platform_payment_methods?select=id,name,payment_type,currency_code,account_name,account_number,instructions,country_code&order=sort_order.asc",
        "/rest/v1/ober_pwa_installations?select=install_id,platform,install_confirmed,first_installed_at,last_seen_at&order=first_installed_at.desc&limit=10000"
      ];
      const rows = await Promise.all(paths.map((path) => request(session, path)));
      setData({ drivers: rows[0] || [], applications: rows[1] || [], vehicles: rows[2] || [], documents: rows[3] || [], profiles: rows[4] || [], rides: rows[5] || [], locations: rows[6] || [], topups: rows[7] || [], wallets: rows[8] || [], currencies: rows[9] || [], paymentMethods: rows[10] || [], pwaInstalls: rows[11] || [] });
      setUpdatedAt(new Date());
      setError("");
    } catch (e) {
      setError(toSpanishMessage(e, "No se pudo cargar el centro de operaciones."));
    } finally {
      setLoading(false);
    }
  }, [session?.access_token, session?.user.id]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 12000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function rpc(name: string, body: Row, success: string) {
    if (!session) return;
    setBusy(name); setNotice(""); setError("");
    try {
      await request(session, "/rest/v1/rpc/" + name, { method: "POST", body: JSON.stringify(body) });
      notifyAdminDecision(session, name, body);
      setNotice(success);
      await refresh();
    } catch (e) {
      setError(toSpanishMessage(e, "No se pudo guardar el cambio."));
    } finally {
      setBusy("");
    }
  }
  async function openPrivateFile(path: string) {
    if (!session || !path) return;
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(url + "/storage/v1/object/sign/ober-driver-private/" + path, {
        method: "POST",
        headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 600 })
      });
      const result = await response.json();
      if (!response.ok || !result.signedURL) throw new Error("No se pudo abrir el archivo privado.");
      window.open(result.signedURL.startsWith("http") ? result.signedURL : url + "/storage/v1" + result.signedURL, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(toSpanishMessage(e, "No se pudo abrir el documento."));
    }
  }

  const activeRides = useMemo(() => data.rides.filter((x) => ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(x["status"])), [data.rides]);
  const onlineDrivers = useMemo(() => data.drivers.filter((x) => x["onboarding_status"] === "approved" && x["availability_status"] === "available" && !x["archived_at"]), [data.drivers]);
  const availableVehicles = data.vehicles.filter((vehicle) => vehicle["is_active"] && vehicle["verification_status"] === "approved" && onlineDrivers.some((driver) => driver["user_id"] === vehicle["driver_user_id"]));
  const pendingApplications = data.applications.filter((x) => ["pending", "under_review"].includes(x["status"]));
  const pendingTopups = data.topups.filter((x) => x["status"] === "pending");
  const pendingVehicles = data.vehicles.filter((x) => x["verification_status"] === "pending");
  const pendingDocuments = data.documents.filter((x) => x["status"] === "pending");
  const confirmedPwaInstalls = data.pwaInstalls.filter((x) => x["install_confirmed"] === true);
  const activePwaInstalls = confirmedPwaInstalls.filter((x) => Date.now() - new Date(x["last_seen_at"]).getTime() <= 30 * 24 * 60 * 60 * 1000);
  const pwaPlatformCount = (platform: string) => confirmedPwaInstalls.filter((x) => x["platform"] === platform).length;
  const activeLocations = data.locations.filter((x) => Date.now() - new Date(x["recorded_at"]).getTime() < 120000 && data.drivers.some((driver) => driver["user_id"] === x["driver_user_id"] && !driver["archived_at"] && ["available", "on_trip"].includes(driver["availability_status"])));
  // Show every application even if an earlier failed registration left no driver_profiles row.
  const driverRows: Row[] = [
    ...data.drivers,
    ...data.applications.filter(app => !data.drivers.some(driver => driver["user_id"] === app["user_id"])).map(app => ({
      user_id: app["user_id"], country_code: app["country_code"], onboarding_status: app["status"],
      availability_status: "offline", created_at: app["submitted_at"], completed_trips: 0, archived_at: null,
    })),
  ];
  const filteredDrivers = driverRows.filter((driver) => {
    const name = profileName(driver["user_id"], data.profiles, data.applications).toLowerCase();
    const phone = String(driver["phone_number"] || data.profiles.find((x) => x["id"] === driver["user_id"])?.["phone_e164"] || "");
    const matchesSearch = !search || name.includes(search.toLowerCase()) || phone.toLowerCase().includes(search.toLowerCase()) || driver["user_id"].includes(search);
    const matchesFilter = filter === "all" || driver["onboarding_status"] === filter;
    return matchesSearch && matchesFilter;
  });

  if (!session) return <p style={{ color: "#fda4af" }}>Inicia sesión como administrador.</p>;

  return <section style={{ display: "grid", gap: 18, margin: "18px 0 26px", color: "#e5edf6" }}>
    <header style={{ ...panel, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
      <div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 2 }}>Ober · Centro de operaciones</span><h2 style={{ margin: "7px 0 4px", fontSize: 26 }}>Centro de control administrativo</h2><p style={{ margin: 0, color: "#8fa3b8", fontSize: 12 }}>Supervisión de choferes, flota, viajes, seguridad y dinero</p></div>
      <div style={{ display: "grid", justifyItems: "end", gap: 7 }}><Status value="live_monitoring"></Status><small style={{ color: "#71869c" }}>Actualizado: {updatedAt ? time(updatedAt.toISOString()) : "cargando"}</small><button style={secondary} onClick={() => void refresh()} disabled={loading}>Actualizar ahora</button></div>
    </header>

    {!hideNavigation && <nav style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 3 }} aria-label="Secciones del panel administrativo">
      {(Object.keys(labels) as Section[]).map((key) => <button key={key} onClick={() => setSection(key)} style={{ ...secondary, whiteSpace: "nowrap", background: section === key ? "#16405a" : "#142235", borderColor: section === key ? "#38bdf8" : "#33475b" }}>{labels[key]}</button>)}
    </nav>}

    {error && <div role="alert" style={{ ...panel, color: "#fda4af", borderColor: "#7f1d1d" }}>{error}</div>}
    {notice && <div role="status" style={{ ...panel, color: "#86efac" }}>{notice}</div>}
    {loading && <div style={panel}>Cargando datos administrativos seguros…</div>}

    {section === "overview" && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(155px,1fr))", gap: 10 }}>
        <Metric title="Choferes registrados" value={data.drivers.length} hint="Cuentas de conductores"></Metric>
        <Metric title="En línea" value={onlineDrivers.length} hint="Aprobados y disponibles"></Metric>
        <Metric title="Viajes activos" value={activeRides.length} hint="Solicitados o en curso"></Metric>
        <Metric title="Solicitudes por revisar" value={pendingApplications.length} hint="Altas de nuevos choferes"></Metric>
        <Metric title="Vehículos pendientes" value={pendingVehicles.length} hint="Documentación y validación"></Metric>
        <Metric title="Recargas pendientes" value={pendingTopups.length} hint="Comprobantes por verificar"></Metric>
      </div>
      <article style={panel}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}><div><h3 style={{ margin: 0 }}>Instalaciones de Ober</h3><small style={{ color: "#91a4b8" }}>Instalaciones PWA confirmadas y actividad de los últimos 30 días</small></div><Status value="pwa_analytics_active"></Status></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 10, marginTop: 14 }}>
          <Metric title="Instalaciones confirmadas" value={confirmedPwaInstalls.length} hint="Dispositivos con Ober instalada"></Metric>
          <Metric title="Activas · 30 días" value={activePwaInstalls.length} hint="Abrieron Ober instalada recientemente"></Metric>
          <Metric title="Android" value={pwaPlatformCount("android")} hint="Instalaciones confirmadas"></Metric>
          <Metric title="iPhone / iPad" value={pwaPlatformCount("ios")} hint="Instalaciones confirmadas"></Metric>
          <Metric title="Computadora" value={pwaPlatformCount("desktop")} hint="Instalaciones confirmadas"></Metric>
        </div>
        <small style={{ display: "block", color: "#71869c", marginTop: 10 }}>El conteo comienza cuando se publique esta actualización; no es posible recuperar instalaciones anteriores que nunca se registraron.</small>
      </article>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 12 }}>
        <article style={panel}><h3 style={{ marginTop: 0 }}>Cola de trabajo</h3>{[
          ["Solicitudes de chofer", pendingApplications.length, "drivers"],
          ["Documentos pendientes", pendingDocuments.length, "drivers"],
          ["Vehículos por aprobar", pendingVehicles.length, "vehicles"],
          ["Recargas sin verificar", pendingTopups.length, "payments"]
        ].map(([label, count, target]) => <button key={String(target)} onClick={() => setSection(target as Section)} style={{ ...secondary, display: "flex", justifyContent: "space-between", width: "100%", margin: "7px 0", textAlign: "left" }}><span>{label}</span><b>{count}</b></button>)}</article>
        <article style={panel}><h3 style={{ marginTop: 0 }}>Actividad reciente</h3>{data.rides.slice(0, 5).map((ride) => <div key={ride["id"]} style={{ padding: "9px 0", borderBottom: "1px solid #223246" }}><div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b style={{ fontSize: 12 }}>{services[ride["service_code"]] || statusLabel(ride["service_code"])}</b><Status value={ride["status"]}></Status></div><small style={{ display: "block", color: "#91a4b8", marginTop: 4 }}>{ride["pickup_label"]} → {ride["destination_label"]}</small><small style={{ color: "#647b91" }}>{time(ride["requested_at"])}</small></div>)}</article>
      </div>
    </>}

    {section === "drivers" && <>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 170px", gap: 9 }}><input aria-label="Buscar chofer" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre o ID" style={field}></input><select value={filter} onChange={(e) => setFilter(e.target.value)} style={field}><option value="all">Todos</option><option value="pending">Pendientes</option><option value="approved">Aprobados</option><option value="rejected">Rechazados</option><option value="suspended">Suspendidos</option></select></div>
      {filteredDrivers.map((driver) => {
        const app = data.applications.find((x) => x["user_id"] === driver["user_id"]);
        const profile = data.profiles.find((x) => x["id"] === driver["user_id"]);
        const docs = data.documents.filter((x) => x["driver_user_id"] === driver["user_id"]);
        const latestDocuments = new Map<string, Row>();
        for (const document of docs) {
          if (!latestDocuments.has(String(document["document_type"]))) latestDocuments.set(String(document["document_type"]), document);
        }
        const documentsApproved = requiredDriverDocuments.every((type) => {
          const document = latestDocuments.get(type);
          return document?.["status"] === "approved" && (!document["expires_at"] || String(document["expires_at"]) >= new Date().toISOString().slice(0, 10));
        });
        const vehicleApproved = data.vehicles.some((vehicle) =>
          vehicle["driver_user_id"] === driver["user_id"] &&
          Boolean(String(vehicle["make"] || "").trim()) &&
          Boolean(String(vehicle["model"] || "").trim()) &&
          Number(vehicle["model_year"]) >= 1900 && Number(vehicle["model_year"]) <= new Date().getFullYear() + 1 &&
          Boolean(String(vehicle["color"] || "").trim()) &&
          Boolean(String(vehicle["registration_number"] || "").trim())
        );
        const canActivateAccount = Boolean(app && app["status"] !== "approved" && !driver["archived_at"] && documentsApproved && vehicleApproved);
        const wallet = data.wallets.find((x) => x["driver_user_id"] === driver["user_id"]);
        return <article key={driver["user_id"]} style={panel}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><div><b>{profileName(driver["user_id"], data.profiles, data.applications)}</b><small style={{ display: "block", color: "#91a4b8", marginTop: 4 }}>{driver["phone_number"] || profile?.["phone_e164"] || "Sin teléfono"} · {driver["country_code"]} · {services[app?.["requested_service"]] || app?.["requested_service"] || "Servicio pendiente"}</small><small style={{ color: "#647b91" }}>{driver["user_id"]}</small></div><Status value={driver["archived_at"] ? "archived" : driver["onboarding_status"]}></Status></div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}><span style={{ color: "#9fb2c5", fontSize: 12 }}>Vehículos: {data.vehicles.filter((v) => v["driver_user_id"] === driver["user_id"]).length}</span><span style={{ color: "#9fb2c5", fontSize: 12 }}>Documentos aprobados: {docs.filter((d) => d["status"] === "approved").length}/{docs.length}</span><span style={{ color: "#9fb2c5", fontSize: 12 }}>Saldo: {wallet ? amount(wallet["balance_minor"], wallet["currency_code"], minorUnit(wallet["currency_code"], data.currencies)) : "Sin billetera"}</span><span style={{ color: "#9fb2c5", fontSize: 12 }}>Viajes: {driver["completed_trips"] || 0}</span></div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <button style={primary} onClick={() => { setSelectedDriverId(selectedDriverId === driver["user_id"] ? null : driver["user_id"]); setReviewNote(""); }}>{selectedDriverId === driver["user_id"] ? "Cerrar expediente único" : "Abrir expediente completo"}</button>
            {canActivateAccount && app && <button style={primary} disabled={!!busy} onClick={() => void rpc("ober_admin_review_driver_application", { p_application_id: app["id"], p_status: "approved", p_reason: null }, "Cuenta activada. El conductor puede conectarse y tiene 48 horas para completar los documentos restantes.")}>Activar cuenta</button>}
            {app && app["status"] !== "approved" && !driver["archived_at"] && !canActivateAccount && <span style={{ color: "#fbbf24", fontSize: 12, alignSelf: "center" }}>Para activar: revisar y aprobar las fotos frontal/lateral y verificar los datos del vehículo.</span>}
            {!driver["archived_at"] && <button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_admin_set_driver_status", { p_driver_user_id: driver["user_id"], p_status: "suspended", p_reason: "Suspensión administrativa" }, "Chofer suspendido.")}>Banear / suspender</button>}
            {!driver["archived_at"] && <button style={secondary} disabled={!!busy} onClick={() => { if (window.confirm("¿Retirar este chofer de la flota? La cuenta y su historial quedarán archivados, sin borrar los registros.")) void rpc("ober_admin_archive_driver", { p_driver_user_id: driver["user_id"], p_reason: "Retirado de la flota por administración" }, "Chofer retirado de la flota; historial conservado."); }}>Retirar de la flota</button>}
            {driver["archived_at"] && <button style={primary} disabled={!!busy} onClick={() => void rpc("ober_admin_restore_driver", { p_driver_user_id: driver["user_id"] }, "Cuenta restaurada; queda pendiente de nueva aprobación.")}>Restaurar cuenta</button>}
            {app && app["status"] !== "rejected" && <button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_admin_review_driver_application", { p_application_id: app["id"], p_status: "rejected", p_reason: "Solicitud rechazada por administración." }, "Solicitud rechazada.")}>Rechazar solicitud</button>}
          </div>
          {selectedDriverId === driver["user_id"] && <section style={{ ...panel, marginTop: 14, borderColor: "#38bdf8", display: "grid", gap: 14 }}>
            <header><b style={{ fontSize: 17 }}>Expediente integral del conductor</b><p style={{ color: "#91a4b8", margin: "5px 0", fontSize: 12 }}>Toda la validación de identidad, vehículo y pagos en esta misma vista. ID: {driver["user_id"]}</p></header>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 10 }}>
              <div><small style={{ color: "#91a4b8" }}>Nombre legal</small><b style={{ display: "block" }}>{app?.["legal_name"] || profile?.["display_name"] || "No registrado"}</b></div>
              <div><small style={{ color: "#91a4b8" }}>Teléfono</small><b style={{ display: "block" }}>{driver["phone_number"] || profile?.["phone_e164"] || "No registrado"}</b></div>
              <div><small style={{ color: "#91a4b8" }}>País / ciudad</small><b style={{ display: "block" }}>{driver["country_code"]} · {app?.["city_id"] || "Ciudad no indicada"}</b></div>
              <div><small style={{ color: "#91a4b8" }}>Servicio solicitado</small><b style={{ display: "block" }}>{services[app?.["requested_service"]] || app?.["requested_service"] || "—"}</b></div>
              <div><small style={{ color: "#91a4b8" }}>Solicitud</small><Status value={app?.["status"] || driver["onboarding_status"]}></Status></div>
              <div><small style={{ color: "#91a4b8" }}>Registro</small><b style={{ display: "block" }}>{time(app?.["submitted_at"] || driver["created_at"])}</b></div>
            </div>
            <div><h4 style={{ margin: "0 0 8px" }}>Documentos personales y fotografías</h4>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 8 }}>
                {docs.map((doc) => <article key={doc["id"]} style={{ ...panel, padding: 10 }}>
                  <b>{String(doc["document_type"] || "Documento").replaceAll("_"," ")}</b><div style={{ margin: "6px 0" }}><Status value={doc["status"]}></Status></div>
                  <small style={{ color: "#91a4b8" }}>Enviado: {time(doc["created_at"])} {doc["expires_at"] ? "· Vence: " + doc["expires_at"] : ""}</small>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    <button style={secondary} onClick={() => void openPrivateFile(doc["storage_path"])}>Ver archivo</button>
                    {doc["status"] === "pending" && <><button style={primary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_document", { p_document_id: doc["id"], p_status: "approved", p_reason: null }, "Documento aprobado.")}>Aprobar</button><button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_document", { p_document_id: doc["id"], p_status: "rejected", p_reason: "Documento ilegible o incompleto. Sustitúyelo desde tu panel de conductor." }, "Documento rechazado; el conductor puede sustituirlo.")}>Solicitar reemplazo</button></>}
                  </div>
                </article>)}
                {docs.length === 0 && <p style={{ color: "#fbbf24" }}>Todavía no ha enviado documentos.</p>}
              </div>
            </div>
            <div><h4 style={{ margin: "0 0 8px" }}>Vehículos registrados</h4>
              {data.vehicles.filter(v => v["driver_user_id"] === driver["user_id"]).map(v => <article key={v["id"]} style={{ ...panel, padding: 11, marginBottom: 8 }}>
                <b>{v["make"] || "Marca pendiente"} {v["model"] || ""} {v["model_year"] || ""}</b><p style={{ margin: "5px 0", color: "#91a4b8", fontSize: 12 }}>{v["registration_number"] || "Sin matrícula"} · {v["color"] || "Color no indicado"} · {services[v["service_code"]] || v["service_code"]}</p>
                <Status value={v["verification_status"]}></Status>
                <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 8 }}>
                  {v["verification_status"] === "pending" && <><button style={primary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: v["id"], p_status: "approved", p_active: true }, "Vehículo aprobado y habilitado.")}>Aprobar vehículo</button><button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: v["id"], p_status: "rejected", p_active: false }, "Vehículo rechazado.")}>Rechazar vehículo</button></>}
                  {v["verification_status"] === "approved" && <button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: v["id"], p_status: "suspended", p_active: false }, "Vehículo suspendido.")}>Desactivar vehículo</button>}
                </div>
              </article>)}
              {data.vehicles.filter(v => v["driver_user_id"] === driver["user_id"]).length === 0 && <p style={{ color: "#fbbf24" }}>No ha registrado vehículo.</p>}
            </div>
            <div style={{ ...panel, padding: 11 }}>
              <b>Recargas: gestión independiente</b>
              <p style={{ margin: "6px 0 0", color: "#91a4b8", fontSize: 12 }}>Los comprobantes de recarga no forman parte de este expediente ni intervienen en la aprobación o activación de la cuenta. Administración revisa los pagos únicamente desde la sección Finanzas, cuando el conductor solicite una recarga después de ser aprobado.</p>
            </div>
            <div><h4 style={{ margin: "0 0 8px" }}>Solicitar correcciones o documentos adicionales</h4>
              <textarea value={reviewNote} onChange={e => setReviewNote(e.target.value)} placeholder="Indica exactamente qué documento debe corregir o enviar…" rows={3} style={{ ...field, resize: "vertical" }}/>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                {app && <button style={primary} disabled={!!busy || reviewNote.trim().length < 5} onClick={() => void rpc("ober_admin_request_driver_documents", { p_application_id: app["id"], p_note: reviewNote.trim() }, "Solicitud de documentos adicionales registrada.")}>Solicitar más documentos</button>}
                {app && app["status"] !== "approved" && <button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_admin_review_driver_application", { p_application_id: app["id"], p_status: "rejected", p_reason: reviewNote.trim() || "Solicitud rechazada por administración." }, "Solicitud rechazada.")}>Rechazar solicitud</button>}
              </div>
            </div>
          </section>}
          <details style={{ marginTop: 12 }}><summary style={{ cursor: "pointer", color: "#7dd3fc" }}>Revisar expediente · {docs.length} documentos</summary><div style={{ display: "grid", gap: 7, marginTop: 10 }}>{docs.map((doc) => <div key={doc["id"]} style={{ ...panel, padding: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}><span><b style={{ fontSize: 12 }}>{doc["document_type"].replaceAll("_", " ")}</b><small style={{ display: "block", color: "#71869c" }}>Enviado {time(doc["created_at"])} {doc["expires_at"] ? "· Vence " + time(doc["expires_at"]) : ""}</small><Status value={doc["status"]}></Status></span><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><button style={secondary} onClick={() => void openPrivateFile(doc["storage_path"])}>Abrir</button>{doc["status"] === "pending" && <><button style={primary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_document", { p_document_id: doc["id"], p_status: "approved", p_reason: null }, "Documento aprobado.")}>Aprobar</button><button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_document", { p_document_id: doc["id"], p_status: "rejected", p_reason: "Documento ilegible o incompleto. Vuelve a enviarlo." }, "Documento rechazado.")}>Rechazar</button></>}</div></div>)}</div></details>
        </article>;
      })}
      {filteredDrivers.length === 0 && !loading && <div style={panel}>No hay choferes que coincidan con la búsqueda.</div>}
    </>}

    {section === "vehicles" && <>
      <h3 style={{ margin: 0 }}>Control de flota · {data.vehicles.length} vehículos</h3>
      {data.vehicles.map((vehicle) => <article key={vehicle["id"]} style={panel}><div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><b>{vehicle["make"]} {vehicle["model"]} {vehicle["model_year"] || ""}</b><Status value={vehicle["verification_status"]}></Status></div><p style={{ color: "#91a4b8", fontSize: 12, margin: "6px 0" }}>{vehicle["registration_number"]} · {vehicle["color"] || "Color no indicado"} · {services[vehicle["service_code"]] || vehicle["service_code"]}</p><small style={{ color: "#647b91" }}>{profileName(vehicle["driver_user_id"], data.profiles, data.applications)} · {vehicle["driver_user_id"]}</small><div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>{vehicle["verification_status"] === "pending" && <><button style={primary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: vehicle["id"], p_status: "approved", p_active: true }, "Vehículo aprobado y habilitado.")}>Aprobar vehículo</button><button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: vehicle["id"], p_status: "rejected", p_active: false }, "Vehículo rechazado.")}>Rechazar</button></>}{vehicle["verification_status"] === "approved" && <button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_review_driver_vehicle", { p_vehicle_id: vehicle["id"], p_status: "suspended", p_active: false }, "Vehículo suspendido.")}>Desactivar vehículo</button>}</div></article>)}
      {data.vehicles.length === 0 && <div style={panel}>Todavía no hay vehículos registrados.</div>}
    </>}

    {section === "dispatch" && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 10 }}><Metric title="Viajes en curso" value={activeRides.length} hint="Todos los servicios"></Metric><Metric title="Choferes disponibles" value={onlineDrivers.length} hint="Con aprobación vigente"></Metric><Metric title="Vehículos disponibles" value={availableVehicles.length} hint="Aprobados y activos"></Metric><Metric title="Ubicaciones recientes" value={activeLocations.length} hint="Últimos 2 minutos"></Metric></div>
      <h3 style={{ margin: 0 }}>Taxis y vehículos disponibles ahora</h3>
      {availableVehicles.map((vehicle) => {
        const driver = onlineDrivers.find((x) => x["user_id"] === vehicle["driver_user_id"]);
        const profile = data.profiles.find((x) => x["id"] === vehicle["driver_user_id"]);
        const location = data.locations.find((x) => x["driver_user_id"] === vehicle["driver_user_id"]);
        return <article key={vehicle["id"]} style={panel}><div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><b>{profileName(vehicle["driver_user_id"], data.profiles, data.applications)}</b><Status value="available"></Status></div><p style={{ color: "#91a4b8", fontSize: 12, margin: "6px 0" }}>{vehicle["make"]} {vehicle["model"]} · {vehicle["registration_number"]} · {services[vehicle["service_code"]] || vehicle["service_code"]}</p><small style={{ color: "#71869c" }}>{profile?.["phone_e164"] || "Sin teléfono"} · {driver?.["country_code"]}</small>{location && <p style={{ fontSize: 12, color: "#93c5fd" }}>GPS {Number(location["latitude"]).toFixed(5)}, {Number(location["longitude"]).toFixed(5)} · {time(location["recorded_at"])}</p>}</article>;
      })}
      {availableVehicles.length === 0 && <div style={panel}>No hay vehículos aprobados y disponibles en este momento.</div>}
      <h3 style={{ margin: "12px 0 0" }}>Viajes y rutas activas</h3>
      {activeRides.map((ride) => {
        const location = data.locations.find((x) => x["driver_user_id"] === ride["driver_user_id"]);
        return <article key={ride["id"]} style={panel}><div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>{services[ride["service_code"]] || ride["service_code"]}</b><Status value={ride["status"]}></Status></div><p style={{ margin: "8px 0 3px", fontSize: 13 }}>{ride["pickup_label"]} → {ride["destination_label"]}</p><small style={{ color: "#71869c" }}>{ride["country_code"]} · {time(ride["requested_at"])} · {ride["driver_user_id"] ? profileName(ride["driver_user_id"], data.profiles, data.applications) : "Buscando chofer"}</small>{location && <p style={{ fontSize: 12, color: "#93c5fd" }}>GPS {Number(location["latitude"]).toFixed(5)}, {Number(location["longitude"]).toFixed(5)} · {time(location["recorded_at"])}</p>}</article>;
      })}
      <h3 style={{ margin: "12px 0 0" }}>Flota con GPS reciente</h3>
      {activeLocations.map((location) => <article key={location["driver_user_id"]} style={{ ...panel, padding: 12, display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><div><b>{profileName(location["driver_user_id"], data.profiles, data.applications)}</b><small style={{ display: "block", color: "#71869c" }}>Velocidad: {location["speed_mps"] == null ? "—" : (Number(location["speed_mps"]) * 3.6).toFixed(0) + " km/h"} · {time(location["recorded_at"])}</small></div></article>)}
      {activeRides.length === 0 && <div style={panel}>No hay viajes activos en este momento.</div>}
    </>}

    {section === "payments" && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 10 }}><Metric title="Recargas pendientes" value={pendingTopups.length} hint="Revisión manual requerida"></Metric><Metric title="Choferes con billetera" value={data.wallets.length} hint="Saldos registrados"></Metric><Metric title="Documentos pendientes" value={pendingDocuments.length} hint="Expedientes por validar"></Metric></div>
      <h3 style={{ margin: 0 }}>Aprobar recargas de crédito</h3>
      {pendingTopups.map((topup) => <article key={topup["id"]} style={panel}><b>{amount(topup["amount_minor"], topup["currency_code"], minorUnit(topup["currency_code"], data.currencies))}</b><small style={{ display: "block", color: "#91a4b8" }}>{profileName(topup["driver_user_id"], data.profiles, data.applications)} · {time(topup["created_at"])}</small><small style={{ display: "block", color: "#71869c" }}>Referencia: {topup["reference"] || "No indicada"} · Estado: {topup["status"]}</small><div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>{topup["proof_path"] && <button style={secondary} onClick={() => void openPrivateFile(topup["proof_path"])}>Ver comprobante</button>}<button style={primary} disabled={!!busy} onClick={() => void rpc("ober_apply_wallet_topup", { p_request_id: topup["id"], p_approve: true, p_note: "Pago verificado por administración" }, "Recarga aprobada y saldo acreditado.")}>Aprobar y acreditar</button><button style={secondary} disabled={!!busy} onClick={() => void rpc("ober_apply_wallet_topup", { p_request_id: topup["id"], p_approve: false, p_note: "Comprobante rechazado por administración" }, "Recarga rechazada.")}>Rechazar</button></div></article>)}
      {pendingTopups.length === 0 && <div style={panel}>No hay solicitudes de recarga pendientes.</div>}
    </>}
  </section>;
}
