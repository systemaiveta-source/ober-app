import { useCallback, useEffect, useMemo, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";
import { DriverOperations } from "./DriverOperations";
import "./OberAdminDashboard.css";

type Row = Record<string, any>;
type Section = "overview" | "drivers" | "fleet" | "trips" | "users" | "finance";
const navigation: { id: Section; label: string; icon: string }[] = [
  { id: "overview", label: "Resumen", icon: "▦" },
  { id: "drivers", label: "Choferes y pagos", icon: "♙" },
  { id: "fleet", label: "Flota en vivo", icon: "▱" },
  { id: "trips", label: "Viajes y rutas", icon: "⌁" },
  { id: "users", label: "Usuarios", icon: "◎" },
  { id: "finance", label: "Finanzas", icon: "$" },
];
const statusLabel: Record<string, string> = {
  pending: "Pendiente", under_review: "En revisión", approved: "Aprobado",
  rejected: "Rechazado", suspended: "Suspendido", offline: "Desconectado",
  available: "Disponible", online: "En línea", on_trip: "En viaje",
  requested: "Solicitado", searching: "Buscando chofer", accepted: "Aceptado",
  driver_arriving: "Chofer en camino", in_progress: "En curso", completed: "Completado",
  cancelled: "Cancelado", no_driver: "Sin conductor",
};
const serviceLabel: Record<string, string> = { taxi: "Taxi", moto_taxi: "Moto", delivery: "Delivery", package: "Envíos" };
const money = (minor: number, currency = "NIO", exponent = 2) => {
  const divisor = 10 ** Math.max(0, Math.min(4, exponent));
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format((Number(minor) || 0) / divisor); }
  catch { return `${(Number(minor) || 0) / divisor} ${currency}`; }
};
const date = (value?: string) => value ? new Date(value).toLocaleString("es-NI", { dateStyle: "medium", timeStyle: "short" }) : "—";

export function OberAdminDashboard({ session }: { session: OberSession | null }) {
  const [section, setSection] = useState<Section>("overview");
  const [data, setData] = useState<Record<string, Row[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filterService, setFilterService] = useState("all");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setError("");
    const { url, key } = supabaseConfig();
    const tables: Record<string, string> = {
      profiles: "profiles?select=id,display_name,phone_e164,country_code,preferred_currency_code,created_at&order=created_at.desc&limit=500",
      currencies: "currencies?select=code,minor_unit&is_enabled=eq.true",
      roles: "user_roles?select=user_id,role,country_code,city_id",
      applications: "driver_applications?select=id,user_id,country_code,city_id,requested_service,status,legal_name,submitted_at&order=submitted_at.desc&limit=300",
      documents: "driver_documents?select=id,driver_user_id,document_type,status,expires_at,created_at&order=created_at.desc&limit=500",
      drivers: "driver_profiles?select=*&order=created_at.desc&limit=300",
      vehicles: "driver_vehicles?select=*&order=created_at.desc&limit=300",
      locations: "driver_live_locations?select=driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id&order=recorded_at.desc&limit=300",
      rides: "ride_requests?select=*&order=requested_at.desc&limit=500",
      wallets: "driver_wallets?select=driver_user_id,currency_code,balance_minor,updated_at&order=updated_at.desc&limit=300",
      ledger: "wallet_transactions?select=*&order=created_at.desc&limit=300",
      topups: "wallet_topup_requests?select=*&order=created_at.desc&limit=300",
      methods: "platform_payment_methods?select=id,country_code,name,payment_type,currency_code,is_active&order=sort_order.asc",
    };
    const entries = await Promise.all(Object.entries(tables).map(async ([name, path]) => {
      const response = await fetch(`${url}/rest/v1/${path}`, {
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.message || body?.hint || `No se pudo cargar ${name} (${response.status}).`);
      }
      return [name, await response.json()] as const;
    }));
    setData(Object.fromEntries(entries));
    setLastUpdated(new Date());
    setLoading(false);
  }, [session?.access_token]);

  useEffect(() => {
    if (!session) { setLoading(false); return; }
    let active = true;
    const run = async () => {
      try { await load(); }
      catch (e) { if (active) setError(e instanceof Error ? e.message : "No se pudo cargar el back office."); }
      finally { if (active) setLoading(false); }
    };
    void run();
    const timer = window.setInterval(() => { if (active) void run(); }, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [load, session?.user.id]);

  const profiles = data.profiles ?? [];
  const roles = data.roles ?? [];
  const drivers = data.drivers ?? [];
  const vehicles = data.vehicles ?? [];
  const rides = data.rides ?? [];
  const locations = data.locations ?? [];
  const wallets = data.wallets ?? [];
  const currencies = data.currencies ?? [];
  const exponentFor = (code: string) => Number(currencies.find(c => c.code === code)?.minor_unit ?? 2);
  const balanceGroups = wallets.reduce((acc: Record<string, number>, w) => {
    acc[w.currency_code] = (acc[w.currency_code] || 0) + Number(w.balance_minor || 0);
    return acc;
  }, {});
  const walletTotals = Object.entries(balanceGroups).map(([code, amount]) => money(amount, code, exponentFor(code))).join(" · ");
  const ledger = data.ledger ?? [];
  const topups = data.topups ?? [];
  const pendingDocs = (data.documents ?? []).filter(d => d.status === "pending").length;
  const approvedDrivers = drivers.filter(d => d.onboarding_status === "approved").length;
  const onlineDrivers = drivers.filter(d => ["available", "online"].includes(d.availability_status)).length;
  const availableVehicles = vehicles.filter(v => v.verification_status === "approved" && v.is_active).length;
  const activeRides = rides.filter(r => ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(r.status));
  const pendingTopups = topups.filter(t => t.status === "pending");
  const filteredRides = useMemo(() => rides.filter(r => (filterService === "all" || r.service_code === filterService) && (!query || [r.id,r.pickup_label,r.destination_label,r.customer_user_id,r.driver_user_id,r.status].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase()))), [rides, query, filterService]);
  const filteredProfiles = useMemo(() => profiles.filter(p => !query || [p.display_name,p.phone_e164,p.id,p.country_code].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase())), [profiles, query]);
  const profileName = (id?: string | null) => profiles.find(p => p.id === id)?.display_name || (id ? `${id.slice(0, 8)}…` : "Sin asignar");
  const roleName = (id: string) => roles.filter(r => r.user_id === id).map(r => r.role).join(", ") || "customer";
  const liveFor = (id: string) => locations.find(l => l.driver_user_id === id);
  const status = (value?: string) => <span className={`ober-status ${value === "approved" || value === "completed" || value === "available" ? "is-good" : value === "pending" || value === "searching" || value === "requested" ? "is-wait" : value === "suspended" || value === "rejected" || value === "cancelled" ? "is-bad" : ""}`}>{statusLabel[value || ""] || value || "Sin estado"}</span>;

  if (!session) return <div className="ober-admin-shell"><div className="ober-admin-empty">Inicia sesión con una cuenta administradora para acceder al back office.</div></div>;

  return <section className="ober-admin-shell">
    <aside className="ober-admin-sidebar">
      <div className="ober-admin-brand"><span className="ober-admin-mark">O</span><div><b>OBER</b><small>ADMIN CONTROL CENTER</small></div></div>
      <div className="ober-admin-nav-label">OPERACIONES</div>
      {navigation.map(item => <button key={item.id} className={section === item.id ? "ober-admin-nav active" : "ober-admin-nav"} onClick={() => setSection(item.id)}><span>{item.icon}</span>{item.label}{item.id === "drivers" && (data.applications ?? []).filter(a => a.status === "pending").length > 0 && <i>{(data.applications ?? []).filter(a => a.status === "pending").length}</i>}</button>)}
      <div className="ober-admin-sidebar-foot"><span className="ober-live-dot"/> Sistema conectado <small>Actualización automática · 20 s</small></div>
    </aside>
    <div className="ober-admin-main">
      <header className="ober-admin-topbar">
        <div><span className="ober-admin-kicker">PANEL DE ADMINISTRACIÓN</span><h1>{navigation.find(n => n.id === section)?.label || "Resumen"}</h1></div>
        <div className="ober-admin-top-actions"><span className="ober-admin-online"><i/> OBER operativo</span><button onClick={() => void load()} disabled={loading}>↻ Actualizar</button></div>
      </header>
      <div className="ober-admin-toolbar"><label>⌕ <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar usuarios, choferes, viajes o identificadores…"/></label><span>Última actualización: {lastUpdated ? lastUpdated.toLocaleTimeString("es-NI") : "—"}</span></div>
      {error && <div className="ober-admin-alert" role="alert">{error}<button onClick={() => void load()}>Reintentar</button></div>}
      {loading && !Object.keys(data).length && <div className="ober-admin-empty">Cargando datos operativos…</div>}
      {section === "overview" && <>
        <div className="ober-admin-welcome"><div><span>VISIÓN GENERAL · {new Date().toLocaleDateString("es-NI", { weekday: "long", day: "numeric", month: "long" })}</span><h2>Centro de operaciones OBER</h2><p>Supervisa movilidad, flota, conductores, usuarios y movimientos financieros desde un solo lugar.</p></div><div className="ober-admin-welcome-icon">✦</div></div>
        <div className="ober-admin-metrics">
          <Metric label="Usuarios registrados" value={profiles.length} detail="Perfiles en la plataforma" icon="◎"/>
          <Metric label="Choferes aprobados" value={approvedDrivers} detail={`${drivers.length} perfiles de conductor`} icon="♙"/>
          <Metric label="Choferes conectados" value={onlineDrivers} detail="Disponibilidad reportada" icon="⌁"/>
          <Metric label="Vehículos habilitados" value={availableVehicles} detail={`${vehicles.length} vehículos registrados`} icon="▱"/>
          <Metric label="Viajes activos" value={activeRides.length} detail="Solicitudes y servicios en curso" icon="↗"/>
          <Metric label="Documentos pendientes" value={pendingDocs} detail="Expedientes por revisar" icon="▤"/>
          <Metric label="Recargas pendientes" value={pendingTopups.length} detail="Comprobantes por verificar" icon="$"/>
        </div>
        <div className="ober-admin-grid">
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CENTRO DE DESPACHO</span><h3>Actividad de viajes</h3></div><button onClick={() => setSection("trips")}>Ver todos ↗</button></div>
            <div className="ober-admin-status-grid"><div><b>{rides.length}</b><small>Viajes totales</small></div><div><b>{activeRides.length}</b><small>Activos</small></div><div><b>{rides.filter(r=>r.status==="completed").length}</b><small>Completados</small></div><div><b>{rides.filter(r=>r.status==="cancelled").length}</b><small>Cancelados</small></div></div>
            {activeRides.slice(0,5).map(r=><div className="ober-admin-list-row" key={r.id}><div><b>{serviceLabel[r.service_code] || r.service_code}</b><small>{r.pickup_label} → {r.destination_label}</small></div><div>{status(r.status)}<small>{date(r.requested_at)}</small></div></div>)}
            {!activeRides.length && <Empty text="No hay viajes activos en este momento."/>}
          </article>
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CONTROL DE ACCESO</span><h3>Solicitudes de conductor</h3></div><button onClick={() => setSection("drivers")}>Gestionar ↗</button></div>
            {(data.applications ?? []).filter(a=>a.status==="pending" || a.status==="under_review").slice(0,5).map(a=><div className="ober-admin-list-row" key={a.id}><div><b>{a.legal_name || profileName(a.user_id)}</b><small>{a.country_code} · {serviceLabel[a.requested_service] || a.requested_service}</small></div>{status(a.status)}</div>)}
            {!(data.applications ?? []).some(a=>a.status==="pending" || a.status==="under_review") && <Empty text="No hay solicitudes pendientes de revisión."/>}
          </article>
        </div>
        <div className="ober-admin-grid">
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">SALDOS DE CONDUCTORES</span><h3>Crédito en circulación</h3></div><button onClick={() => setSection("finance")}>Ver finanzas ↗</button></div><div className="ober-admin-balance"><b>{walletTotals || "—"}</b><small>Saldos agrupados por moneda · Sin conversiones</small></div><p className="ober-admin-muted">{wallets.length} billeteras registradas · {pendingTopups.length} recargas por verificar</p></article>
          <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">FLOTA</span><h3>Disponibilidad actual</h3></div><button onClick={() => setSection("fleet")}>Abrir flota ↗</button></div><div className="ober-admin-status-grid"><div><b>{onlineDrivers}</b><small>Choferes en línea</small></div><div><b>{availableVehicles}</b><small>Unidades habilitadas</small></div><div><b>{locations.filter(l=>Date.now()-new Date(l.recorded_at).getTime()<120000).length}</b><small>GPS recientes</small></div></div></article>
        </div>
      </>}
      {section === "drivers" && <><div className="ober-admin-section-intro"><h2>Gestión integral de conductores</h2><p>Revisa expedientes, aprueba perfiles y vehículos, administra el crédito y configura los métodos de recarga.</p></div><DriverOperations mode="admin" session={session}/></>}
      {section === "fleet" && <><div className="ober-admin-section-intro"><h2>Flota y seguimiento GPS</h2><p>Vehículos registrados, verificación y última posición reportada por cada conductor.</p></div><div className="ober-admin-table-wrap"><table><thead><tr><th>Vehículo</th><th>Conductor</th><th>Servicio</th><th>Placa</th><th>Verificación</th><th>Disponibilidad</th><th>Última ubicación</th></tr></thead><tbody>{vehicles.filter(v=>!query || [v.make,v.model,v.registration_number,v.driver_user_id].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase())).map(v=>{const loc=liveFor(v.driver_user_id);const d=drivers.find(x=>x.user_id===v.driver_user_id);return <tr key={v.id}><td><b>{[v.make,v.model,v.model_year].filter(Boolean).join(" ")}</b><small>{v.color || "—"} · {v.vehicle_type}</small></td><td>{profileName(v.driver_user_id)}<small>{v.driver_user_id.slice(0,8)}…</small></td><td>{serviceLabel[v.service_code] || v.service_code}</td><td>{v.registration_number || "—"}</td><td>{status(v.verification_status)}</td><td>{status(d?.availability_status || "offline")}</td><td>{loc ? <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`}>{Number(loc.latitude).toFixed(5)}, {Number(loc.longitude).toFixed(5)} ↗<small>{date(loc.recorded_at)}</small></a> : "Sin GPS"}</td></tr>})}</tbody></table>{!vehicles.length && <Empty text="Todavía no hay vehículos registrados."/ >}</div><div className="ober-admin-card"><h3>Conductores conectados</h3>{drivers.filter(d=>["available","online","on_trip"].includes(d.availability_status)).map(d=>{const loc=liveFor(d.user_id);return <div className="ober-admin-list-row" key={d.user_id}><div><b>{profileName(d.user_id)}</b><small>{d.country_code} · {d.availability_status}</small></div>{loc ? <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`}>Ver ubicación ↗</a> : <span className="ober-admin-muted">GPS no reportado</span>}</div>})}{!onlineDrivers && <Empty text="No hay conductores conectados."/ >}</div></>}
      {section === "trips" && <><div className="ober-admin-section-intro"><h2>Despacho, viajes y rutas</h2><p>Consulta recorridos, puntos de recogida y destino, estados, conductor asignado y tarifas registradas.</p></div><div className="ober-admin-filters"><select value={filterService} onChange={e=>setFilterService(e.target.value)}><option value="all">Todos los servicios</option><option value="taxi">Taxi</option><option value="moto_taxi">Moto</option><option value="delivery">Delivery</option><option value="package">Envíos</option></select><span>{filteredRides.length} viajes encontrados</span></div><div className="ober-admin-table-wrap"><table><thead><tr><th>Servicio / fecha</th><th>Pasajero</th><th>Conductor</th><th>Ruta</th><th>Estado</th><th>Tarifa</th><th>Mapa</th></tr></thead><tbody>{filteredRides.map(r=><tr key={r.id}><td><b>{serviceLabel[r.service_code] || r.service_code}</b><small>{date(r.requested_at)}</small></td><td>{profileName(r.customer_user_id)}</td><td>{profileName(r.driver_user_id)}</td><td>{r.pickup_label}<small>↓ {r.destination_label}</small></td><td>{status(r.status)}</td><td>{r.final_fare_minor != null ? money(r.final_fare_minor,r.currency_code,Number(r.currency_exponent ?? exponentFor(r.currency_code))) : r.estimated_fare_minor != null ? money(r.estimated_fare_minor,r.currency_code,Number(r.currency_exponent ?? exponentFor(r.currency_code))) : "Por calcular"}</td><td><a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/${r.pickup_latitude},${r.pickup_longitude}/${r.destination_latitude},${r.destination_longitude}`}>Abrir ruta ↗</a></td></tr>)}</tbody></table>{!filteredRides.length && <Empty text="No hay viajes que coincidan con la búsqueda."/ >}</div></>}
      {section === "users" && <><div className="ober-admin-section-intro"><h2>Directorio de usuarios</h2><p>Todos los perfiles registrados en OBER, con datos de contacto disponibles, país y roles asignados.</p></div><div className="ober-admin-table-wrap"><table><thead><tr><th>Usuario</th><th>Teléfono</th><th>País</th><th>Rol</th><th>Moneda</th><th>Registro</th></tr></thead><tbody>{filteredProfiles.map(p=><tr key={p.id}><td><b>{p.display_name || "Usuario OBER"}</b><small>{p.id}</small></td><td>{p.phone_e164 || "No indicado"}</td><td>{p.country_code || "—"}</td><td>{roleName(p.id)}</td><td>{p.preferred_currency_code || "—"}</td><td>{date(p.created_at)}</td></tr>)}</tbody></table>{!filteredProfiles.length && <Empty text="No hay usuarios que coincidan con la búsqueda."/ >}</div></>}
      {section === "finance" && <><div className="ober-admin-section-intro"><h2>Finanzas y crédito OBER</h2><p>Supervisa saldos, recargas, comprobantes, comisiones y movimientos del libro contable de conductores.</p></div><div className="ober-admin-metrics"><Metric label="Billeteras activas" value={wallets.length} detail="Conductores con cuenta de crédito" icon="$"/><Metric label="Saldos por moneda" value={walletTotals || "—"} detail="Sin conversiones entre monedas" icon="◈"/><Metric label="Recargas pendientes" value={pendingTopups.length} detail="Requieren revisión" icon="◷"/><Metric label="Movimientos" value={ledger.length} detail="Últimos registros disponibles" icon="↕"/></div><div className="ober-admin-grid"><article className="ober-admin-card"><h3>Solicitudes de recarga</h3>{topups.slice(0,12).map(t=><div className="ober-admin-list-row" key={t.id}><div><b>{money(t.amount_minor,t.currency_code,exponentFor(t.currency_code))}</b><small>{profileName(t.driver_user_id)} · {date(t.created_at)}</small></div>{status(t.status)}</div>)}{!topups.length && <Empty text="No hay recargas registradas."/ >}</article><article className="ober-admin-card"><h3>Últimos movimientos</h3>{ledger.slice(0,12).map(t=><div className="ober-admin-list-row" key={t.id}><div><b>{t.type} · {money(t.amount_minor,t.currency_code)}</b><small>{profileName(t.driver_user_id)} · {t.description || t.reference || "—"}</small></div>{status(t.status)}</div>)}{!ledger.length && <Empty text="No hay movimientos registrados."/ >}</article></div><div className="ober-admin-card"><h3>Saldos por conductor</h3>{wallets.map(w=><div className="ober-admin-list-row" key={w.driver_user_id}><div><b>{profileName(w.driver_user_id)}</b><small>{w.driver_user_id}</small></div><strong>{money(w.balance_minor,w.currency_code,exponentFor(w.currency_code))}</strong></div>)}</div><div className="ober-admin-section-intro"><h3>Gestión de recargas y métodos de pago</h3><p>Las aprobaciones y acreditaciones se procesan con las operaciones administrativas seguras existentes.</p></div><DriverOperations mode="admin" session={session}/></>}
      <footer className="ober-admin-footer"><span>OBER · Back Office</span><span>Acceso restringido a administradores autorizados</span></footer>
    </div>
  </section>;
}

function Metric({ label, value, detail, icon }: { label: string; value: string | number; detail: string; icon: string }) {
  return <article className="ober-admin-metric"><span className="ober-admin-metric-icon">{icon}</span><small>{label}</small><b>{value}</b><em>{detail}</em></article>;
}
function Empty({ text }: { text: string }) { return <div className="ober-admin-empty">{text}</div>; }
