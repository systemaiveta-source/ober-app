import { AdminApplicationAccess } from "./AdminApplicationAccess";
import { CountryAdminAssignments } from "./CountryAdminAssignments";
import { CountryOperationsDashboard } from "./CountryOperationsDashboard";
import { InternationalControlCenter } from "./InternationalControlCenter";
import { fetchCountryAdminScopes, fetchIsSuperAdmin } from "../lib/roles";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";
import { toSpanishMessage } from "../lib/locale";
import { notifyAdminDecision } from "../lib/email-events";
import { DriverOperations } from "./DriverOperations";
import { DriverAssistancePanel } from "./DriverAssistancePanel";
import { AdminControlCenter } from "./AdminControlCenter";
import { CountryManagement } from "./CountryManagement";
import { ExternalDeliveryPricing } from "./ExternalDeliveryPricing";
import { AdminFinanceDashboard } from "./AdminFinanceDashboard";
import { GlobalFleetMonitor } from "./GlobalFleetMonitor";
import { OberAdminEmailCenter } from "./OberAdminEmailCenter";
import { OberMillasAdmin } from "./OberMillasAdmin";
import { OberCorporateAdmin } from "./OberCorporateAdmin";
import "./OberAdminDashboard.css";

type Row = Record<string, any>;
type Section = "overview" | "international" | "markets" | "country-admins" | "fares" | "drivers" | "onboarding" | "fleet" | "trips" | "users" | "topups" | "finance" | "finance-config" | "delivery-pricing" | "global-monitor" | "emails" | "millas" | "corporate";
const navigation: { id: Section; label: string; icon: string }[] = [
  { id: "overview", label: "Resumen", icon: "▦" },
  { id: "international", label: "Centro de control internacional", icon: "🌐" },
  { id: "markets", label: "Países y servicios", icon: "◎" },
  { id: "country-admins", label: "Administradores nacionales", icon: "♙" },
  { id: "fares", label: "Tarifas por categoría", icon: "💲" },
  { id: "drivers", label: "Choferes y pagos", icon: "♙" },
  { id: "onboarding", label: "Registro y expedientes", icon: "▤" },
  { id: "fleet", label: "Flota y vehículos", icon: "▱" },
  { id: "global-monitor", label: "Monitoreo mundial en vivo", icon: "🌐" },
  { id: "trips", label: "Viajes y rutas", icon: "⌁" },
  { id: "users", label: "Usuarios", icon: "◎" },
  { id: "topups", label: "Comprobantes de pago", icon: "↥" },
  { id: "finance", label: "Finanzas y movimientos", icon: "$" },
  { id: "finance-config", label: "Métodos y comisiones", icon: "⚙" },
  { id: "delivery-pricing", label: "Tarifas de entregas", icon: "🚚" },
  { id: "emails", label: "Centro de correos", icon: "✉" },
  { id: "millas", label: "Ober Millas", icon: "✦" },
  { id: "corporate", label: "Ober Corporativo", icon: "▣" },
];
const statusLabel: Record<string, string> = {
  pending: "Pendiente", under_review: "En revisión", approved: "Aprobado",
  rejected: "Rechazado", suspended: "Suspendido", offline: "Desconectado",
  available: "Disponible", online: "En línea", on_trip: "En viaje",
  requested: "Solicitado", searching: "Buscando chofer", accepted: "Aceptado",
  driver_arriving: "Chofer en camino", in_progress: "En curso", completed: "Completado",
  cancelled: "Cancelado", no_driver: "Sin conductor",
};
const serviceLabel: Record<string, string> = { taxi: "Taxi", moto_taxi: "Mototaxi", delivery: "Entregas", package: "Envíos" };
const money = (minor: number, currency = "NIO", exponent = 2) => {
  const places = Math.max(0, Math.min(6, exponent));
  const divisor = 10 ** places;
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: places, maximumFractionDigits: places }).format((Number(minor) || 0) / divisor); }
  catch { return `${(Number(minor) || 0) / divisor} ${currency}`; }
};
const date = (value?: string) => value ? new Date(value).toLocaleString("es-NI", { dateStyle: "medium", timeStyle: "short" }) : "—";


export function OberAdminDashboard({ session, onOpenUserApp, onOpenDriverApp }: { session: OberSession | null; onOpenUserApp?: () => void; onOpenDriverApp?: () => void }) {
  const [access, setAccess] = useState<{ kind: "loading" | "super" | "country" | "error"; countryCodes?: string[] }>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    if (!session) { setAccess({ kind: "error" }); return () => { active = false; }; }
    setAccess({ kind: "loading" });
    (async () => {
      try {
        if (await fetchIsSuperAdmin(session)) {
          if (active) setAccess({ kind: "super" });
          return;
        }
        const countryCodes = await fetchCountryAdminScopes(session);
        if (active) setAccess(countryCodes.length ? { kind: "country", countryCodes } : { kind: "error" });
      } catch {
        if (active) setAccess({ kind: "error" });
      }
    })();
    return () => { active = false; };
  }, [session?.user.id, session?.access_token]);

  if (!session) return <div role="alert">Inicia sesión con una cuenta administradora.</div>;
  if (access.kind === "loading") return <div role="status">Verificando el alcance administrativo…</div>;
  if (access.kind === "country") return <CountryOperationsDashboard session={session} countryCodes={access.countryCodes || []} />;
  if (access.kind === "super") return <SuperAdminDashboard session={session} {...(onOpenUserApp ? { onOpenUserApp } : {})} {...(onOpenDriverApp ? { onOpenDriverApp } : {})} />;
  return <div role="alert">No se pudo verificar el alcance de esta cuenta. Solicita al superadministrador que revise tu asignación.</div>;
}

function SuperAdminDashboard({ session, onOpenUserApp, onOpenDriverApp }: { session: OberSession | null; onOpenUserApp?: () => void; onOpenDriverApp?: () => void }) {
  const [section, setSection] = useState<Section>("overview");
  const [data, setData] = useState<Record<string, Row[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [topupActionBusy, setTopupActionBusy] = useState<string | null>(null);
  const [topupNotice, setTopupNotice] = useState("");
  const [topupView, setTopupView] = useState<"pending" | "approved" | "rejected">("pending");
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setError("");
    const { url, key } = supabaseConfig();
    const currentSession = await getCurrentSession();
    if (!currentSession) throw new Error("La sesión administrativa necesita reconectarse. Conservamos los datos mientras se recupera.");
    const authorizedFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const send = (token: string) => {
        const headers = new Headers(init.headers);
        headers.set("apikey", key);
        headers.set("Authorization", "Bearer " + token);
        return fetch(input, { ...init, headers, cache: "no-store" });
      };
      let token = currentSession.access_token;
      let response = await send(token);
      if (response.status === 401) {
        const renewed = await getCurrentSession(true, token);
        if (!renewed) return response;
        token = renewed.access_token;
        response = await send(token);
      }
      return response;
    };
    const tables: Record<string, string> = {
      profiles: "profiles?select=id,display_name,phone_e164,country_code,preferred_currency_code,created_at&order=created_at.desc",
      currencies: "currencies?select=code,minor_unit&is_enabled=eq.true",
      countries: "countries?select=code,name,default_currency_code,is_enabled&order=name.asc",
      roles: "user_roles?select=user_id,role,country_code,city_id",
      applications: "driver_applications?select=id,user_id,country_code,city_id,requested_service,status,legal_name,submitted_at&order=submitted_at.desc&limit=300",
      documents: "driver_documents?select=id,driver_user_id,document_type,status,expires_at,created_at&order=created_at.desc&limit=500",
      drivers: "driver_profiles?select=*&order=created_at.desc",
      vehicles: "driver_vehicles?select=*&order=created_at.desc&limit=300",
      locations: "driver_live_locations?select=driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id&order=recorded_at.desc&limit=300",
      rides: "ride_requests?select=*&order=requested_at.desc&limit=5000",
      wallets: "driver_wallets?select=driver_user_id,currency_code,balance_minor,balance_usdt_micro,updated_at&order=updated_at.desc",
      ledger: "wallet_transactions?select=*&order=created_at.desc&limit=5000",
      topups: "wallet_topup_requests?select=*&order=created_at.desc",
      methods: "platform_payment_methods?select=id,country_code,name,payment_type,currency_code,is_active&order=sort_order.asc",
      commissionRates: "platform_commissions?select=country_code,service_code,commission_bps,minimum_commission_minor,is_active",
      pwaInstalls: "ober_pwa_installations?select=install_id,platform,install_confirmed,first_installed_at,last_seen_at&order=first_installed_at.desc&limit=10000",
    };
    const entries = await Promise.all(Object.entries(tables).map(async ([name, path]) => {
      const paged = ["profiles", "drivers", "rides", "wallets", "ledger", "topups"].includes(name);
      if (paged) {
        const all: Row[] = [];
        for (let offset = 0; offset < 100000; offset += 1000) {
          const response = await authorizedFetch(`${url}/rest/v1/${path}`, {
            headers: { Accept: "application/json", Range: `${offset}-${offset + 999}` },
          });
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(toSpanishMessage(body?.message || body?.hint, `No se pudo cargar ${name} (${response.status}).`));
          }
          const page: Row[] = await response.json();
          all.push(...page);
          if (page.length < 1000) break;
        }
        return [name, all] as const;
      }
      const response = await authorizedFetch(`${url}/rest/v1/${path}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(toSpanishMessage(body?.message || body?.hint, `No se pudo cargar ${name} (${response.status}).`));
      }
      return [name, await response.json()] as const;
    }));
    const directoryResponse = await authorizedFetch(`${url}/functions/v1/admin-user-directory`, {
      headers: { Accept: "application/json" },
    });
    const directoryBody = await directoryResponse.json().catch(() => ({}));
    if (!directoryResponse.ok) throw new Error(toSpanishMessage(directoryBody?.error, "No se pudo cargar el directorio de correos."));
    entries.push(["directory", Array.isArray(directoryBody.users) ? directoryBody.users : []] as const);
    setData(Object.fromEntries(entries));
    setLastUpdated(new Date());
    setLoading(false);
  }, [session?.access_token]);

  useEffect(() => {
    if (!session) { setLoading(false); return; }
    let active = true;
    let inFlight = false;
    let timer: number | undefined;
    const run = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try { await load(); }
      catch (e) { if (active) setError(toSpanishMessage(e, "No se pudo actualizar el back office. Se conservan los últimos datos válidos y se reintentará automáticamente.")); }
      finally { if (active) { setLoading(false); inFlight = false; } }
    };
    const resume = () => { if (document.visibilityState === "visible" && navigator.onLine) void run(); };
    void run();
    timer = window.setInterval(() => { if (active && document.visibilityState === "visible" && navigator.onLine) void run(); }, 20000);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [load, session?.user.id]);

  const profiles = data["profiles"] ?? [];
  const roles = data["roles"] ?? [];
  const drivers = data["drivers"] ?? [];
  const vehicles = data["vehicles"] ?? [];
  const rides = data["rides"] ?? [];
  const locations = data["locations"] ?? [];
  const wallets = data["wallets"] ?? [];
  const currencies = data["currencies"] ?? [];
  // Los importes de billetera están almacenados en unidades menores: NIO usa centavos y USDT micro-unidades.
  // No depender de currencies.minor_unit para estas dos monedas, porque una configuración incorrecta
  // de esa tabla puede mostrar 70,724 centavos como C$70,724 en vez de C$707.24.
  const exponentFor = (code: string) => code === "NIO" ? 2 : code === "USDT" ? 6 : Number(currencies.find(c => c["code"] === code)?.["minor_unit"] ?? 2);
  // "Crédito en circulación" representa fondos disponibles de los choferes.
  // Los saldos negativos son deuda individual y no deben restarse del dinero
  // positivo que otros conductores mantienen en sus billeteras.
  const balanceGroups = wallets.reduce((acc: Record<string, number>, w) => {
    const localCode = w["currency_code"] || "NIO";
    const localBalance = Number(w["balance_minor"] || 0);
    const usdtBalance = Number(w["balance_usdt_micro"] || 0);
    if (localBalance > 0) acc[localCode] = (acc[localCode] || 0) + localBalance;
    if (usdtBalance > 0) acc["USDT"] = (acc["USDT"] || 0) + usdtBalance;
    return acc;
  }, {});
  const walletTotals = Object.entries(balanceGroups).map(([code, amount]) => {
    const places = code === "NIO" ? 2 : code === "USDT" ? 6 : Math.max(0, Math.min(6, exponentFor(code)));
    const formattedAmount = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: places,
      maximumFractionDigits: places,
      useGrouping: true,
    }).format(amount / (10 ** places));
    const currencyLabel = code === "NIO" ? "C$" : code === "USDT" ? "" : `${code} `;
    const currencySuffix = code === "USDT" ? " USDT" : "";
    return `${currencyLabel}${formattedAmount}${currencySuffix}`;
  }).join(" · ");
  const ledger = data["ledger"] ?? [];
  const topups = data["topups"] ?? [];
  const pendingDocs = (data["documents"] ?? []).filter(d => d["status"] === "pending").length;
  const approvedDriverRows = drivers.filter(d => d["onboarding_status"] === "approved" && !d["archived_at"]);
  const approvedDrivers = approvedDriverRows.length;
  const onlineDriverRows = approvedDriverRows.filter(d => d["availability_status"] === "available");
  const onlineDrivers = onlineDriverRows.length;
  const availableVehicles = vehicles.filter(v => v["verification_status"] === "approved" && v["is_active"] && onlineDriverRows.some(d => d["user_id"] === v["driver_user_id"])).length;
  const activeRides = rides.filter(r => ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(r["status"]));
  const pendingTopups = topups.filter(t => !["approved", "rejected"].includes(t["status"]));
  const approvedTopups = topups.filter(t => t["status"] === "approved");
  const rejectedTopups = topups.filter(t => t["status"] === "rejected");
  const confirmedPwaInstalls = (data["pwaInstalls"] ?? []).filter(x => x["install_confirmed"] === true);
  const activePwaInstalls = confirmedPwaInstalls.filter(x => Date.now() - new Date(x["last_seen_at"]).getTime() <= 30 * 24 * 60 * 60 * 1000);
  const pwaPlatformCount = (platform: string) => confirmedPwaInstalls.filter(x => x["platform"] === platform).length;
  const visibleTopups = topupView === "pending" ? pendingTopups : topupView === "approved" ? approvedTopups : rejectedTopups;
  const directory = data["directory"] ?? [];
  const filteredDirectory = useMemo(() => directory.filter(p => !query || [p["email"],p["display_name"],p["phone_e164"],p["id"],p["country_code"],...(p["roles"] ?? [])].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase())), [directory, query]);
  const driverAccounts = filteredDirectory.filter(p => (p["roles"] ?? []).includes("driver") || p["driver"]);
  const userAccounts = filteredDirectory;
  const historyRides = useMemo(() => rides.filter(r => !query || [r["id"],r["pickup_label"],r["destination_label"],r["customer_user_id"],r["driver_user_id"],r["status"]].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase())).slice(0,100), [rides, query]);
  const profileName = (id?: string | null) => profiles.find(p => p["id"] === id)?.["display_name"] || (id ? `${id.slice(0, 8)}…` : "Sin asignar");
  const roleName = (id: string) => roles.filter(r => r["user_id"] === id).map(r => r["role"]).join(", ") || "customer";
  const liveFor = (id: string) => locations.find(l => l["driver_user_id"] === id);
  const status = (value?: string) => <span className={`ober-status ${value === "approved" || value === "completed" || value === "available" ? "is-good" : value === "pending" || value === "searching" || value === "requested" ? "is-wait" : value === "suspended" || value === "rejected" || value === "cancelled" ? "is-bad" : ""}`}>{statusLabel[value || ""] || value || "Sin estado"}</span>;
  const topupDriver = (id: string) => directory.find(p => p["id"] === id);
  const topupProfile = (id: string) => profiles.find(p => p["id"] === id);
  const topupDriverDetails = (id: string) => drivers.find(d => d["user_id"] === id);
  const topupVehicles = (id: string) => vehicles.filter(v => v["driver_user_id"] === id);
  const topupMethod = (id: string) => (data["methods"] ?? []).find(m => m["id"] === id);
  const openTopupProof = async (path: string) => {
    if (!session || !path) return;
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(`${url}/storage/v1/object/sign/ober-driver-private/${path}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 600 }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.signedURL) throw new Error(body.message || "No se pudo abrir el comprobante.");
      window.open(body.signedURL.startsWith("http") ? body.signedURL : `${url}/storage/v1${body.signedURL}`, "_blank", "noopener,noreferrer");
    } catch (e) { setTopupNotice(toSpanishMessage(e, "No se pudo abrir el comprobante.")); }
  };
  const reviewTopupFromDashboard = async (id: string, approve: boolean) => {
    if (!session || topupActionBusy) return;
    setTopupActionBusy(id);
    setTopupNotice(approve ? "Conectando con Ober para validar y acreditar la recarga…" : "Procesando el rechazo del comprobante…");
    try {
      const { url, key } = supabaseConfig();
      let activeSession = await getCurrentSession(true, session.access_token);
      if (!activeSession?.access_token) {
        throw new Error("La sesión administrativa venció. Vuelve a iniciar sesión e inténtalo nuevamente.");
      }
      const sendDecision = (token: string) => fetch(`${url}/rest/v1/rpc/ober_apply_wallet_topup`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_request_id: id, p_approve: approve, p_note: null }),
        cache: "no-store",
      });
      let response = await sendDecision(activeSession.access_token);
      if (response.status === 401) {
        const renewed = await getCurrentSession(true, activeSession.access_token);
        if (!renewed?.access_token) throw new Error("La sesión administrativa venció. Vuelve a iniciar sesión e inténtalo nuevamente.");
        activeSession = renewed;
        response = await sendDecision(activeSession.access_token);
      }
      const rawBody = await response.text();
      let body: any = null;
      try { body = rawBody ? JSON.parse(rawBody) : null; } catch { body = { message: rawBody }; }
      if (!response.ok) {
        const message = body?.message || body?.details || body?.hint || body?.error || `Error HTTP ${response.status}: no se pudo procesar la recarga.`;
        throw new Error(message);
      }
      if (approve && body?.status !== "approved") {
        throw new Error("La base de datos no confirmó la aprobación. La recarga permanece pendiente.");
      }
      notifyAdminDecision(activeSession, "ober_apply_wallet_topup", { p_request_id: id });
      setTopupNotice(approve
        ? (body?.legacy_balance_converted
          ? "Recarga aprobada y acreditada únicamente en la billetera de la moneda seleccionada."
          : "Recarga aprobada y crédito acreditado correctamente en la billetera del chofer.")
        : "Comprobante rechazado. No se acreditó saldo.");
      try {
        await load();
      } catch {
        setTopupNotice(approve
          ? "La recarga sí fue aprobada y acreditada. Actualiza el panel para ver el saldo actualizado."
          : "El comprobante fue rechazado. Actualiza el panel para ver el estado actualizado.");
      }
    } catch (e) {
      setTopupNotice(toSpanishMessage(e, "No se pudo procesar la solicitud. No se acreditó saldo."));
    } finally {
      setTopupActionBusy(null);
    }
  };

  if (!session) return <div className="ober-admin-shell"><div className="ober-admin-empty">Inicia sesión con una cuenta administradora para acceder al back office.</div></div>;

  return <section className="ober-admin-shell">
    <aside className="ober-admin-sidebar">
      <div className="ober-admin-brand"><img className="ober-admin-mark" src="/over-logo-dark.svg" alt="Ober" /><div><b>Ober</b><small>ADMIN CONTROL CENTER</small></div></div>
      <div className="ober-admin-nav-label">OPERACIONES</div>
      {navigation.map(item => <button key={item.id} className={section === item.id ? "ober-admin-nav active" : "ober-admin-nav"} onClick={() => setSection(item.id)}><span>{item.icon}</span>{item.label}{item.id === "drivers" && (data["applications"] ?? []).filter(a => a["status"] === "pending").length > 0 && <i>{(data["applications"] ?? []).filter(a => a["status"] === "pending").length}</i>}{item.id === "topups" && pendingTopups.length > 0 && <i>{pendingTopups.length}</i>}</button>)}
      <div className="ober-admin-sidebar-foot"><span className="ober-live-dot"></span> Sistema conectado <small>Actualización automática · 20 s</small></div>
    </aside>
    <div className="ober-admin-main">
      <header className="ober-admin-topbar">
        <div><span className="ober-admin-kicker">PANEL DE ADMINISTRACIÓN</span><h1>{navigation.find(n => n.id === section)?.label || "Resumen"}</h1></div>
        <div className="ober-admin-top-actions"><span className="ober-admin-online"><i></i> Ober operativo</span><button onClick={() => void load()} disabled={loading}>↻ Actualizar</button></div>
      </header>
      <div className="ober-admin-toolbar"><label>⌕ <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar usuarios, choferes, viajes o identificadores…"></input></label><span>Última actualización: {lastUpdated ? lastUpdated.toLocaleTimeString("es-NI") : "—"}</span></div>
      {error && <div className="ober-admin-alert" role="alert">{error}<button onClick={() => void load()}>Reintentar</button></div>}
      {loading && !Object.keys(data).length && <div className="ober-admin-empty">Cargando datos operativos…</div>}
      {section === "overview" && <>
        <AdminApplicationAccess />
        <div className="ober-admin-welcome"><div><span>VISIÓN GENERAL · {new Date().toLocaleDateString("es-NI", { weekday: "long", day: "numeric", month: "long" })}</span><h2>Centro de operaciones Ober</h2><p>Supervisa movilidad, flota, conductores, usuarios y movimientos financieros desde un solo lugar.</p></div><div className="ober-admin-welcome-icon">✦</div></div>
        <div className="ober-admin-metrics">
          <Metric label="Usuarios registrados" value={directory.length} detail="Cuentas con correo de registro" icon="◎"></Metric>
          <Metric label="Choferes aprobados" value={approvedDrivers} detail={`${drivers.length} perfiles de conductor`} icon="♙"></Metric>
          <Metric label="Choferes conectados" value={onlineDrivers} detail="Disponibilidad reportada" icon="⌁"></Metric>
          <Metric label="Vehículos habilitados" value={availableVehicles} detail={`${vehicles.length} vehículos registrados`} icon="▱"></Metric>
          <Metric label="Viajes activos" value={activeRides.length} detail="Solicitudes y servicios en curso" icon="↗"></Metric>
          <Metric label="Documentos pendientes" value={pendingDocs} detail="Expedientes por revisar" icon="▤"></Metric>
          
        </div>
        <article className="ober-admin-card" style={{ marginBottom: 18 }}>
          <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">ANALÍTICA PWA</span><h3>Instalaciones de Ober</h3><p className="ober-admin-muted">Instalaciones confirmadas y actividad de los últimos 30 días.</p></div></div>
          <div className="ober-admin-status-grid">
            <div><b>{confirmedPwaInstalls.length}</b><small>Instalaciones confirmadas</small></div>
            <div><b>{activePwaInstalls.length}</b><small>Activas · 30 días</small></div>
            <div><b>{pwaPlatformCount("android")}</b><small>Android</small></div>
            <div><b>{pwaPlatformCount("ios")}</b><small>iPhone / iPad</small></div>
            <div><b>{pwaPlatformCount("desktop")}</b><small>Computadora</small></div>
          </div>
          <small className="ober-admin-muted">El conteo comienza con esta actualización; no se pueden recuperar instalaciones anteriores que nunca se registraron.</small>
        </article>
        <div className="ober-admin-grid">
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CENTRO DE DESPACHO</span><h3>Actividad de viajes</h3></div><button onClick={() => setSection("trips")}>Ver todos ↗</button></div>
            <div className="ober-admin-status-grid"><div><b>{rides.length}</b><small>Viajes totales</small></div><div><b>{activeRides.length}</b><small>Activos</small></div><div><b>{rides.filter(r=>r["status"]==="completed").length}</b><small>Completados</small></div><div><b>{rides.filter(r=>r["status"]==="cancelled").length}</b><small>Cancelados</small></div></div>
            {activeRides.slice(0,5).map(r=><div className="ober-admin-list-row" key={r["id"]}><div><b>{serviceLabel[r["service_code"]] || statusLabel[r["service_code"]] || r["service_code"]}</b><small>{r["pickup_label"]} → {r["destination_label"]}</small></div><div>{status(r["status"])}<small>{date(r["requested_at"])}</small></div></div>)}
            {!activeRides.length && <Empty text="No hay viajes activos en este momento."></Empty>}
          </article>
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CONTROL DE ACCESO</span><h3>Solicitudes de conductor</h3></div><button onClick={() => setSection("drivers")}>Gestionar ↗</button></div>
            {(data["applications"] ?? []).filter(a=>a["status"]==="pending" || a["status"]==="under_review").slice(0,5).map(a=><div className="ober-admin-list-row" key={a["id"]}><div><b>{a["legal_name"] || profileName(a["user_id"])}</b><small>{a["country_code"]} · {serviceLabel[a["requested_service"]] || a["requested_service"]}</small></div>{status(a["status"])}</div>)}
            {!(data["applications"] ?? []).some(a=>a["status"]==="pending" || a["status"]==="under_review") && <Empty text="No hay solicitudes pendientes de revisión."></Empty>}
          </article>
        </div>
        <div className="ober-admin-grid">
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">SALDOS DE CONDUCTORES</span><h3>Crédito en circulación</h3></div><button onClick={() => setSection("finance")}>Ver finanzas ↗</button></div><div className="ober-admin-balance"><b>{walletTotals || "—"}</b><small>Saldos positivos disponibles por moneda · Sin compensar deudas</small></div><p className="ober-admin-muted">{wallets.length} billeteras registradas</p></article>
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">FLOTA</span><h3>Disponibilidad actual</h3></div><button onClick={() => setSection("fleet")}>Abrir flota ↗</button></div><div className="ober-admin-status-grid"><div><b>{onlineDrivers}</b><small>Choferes en línea</small></div><div><b>{availableVehicles}</b><small>Unidades habilitadas</small></div><div><b>{locations.filter(l=>Date.now()-new Date(l["recorded_at"]).getTime()<120000 && onlineDriverRows.some(d=>d["user_id"]===l["driver_user_id"])).length}</b><small>GPS recientes</small></div></div></article>
        </div>
      </>}
      {section === "international" && session && (selectedCountryCode
        ? <div style={{ display: "grid", gap: 12 }}><button className="ober-admin-nav" style={{ width: "fit-content" }} onClick={() => setSelectedCountryCode(null)}>← Volver al Centro de control internacional</button><CountryOperationsDashboard session={session} countryCodes={[selectedCountryCode]} /></div>
        : <InternationalControlCenter session={session} onOpenCountry={(code) => setSelectedCountryCode(code)} />)}
      {section === "markets" && <CountryManagement session={session}></CountryManagement>}
      {section === "country-admins" && session && <CountryAdminAssignments session={session} /> }
      {section === "fares" && <CountryManagement session={session} initialTab="pricing"></CountryManagement>}
      {section === "drivers" && <AdminControlCenter key={section} session={session} initialSection="drivers" hideNavigation></AdminControlCenter>}
      {section === "onboarding" && session && <>
        <div className="ober-admin-section-intro"><h2>Asistencia y validación del registro de choferes</h2><p>Busca al conductor y revisa el formulario en el mismo orden del registro: datos personales, datos del vehículo y los documentos restantes del expediente. La foto de perfil del chofer y la foto interior del vehículo ya no se solicitan; la foto frontal y lateral del vehículo se revisan en la aprobación inicial. Puedes completar datos y cargar documentos en nombre del chofer; las cargas quedan pendientes y no aprueban la cuenta.</p></div>
        <DriverAssistancePanel session={session} initiallyExpanded />
      </>}
      {section === "fleet" && <AdminControlCenter key={section} session={session} initialSection="vehicles" hideNavigation></AdminControlCenter>}
      {section === "trips" && <>
        <AdminControlCenter key={section} session={session} initialSection="dispatch" hideNavigation></AdminControlCenter>
        <div className="ober-admin-section-intro"><h2>Historial de viajes y rutas</h2><p>Últimos 100 servicios, incluidos completados y cancelados, con sus puntos de recogida y destino.</p></div>
        <div className="ober-admin-table-wrap"><table><thead><tr><th>Servicio / fecha</th><th>Pasajero</th><th>Conductor</th><th>Ruta</th><th>Estado</th><th>Tarifa</th></tr></thead><tbody>{historyRides.map(r=><tr key={r["id"]}><td><b>{serviceLabel[r["service_code"]] || r["service_code"]}</b><small>{date(r["requested_at"])}</small></td><td>{profileName(r["customer_user_id"])}</td><td>{profileName(r["driver_user_id"])}</td><td>{r["pickup_label"]}<small>↓ {r["destination_label"]}</small></td><td>{status(r["status"])}</td><td>{r["final_fare_minor"] != null ? money(r["final_fare_minor"],r["currency_code"],Number(r["currency_exponent"] ?? exponentFor(r["currency_code"]))) : r["estimated_fare_minor"] != null ? money(r["estimated_fare_minor"],r["currency_code"],Number(r["currency_exponent"] ?? exponentFor(r["currency_code"]))) : "Por calcular"}</td></tr>)}</tbody></table>{!historyRides.length && <Empty text="No hay viajes que coincidan con la búsqueda."></Empty>}</div>
      </>}
      {section === "users" && <>
        <div className="ober-admin-section-intro"><h2>Directorio de correos registrados</h2><p>Los correos se consultan directamente desde Supabase Auth, que es el registro oficial de las cuentas. Incluye usuarios y choferes, aunque sus perfiles estén incompletos.</p></div>
        <div className="ober-admin-metrics">
          <Metric label="Cuentas registradas" value={directory.length} detail="Identidades de Supabase Auth" icon="◎"></Metric>
          <Metric label="Usuarios" value={userAccounts.length} detail="Cuentas sin perfil de chofer" icon="♙"></Metric>
          <Metric label="Choferes" value={driverAccounts.length} detail="Cuentas con rol o perfil de chofer" icon="🚗"></Metric>
        </div>
        <div className="ober-admin-section-intro"><h3>Correos de usuarios</h3><p>Correo electrónico registrado, teléfono y fecha de creación de la cuenta.</p></div>
        <div className="ober-admin-table-wrap"><table><thead><tr><th>Nombre</th><th>Correo electrónico</th><th>Teléfono</th><th>País</th><th>Registro</th><th>Verificación</th></tr></thead><tbody>{userAccounts.map(p=><tr key={p["id"]}><td><b>{p["display_name"] || "Usuario de Ober"}</b><small>{p["id"]}</small></td><td>{p["email"] || "Sin correo registrado"}</td><td>{p["phone_e164"] || "No indicado"}</td><td>{p["country_code"] || "—"}</td><td>{date(p["created_at"])}</td><td>{p["email_confirmed_at"] ? status("approved") : status("pending")}</td></tr>)}</tbody></table>{!userAccounts.length && <Empty text="No hay usuarios que coincidan con la búsqueda."></Empty>}</div>
        <div className="ober-admin-section-intro"><h3>Correos de choferes</h3><p>Directorio de conductores con su estado de incorporación y correo de acceso.</p></div>
        <div className="ober-admin-table-wrap"><table><thead><tr><th>Chofer</th><th>Correo electrónico</th><th>Teléfono</th><th>País</th><th>Estado del chofer</th><th>Registro</th></tr></thead><tbody>{driverAccounts.map(p=><tr key={p["id"]}><td><b>{p["display_name"] || "Chofer de Ober"}</b><small>{p["id"]}</small></td><td>{p["email"] || "Sin correo registrado"}</td><td>{p["phone_e164"] || "No indicado"}</td><td>{p["country_code"] || "—"}</td><td>{status(p["driver"]?.["onboarding_status"] || "pending")}</td><td>{date(p["created_at"])}</td></tr>)}</tbody></table>{!driverAccounts.length && <Empty text="No hay choferes que coincidan con la búsqueda."></Empty>}</div>
      </>}
      {section === "topups" && <>
        <div className="ober-admin-section-intro"><h2>Bandeja independiente de comprobantes</h2><p>Esta pantalla recibe los comprobantes de los choferes. Los pendientes permanecen aquí hasta que administración los revise; los aprobados pasan al historial y los rechazados quedan en su propio registro.</p></div>
        <div className="ober-admin-metrics">
          <Metric label="Pendientes de revisión" value={pendingTopups.length} detail="Notificaciones por atender" icon="◷"></Metric>
          <Metric label="Historial aprobados" value={approvedTopups.length} detail="Recargas acreditadas" icon="✓"></Metric>
          <Metric label="Historial rechazados" value={rejectedTopups.length} detail="No acreditados" icon="×"></Metric>
        </div>
        {topupNotice && <div className="ober-admin-alert" role="status">{topupNotice}</div>}
        <div className="ober-admin-tabs" style={{display:"flex",gap:8,flexWrap:"wrap",margin:"18px 0"}}>
          <button className={topupView==="pending"?"active":""} onClick={()=>setTopupView("pending")}>Pendientes ({pendingTopups.length})</button>
          <button className={topupView==="approved"?"active":""} onClick={()=>setTopupView("approved")}>Historial aprobados ({approvedTopups.length})</button>
          <button className={topupView==="rejected"?"active":""} onClick={()=>setTopupView("rejected")}>Rechazados ({rejectedTopups.length})</button>
        </div>
        <div style={{display:"grid",gap:14}}>
          {visibleTopups.map(t => {
            const id = t["driver_user_id"] as string;
            const account = topupDriver(id);
            const profile = topupProfile(id);
            const driver = topupDriverDetails(id);
            const driverVehicles = topupVehicles(id);
            const method = topupMethod(t["payment_method_id"]);
            return <article className="ober-admin-card" key={t["id"]} style={{borderLeft:"4px solid #16a34a"}}>
              <div className="ober-admin-card-head">
                <div><span className="ober-admin-kicker">SOLICITUD · {String(t["id"]).slice(0,8).toUpperCase()}</span><h3>{money(Number(t["amount_minor"]),t["currency_code"],t["currency_code"]==="USDT"?6:2)}</h3></div>
                {status(t["status"])}
              </div>
              <div className="ober-admin-status-grid">
                <div><b>{account?.["display_name"] || profile?.["display_name"] || driver?.["legal_name"] || "Chofer sin nombre"}</b><small>Nombre del chofer</small></div>
                <div><b>{account?.["email"] || "Correo no disponible"}</b><small>Correo de la cuenta</small></div>
                <div><b>{profile?.["phone_e164"] || account?.["phone_e164"] || "Teléfono no registrado"}</b><small>Teléfono</small></div>
                <div><b>{t["country_code"] || profile?.["country_code"] || account?.["country_code"] || driver?.["country_code"] || "—"}</b><small>País de la recarga</small></div>
              </div>
              <p className="ober-admin-muted">ID único de cuenta del chofer: <b>{id}</b> · Viajes completados: <b>{driver?.["completed_trips"] ?? 0}</b> · Calificación: <b>{driver?.["rating"] ?? "—"}</b> · Moneda de pago: <b>{driver?.["payout_currency_code"] || profile?.["preferred_currency_code"] || "—"}</b></p>
              <div className="ober-admin-status-grid">
                <div><b>{method?.["name"] || "Método no disponible"}</b><small>Método de pago</small></div>
                <div><b>{date(t["created_at"])}</b><small>Fecha de envío</small></div>
                <div><b>{driver?.["onboarding_status"] || "—"}</b><small>Estado del conductor</small></div>
                <div><b>{driver?.["availability_status"] || "—"}</b><small>Disponibilidad</small></div>
              </div>
              <p className="ober-admin-muted">Hash TX / referencia: <b>{t["reference"] || "No indicada"}</b> · Cuenta destino: <b>{method?.["account_name"] || "—"} {method?.["account_number"] || ""}</b></p><h4>Vehículo(s) asociado(s) al chofer</h4>
              {driverVehicles.length ? driverVehicles.map(v=><p className="ober-admin-muted" key={v["id"]}><b>{v["make"] || "Marca no indicada"} {v["model"] || ""}</b> · Tipo {v["vehicle_type"] || "—"} · Año {v["model_year"] || "—"} · Color {v["color"] || "—"} · País/placa {v["registration_country"] || "—"} / {v["registration_number"] || "—"} · Servicio {serviceLabel[v["service_code"]] || v["service_code"] || "—"} · Verificación {v["verification_status"] || "—"} · {v["is_active"] ? "Activo" : "Inactivo"}</p>) : <p className="ober-admin-muted">Este chofer todavía no tiene un vehículo registrado.</p>}
              <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:12}}>
                {t["proof_path"] ? <button onClick={()=>void openTopupProof(t["proof_path"])}>Abrir comprobante de pago</button> : <span className="ober-admin-muted">No hay comprobante adjunto.</span>}
                {!["approved", "rejected"].includes(t["status"]) && <><button type="button" style={{background:"#176b43",border:"1px solid #2fa66b",color:"#fff",borderRadius:9,padding:"10px 13px",fontWeight:700}} disabled={!!topupActionBusy || !t["proof_path"]} aria-busy={topupActionBusy===t["id"]} onClick={()=>void reviewTopupFromDashboard(t["id"],true)}>{topupActionBusy===t["id"] ? "Procesando…" : t["proof_path"] ? "Validar y acreditar a este chofer" : "Falta comprobante"}</button><button type="button" disabled={!!topupActionBusy} onClick={()=>void reviewTopupFromDashboard(t["id"],false)}>Rechazar comprobante</button></>}
              </div>
              {t["reviewed_at"] && <small className="ober-admin-muted">Revisada: {date(t["reviewed_at"])} · {t["reviewed_by"] ? `Admin: ${t["reviewed_by"]}` : ""}</small>}
            </article>;
          })}
          {!visibleTopups.length && <Empty text={topupView==="pending" ? "No hay comprobantes pendientes de revisión." : topupView==="approved" ? "Todavía no hay comprobantes aprobados." : "No hay comprobantes rechazados."}></Empty>}
        </div>
      </>}
      {section === "global-monitor" && session && <GlobalFleetMonitor session={session} />}
      {section === "finance" && <AdminFinanceDashboard wallets={wallets} ledger={ledger} rides={rides} profiles={profiles} accounts={directory} drivers={drivers} commissionRates={data["commissionRates"] ?? []} countries={(data["countries"] ?? []).filter(x => x["is_enabled"] !== false)} />}
      {section === "delivery-pricing" && <ExternalDeliveryPricing session={session} />}
      {section === "emails" && session && <OberAdminEmailCenter session={session} />}
      {section === "millas" && session && <OberMillasAdmin session={session} />}
      {section === "corporate" && session && <OberCorporateAdmin session={session} />}
      {section === "finance-config" && <>
        <div className="ober-admin-section-intro"><h2>Configuración financiera</h2><p>Administra bancos, cuentas de depósito, métodos de recarga y comisiones por servicio. Esta área no contiene comprobantes ni decisiones de aprobación.</p></div>
        <DriverOperations mode="admin" adminView="finance-config" session={session}></DriverOperations>
      </>}
      <footer className="ober-admin-footer"><span>Ober · Administración</span><span>Acceso restringido a administradores autorizados</span></footer>
    </div>
  </section>;
}

function Metric({ label, value, detail, icon }: { label: string; value: string | number; detail: string; icon: string }) {
  return <article className="ober-admin-metric"><span className="ober-admin-metric-icon">{icon}</span><small>{label}</small><b>{value}</b><em>{detail}</em></article>;
}
function Empty({ text }: { text: string }) { return <div className="ober-admin-empty">{text}</div>; }
