import { useEffect, useRef, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { signInWithPassword, signOut, signUpWithPassword, supabaseConfig, type OberSession } from "../lib/auth";
import { DriverOperations } from "../components/DriverOperations";
import {
  loadDriverDashboard,
  setDriverAvailability,
  updateDriverLocation,
  transitionRide,
  getGoogleMapsNavigationUrl,
  type DriverDashboard,
  type DriverRide,
  type OberServiceCode,
} from "../lib/ride";

type DriverCountry = { code: string; name: string; default_currency_code: string | null };
type DriverCity = { id: string; country_code: string; name: string };

export const Route = createFileRoute("/chofer")({
  head: () => ({
    meta: [
      { title: "OBER Choferes — Conduce con OBER" },
      { name: "description", content: "Regístrate como conductor OBER, completa tu verificación y administra tus viajes." },
    ],
  }),
  component: DriverAppPage,
});

const services: { value: OberServiceCode; label: string; description: string }[] = [
  { value: "taxi", label: "OBER Taxi", description: "Viajes en automóvil" },
  { value: "moto_taxi", label: "OBER Moto", description: "Traslados en motocicleta" },
  { value: "delivery", label: "OBER Delivery", description: "Entregas a domicilio" },
  { value: "package", label: "OBER Envíos", description: "Paquetes y documentos" },
];

function DriverAppPage() {
  const seenOfferIds = useRef<Set<string>>(new Set());
  const [session, setSession] = useState<OberSession | null>(null);
  const [authMode, setAuthMode] = useState<"register" | "login">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [legalName, setLegalName] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [cityId, setCityId] = useState("");
  const [serviceCode, setServiceCode] = useState<OberServiceCode>("taxi");
  const [countries, setCountries] = useState<DriverCountry[]>([]);
  const [cities, setCities] = useState<DriverCity[]>([]);
  const [marketLoading, setMarketLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [dashboard, setDashboard] = useState<DriverDashboard | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [applicationSent, setApplicationSent] = useState(false);
  const [rideBusy, setRideBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const { url, key } = supabaseConfig();
    Promise.all([
      fetch(`${url}/rest/v1/countries?select=code,name,default_currency_code&is_enabled=eq.true&order=name.asc`, { headers: { apikey: key } }),
      fetch(`${url}/rest/v1/cities?select=id,country_code,name&is_enabled=eq.true&order=name.asc`, { headers: { apikey: key } }),
    ]).then(async ([countryResponse, cityResponse]) => {
      if (!countryResponse.ok || !cityResponse.ok) throw new Error("No se pudieron cargar los mercados habilitados de OBER.");
      const [countryRows, cityRows] = await Promise.all([countryResponse.json(), cityResponse.json()]);
      if (!active) return;
      setCountries(countryRows as DriverCountry[]);
      setCities(cityRows as DriverCity[]);
      if (countryRows.some((country: DriverCountry) => country.code === "NI")) setCountryCode("NI");
      else if (countryRows[0]) setCountryCode(countryRows[0].code);
    }).catch((error) => {
      if (active) setNotice(error instanceof Error ? error.message : "No se pudieron cargar los países.");
    }).finally(() => { if (active) setMarketLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    const syncSession = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const { getCurrentSession } = await import("../lib/auth");
        const value = await getCurrentSession();
        if (active) setSession(value);
      } catch {
        if (active) setSession(null);
      } finally {
        refreshing = false;
      }
    };
    void syncSession();
    const timer = window.setInterval(() => void syncSession(), 30000);
    const onVisible = () => { if (document.visibilityState === "visible") void syncSession(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const availableCities = cities.filter((city) => city.country_code === countryCode);

  async function submitApplication(activeSession: OberSession) {
    if (legalName.trim().length < 2) throw new Error("Escribe tu nombre legal completo.");
    if (!countryCode) throw new Error("Selecciona un país habilitado.");
    const { url, key } = supabaseConfig();
    const response = await fetch(`${url}/functions/v1/submit-driver-application`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${activeSession.access_token}` },
      body: JSON.stringify({
        legal_name: legalName.trim(),
        country_code: countryCode,
        city_id: cityId || null,
        service_code: serviceCode,
      }),
    });
    const result = await response.json().catch(() => ({})) as { application?: { id: string; status: string }; error?: string };
    if (!response.ok) {
      if (response.status === 409 && /already have a driver application/i.test(result.error || "")) {
        setApplicationSent(true);
        return;
      }
      throw new Error(result.error || "No se pudo enviar tu solicitud de conductor.");
    }
    setApplicationSent(true);
    setNotice("¡Solicitud enviada! Tu cuenta está registrada y OBER revisará tus datos antes de habilitar los viajes.");
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (authMode === "register") {
        if (legalName.trim().length < 2) throw new Error("Escribe tu nombre legal completo.");
        const selectedCountry = countries.find((country) => country.code === countryCode);
        const result = await signUpWithPassword(email, password, {
          country_code: countryCode,
          preferred_currency_code: selectedCountry?.default_currency_code || undefined,
          locale: "es",
        });
        if (!result.session) {
          setAuthMode("login");
          setNotice("La cuenta fue creada. Inicia sesión para enviar tu solicitud de conductor.");
          return;
        }
        setSession(result.session);
        await submitApplication(result.session);
      } else {
        const next = await signInWithPassword(email, password);
        setSession(next);
        setApplicationSent(false);
        setNotice("Sesión iniciada. Estamos cargando tu cuenta de conductor.");
      }
      setPassword("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo completar el registro.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshDashboard() {
    if (!session) return;
    try {
      const result = await loadDriverDashboard(session);
      setDashboard(result);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cargar tu panel.");
    }
  }

  useEffect(() => {
    if (!session) { setDashboard(null); return; }
    let active = true;
    const refresh = async () => {
      try {
        const result = await loadDriverDashboard(session);
        if (active) setDashboard(result);
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : "No se pudo cargar tu panel.");
      }
    };
    setDashboardLoading(true);
    refresh().finally(() => { if (active) setDashboardLoading(false); });
    // Supabase Realtime keeps assigned rides, approvals and fleet changes synchronized.
    const { url, key } = supabaseConfig();
    const socketUrl = url.replace(/^https:/, "wss:").replace(/^http:/, "ws:") +
      "/realtime/v1/websocket?apikey=" + encodeURIComponent(key) + "&vsn=1.0.0";
    let socket: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let heartbeatTimer: number | undefined;
    let reconnectDelay = 1000;
    let stopped = false;
    let heartbeatRef = 1;
    const connect = () => {
      if (stopped) return;
      try {
        socket = new WebSocket(socketUrl);
        socket.onopen = () => {
          if (!socket || socket.readyState !== WebSocket.OPEN) return;
          reconnectDelay = 1000;
          socket.send(JSON.stringify({
            topic: "realtime:driver:" + session.user.id,
            event: "phx_join",
            join_ref: String(heartbeatRef),
            payload: {
              access_token: session.access_token,
              config: {
                broadcast: { ack: false, self: false },
                presence: { key: session.user.id },
                postgres_changes: [
                  { event: "*", schema: "public", table: "driver_profiles", filter: "user_id=eq." + session.user.id },
                  { event: "*", schema: "public", table: "driver_vehicles", filter: "driver_user_id=eq." + session.user.id },
                  { event: "*", schema: "public", table: "ride_requests", filter: "driver_user_id=eq." + session.user.id },
                  { event: "*", schema: "public", table: "driver_live_locations", filter: "driver_user_id=eq." + session.user.id }
                ]
              }
            },
            ref: String(heartbeatRef++)
          }));
          heartbeatTimer = window.setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(heartbeatRef++) }));
            }
          }, 25000);
        };
        socket.onmessage = (message) => {
          try {
            const event = JSON.parse(String(message.data));
            if (event.event === "postgres_changes" || event.event === "system") void refresh();
            if (event.event === "phx_reply" && event.payload?.status === "error") socket?.close(4000, "Realtime channel join failed");
            if (event.event === "phx_error" || event.event === "phx_close") socket?.close(4000, "Realtime channel closed");
          } catch { /* Ignore malformed realtime frames and retain the polling fallback. */ }
        };
        socket.onclose = () => {
          if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer);
          heartbeatTimer = undefined;
          if (stopped) return;
          reconnectTimer = window.setTimeout(connect, reconnectDelay);
          reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        };
        socket.onerror = () => socket?.close();
      } catch {
        reconnectTimer = window.setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
      }
    };
    connect();
    // Polling is a resilience fallback for new, unassigned ride offers not visible through row-level RLS.
    const timer = window.setInterval(refresh, 3000);
    return () => {
      active = false;
      stopped = true;
      window.clearInterval(timer);
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer);
      socket?.close(1000, "Driver page closed");
    };
  }, [session?.user.id, session?.access_token]);

  // Alert the driver immediately when a new dispatch offer arrives while the driver workspace is open.
  useEffect(() => {
    if (!dashboard?.approved) return;
    const incoming = dashboard.available_rides.filter((ride) => !seenOfferIds.current.has(ride.id));
    dashboard.available_rides.forEach((ride) => seenOfferIds.current.add(ride.id));
    if (!incoming.length) return;

    try {
      if ("vibrate" in navigator) navigator.vibrate([180, 90, 180]);
    } catch { /* Haptics are optional and vary by device. */ }

    try {
      const audio = new AudioContext();
      void audio.resume().then(() => {
        [0, 0.2, 0.4].forEach((offset) => {
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          oscillator.type = "sine";
          oscillator.frequency.value = 880;
          gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
          gain.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + offset + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.13);
          oscillator.connect(gain);
          gain.connect(audio.destination);
          oscillator.start(audio.currentTime + offset);
          oscillator.stop(audio.currentTime + offset + 0.14);
        });
        window.setTimeout(() => void audio.close(), 1200);
      }).catch(() => void audio.close());
    } catch { /* Sound is optional; the live offer card remains visible. */ }

    if (document.visibilityState !== "visible" && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const offer = incoming[0];
        const notification = new Notification("Nueva solicitud de OBER", {
          body: offer.pickup_label + " → " + offer.destination_label,
          tag: "ober-driver-offer-" + offer.id,
          requireInteraction: true,
        });
        notification.onclick = () => { window.focus(); notification.close(); };
      } catch { /* Browser notifications may be unavailable in some installed webviews. */ }
    }
  }, [dashboard?.approved, dashboard?.available_rides]);

  useEffect(() => {
    if (!session || !dashboard?.approved || dashboard.profile?.availability_status !== "available") return;
    if (!navigator.geolocation) {
      setNotice("Este dispositivo no permite compartir la ubicación GPS.");
      return;
    }
    let active = true;
    let latestPosition: GeolocationPosition | null = null;
    let sending = false;
    const watchId = navigator.geolocation.watchPosition((position) => {
      latestPosition = position;
    }, () => {
      if (active) setNotice("Permite el acceso a tu ubicación para compartir tu posición con OBER.");
    }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
    // Send the most recent GPS fix on a steady cadence, even if the device is stationary.
    const locationTimer = window.setInterval(async () => {
      if (!active || !latestPosition || sending) return;
      sending = true;
      const position = latestPosition;
      try {
        await updateDriverLocation(session, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          headingDegrees: position.coords.heading,
          speedMps: position.coords.speed,
        }, dashboard.active_ride?.id ?? null);
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : "No se pudo actualizar tu GPS.");
      } finally {
        sending = false;
      }
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(locationTimer);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [session?.user.id, dashboard?.approved, dashboard?.profile?.availability_status, dashboard?.active_ride?.id]);

  async function toggleAvailability() {
    if (!session || !dashboard?.approved) return;
    const online = dashboard.profile?.availability_status === "available";
    setAvailabilityBusy(true);
    setNotice("");
    try {
      if (online) {
        await setDriverAvailability(session, false);
      } else {
        if (!navigator.geolocation) throw new Error("Tu dispositivo no permite acceder al GPS.");
        const position = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }),
        );
        await setDriverAvailability(session, true, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          headingDegrees: position.coords.heading,
          speedMps: position.coords.speed,
        });
      }
      await refreshDashboard();
      setNotice(online ? "Te desconectaste. Ya no recibirás nuevas solicitudes." : "Estás en línea. OBER buscará servicios cercanos.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cambiar tu disponibilidad.");
    } finally {
      setAvailabilityBusy(false);
    }
  }

  async function rideAction(ride: DriverRide, action: "accept" | "decline" | "arrive" | "start" | "complete" | "cancel") {
    if (!session) return;
    setRideBusy(true);
    setNotice("");
    try {
      await transitionRide({
        session,
        rideId: ride.id,
        action,
        vehicleId: action === "accept" ? dashboard?.vehicles.find((vehicle) => vehicle.service_code === ride.service_code && vehicle.is_active && vehicle.verification_status === "approved")?.id ?? null : null,
      });
      await refreshDashboard();
      setNotice("Estado del servicio actualizado.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo actualizar el servicio.");
    } finally {
      setRideBusy(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    setSession(null);
    setDashboard(null);
    setApplicationSent(false);
    setNotice("Sesión cerrada.");
  }

  const status = dashboard?.profile?.onboarding_status;
  const approvedVehicles = dashboard?.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved") ?? [];

  return (
    <main className="ober-driver-app">
      <style>{driverStyles}</style>
      <header className="driver-header">
        <a href="/" className="driver-brand"><span>O</span> OBER <small>CHOFERES</small></a>
        <nav><a href="/?mode=usuario">Cambiar a usuario</a>{session ? <button onClick={() => void handleSignOut()}>Cerrar sesión</button> : <a href="#registro">Acceso de conductores</a>}</nav>
      </header>

      <section className="driver-hero">
        <div className="driver-intro">
          <span className="driver-kicker">TU CAMINO, TUS OPORTUNIDADES</span>
          <h1>Conduce con <em>OBER.</em></h1>
          <p>Regístrate, verifica tu vehículo y administra tus viajes, ubicación y saldo desde un solo lugar.</p>
          <div className="driver-points"><span>✓ Registro gratuito</span><span>✓ Revisión segura</span><span>✓ Control de tus servicios</span></div>
        </div>
        <div className="driver-summary">
          <div className="driver-summary-icon">↗</div>
          <b>Una sola cuenta. Cuatro servicios.</b>
          <p>Taxi, moto, delivery y envíos, según los servicios habilitados en tu país.</p>
          <div className="driver-service-list">{services.map((item) => <span key={item.value}>{item.label}</span>)}</div>
        </div>
      </section>

      {!session ? (
        <section className="driver-auth" id="registro">
          <div className="driver-auth-heading">
            <span className="driver-kicker">OBER DRIVER ACCOUNT</span>
            <h2>{authMode === "register" ? "Crea tu cuenta de conductor" : "Bienvenido de nuevo"}</h2>
            <p>{authMode === "register" ? "Completa tus datos y enviaremos tu solicitud al equipo de verificación." : "Accede para continuar tu registro o administrar tus viajes."}</p>
          </div>
          <form onSubmit={handleAuth} className="driver-form">
            {authMode === "register" && <>
              <label>Nombre legal completo<input required minLength={2} maxLength={120} autoComplete="name" value={legalName} onChange={(event) => setLegalName(event.target.value)} placeholder="Como aparece en tu documento" /></label>
              <div className="driver-form-grid">
                <label>País<select required value={countryCode} onChange={(event) => { setCountryCode(event.target.value); setCityId(""); }} disabled={marketLoading || countries.length === 0}>{countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select></label>
                <label>Ciudad (opcional)<select value={cityId} onChange={(event) => setCityId(event.target.value)}><option value="">Selecciona tu ciudad</option>{availableCities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
              </div>
              <label>Servicio principal<select value={serviceCode} onChange={(event) => setServiceCode(event.target.value as OberServiceCode)}>{services.map((item) => <option key={item.value} value={item.value}>{item.label} — {item.description}</option>)}</select></label>
            </>}
            <label>Correo electrónico<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="tu@correo.com" /></label>
            <label>Contraseña<input required type="password" minLength={6} autoComplete={authMode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Mínimo 6 caracteres" /></label>
            <button className="driver-primary" type="submit" disabled={busy || (authMode === "register" && (marketLoading || countries.length === 0))}>{busy ? "Procesando…" : authMode === "register" ? "Crear cuenta y enviar solicitud" : "Iniciar sesión"} <span>→</span></button>
          </form>
          <p className="driver-switch">{authMode === "register" ? "¿Ya tienes una cuenta?" : "¿Todavía no eres conductor?"} <button onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setNotice(""); }}> {authMode === "register" ? "Inicia sesión" : "Regístrate aquí"}</button></p>
          {notice && <p className="driver-notice" role="status">{notice}</p>}
          {marketLoading && <p className="driver-muted">Cargando países habilitados…</p>}
          {!marketLoading && countries.length === 0 && <p className="driver-notice">No hay países habilitados para recibir nuevas solicitudes de conductor en este momento.</p>}
        </section>
      ) : (
        <section className="driver-workspace">
          <div className="driver-workspace-top">
            <div><span className="driver-kicker">PANEL DEL CONDUCTOR</span><h2>Hola, {session.user.email || "conductor"}</h2><p>Tu cuenta y tus operaciones de OBER.</p></div>
            <span className="driver-refresh">{dashboardLoading ? "Actualizando…" : "Sincronización en vivo · respaldo cada 3 s"}</span>
          </div>

          {!dashboard?.profile && !applicationSent && <div className="driver-auth driver-application">
            <h3>Completa tu solicitud de conductor</h3>
            <p>Tu cuenta de usuario ya existe. Ahora registra tu solicitud para activar el proceso de verificación.</p>
            <form className="driver-form" onSubmit={async (event) => { event.preventDefault(); setBusy(true); setNotice(""); try { await submitApplication(session); await refreshDashboard(); } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo enviar la solicitud."); } finally { setBusy(false); } }}>
              <label>Nombre legal completo<input required minLength={2} maxLength={120} value={legalName} onChange={(event) => setLegalName(event.target.value)} /></label>
              <div className="driver-form-grid">
                <label>País<select required value={countryCode} onChange={(event) => { setCountryCode(event.target.value); setCityId(""); }}>{countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select></label>
                <label>Ciudad (opcional)<select value={cityId} onChange={(event) => setCityId(event.target.value)}><option value="">Selecciona tu ciudad</option>{availableCities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
              </div>
              <label>Servicio principal<select value={serviceCode} onChange={(event) => setServiceCode(event.target.value as OberServiceCode)}>{services.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <button className="driver-primary" disabled={busy || countries.length === 0}>{busy ? "Enviando…" : "Enviar solicitud"} <span>→</span></button>
            </form>
          </div>}

          {dashboard?.profile && <div className="driver-status-card">
            <div><span className="driver-kicker">ESTADO DE VERIFICACIÓN</span><h3>{status === "approved" ? "Cuenta aprobada" : status === "rejected" ? "Solicitud rechazada" : status === "suspended" ? "Cuenta suspendida" : "Solicitud en revisión"}</h3><p>{status === "approved" ? "Tu cuenta está habilitada. Completa los requisitos del vehículo y activa tu disponibilidad." : "OBER revisará tu información y los documentos enviados. No recibirás viajes hasta que la cuenta y al menos un vehículo estén aprobados."}</p></div>
            <span className={status === "approved" ? "driver-status approved" : "driver-status"}>{status || "pendiente"}</span>
          </div>}

          {dashboard?.approved && <>
            <div className="driver-stats">
              <article><small>Viajes completados</small><b>{dashboard.profile?.completed_trips ?? 0}</b></article>
              <article><small>Saldo disponible</small><b>{new Intl.NumberFormat("es-NI", { style: "currency", currency: dashboard.wallet_currency_code || "NIO" }).format((dashboard.wallet_balance_minor || 0) / Math.pow(10, dashboard.wallet_currency_exponent ?? 2))}</b></article>
              <article><small>Vehículos aprobados</small><b>{approvedVehicles.length}</b></article>
            </div>
            <div className="driver-online-card">
              <div><b>{dashboard.profile?.availability_status === "available" ? "Estás en línea" : "Estás desconectado"}</b><p>{dashboard.wallet_message || "Activa tu disponibilidad para recibir solicitudes cercanas."}</p>{typeof Notification !== "undefined" && Notification.permission !== "granted" && <button className="secondary" type="button" onClick={() => void Notification.requestPermission()}>Activar alertas en este dispositivo</button>}</div>
              <button className="driver-primary" disabled={availabilityBusy || !approvedVehicles.length || (dashboard.wallet_balance_minor || 0) <= 0} onClick={() => void toggleAvailability()}>{availabilityBusy ? "Actualizando…" : dashboard.profile?.availability_status === "available" ? "Desconectarme" : "Conectarme"} <span>↗</span></button>
            </div>
            {dashboard.active_ride ? <article className="driver-ride-card">
              <span className="driver-kicker">SERVICIO ACTIVO · {dashboard.active_ride.status.replaceAll("_", " ")}</span>
              <h3>{dashboard.active_ride.service_code === "moto_taxi" ? "OBER Moto" : dashboard.active_ride.service_code === "taxi" ? "OBER Taxi" : dashboard.active_ride.service_code === "delivery" ? "OBER Delivery" : "OBER Envíos"}</h3>
              <p><b>Recogida:</b> {dashboard.active_ride.pickup_label}</p><p><b>Destino:</b> {dashboard.active_ride.destination_label}</p>
              <div className="driver-actions">
                {["accepted", "driver_arriving", "in_progress"].includes(dashboard.active_ride.status) && <button className="driver-primary" onClick={() => {
                  try {
                    const url = getGoogleMapsNavigationUrl(dashboard.active_ride!);
                    window.open(url, "_blank", "noopener,noreferrer");
                  } catch (error) {
                    setNotice(error instanceof Error ? error.message : "No se pudo abrir Google Maps.");
                  }
                }}><span>↗</span> {dashboard.active_ride.status === "in_progress" ? "Navegar al destino" : "Navegar al punto de recogida"}</button>}
                {dashboard.active_ride.status === "accepted" && <button onClick={() => void rideAction(dashboard.active_ride!, "arrive")} disabled={rideBusy}>Llegué al punto</button>}
                {dashboard.active_ride.status === "driver_arriving" && <button onClick={() => void rideAction(dashboard.active_ride!, "start")} disabled={rideBusy}>Iniciar servicio</button>}
                {dashboard.active_ride.status === "in_progress" && <button onClick={() => void rideAction(dashboard.active_ride!, "complete")} disabled={rideBusy}>Completar servicio</button>}
                {["accepted", "driver_arriving"].includes(dashboard.active_ride.status) && <button className="secondary" onClick={() => void rideAction(dashboard.active_ride!, "cancel")} disabled={rideBusy}>Cancelar</button>}
              </div>
            </article> : <section className="driver-rides">
              <div className="driver-rides-heading"><h3>Solicitudes cercanas</h3><span>{dashboard.available_rides.length} disponibles</span></div>
              {dashboard.available_rides.length === 0 && <p className="driver-muted">No hay solicitudes disponibles en tu zona en este momento.</p>}
              {dashboard.available_rides.map((ride) => <article className="driver-ride-card" key={ride.id}>
                <span className="driver-kicker">NUEVA SOLICITUD · {ride.service_code.toUpperCase()} · {new Date(ride.requested_at).toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit" })}</span>
                {ride.estimated_fare_minor != null && <p><b>Tarifa estimada:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: ride.currency_code || "NIO" }).format(ride.estimated_fare_minor / Math.pow(10, ride.currency_exponent ?? 2))}</p>}
                {ride.offer_distance_km != null && <p><b>Distancia a recogida:</b> {Number(ride.offer_distance_km).toFixed(1)} km</p>}
                {ride.offer_expires_at && <p className="driver-muted"><b>Responder antes de:</b> {new Date(ride.offer_expires_at).toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</p>}
                <p><b>Recogida:</b> {ride.pickup_label}</p><p><b>Destino:</b> {ride.destination_label}</p>
                <div className="driver-actions">
                  <button className="driver-primary" disabled={rideBusy || !approvedVehicles.some((vehicle) => vehicle.service_code === ride.service_code)} onClick={() => void rideAction(ride, "accept")}>Aceptar solicitud <span>→</span></button>
                  <button className="secondary" disabled={rideBusy} onClick={() => void rideAction(ride, "decline")}>Rechazar</button>
                </div>
              </article>)}
            </section>}
          </>}

          {session && <DriverOperations mode="driver" session={session} />}
          {notice && <p className="driver-notice" role="status">{notice}</p>}
        </section>
      )}

      <footer className="driver-footer"><span>© {new Date().getFullYear()} OBER Mobility</span><span>Conduce con seguridad. Muévete con libertad.</span></footer>
    </main>
  );
}

const driverStyles = `
.ober-driver-app{min-height:100vh;background:#10120f;color:#f5f6f3;padding:0 clamp(16px,5vw,76px);font-family:"DM Sans",Arial,sans-serif}
.driver-header{height:76px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff18;gap:16px}
.driver-brand{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;font-weight:900;letter-spacing:-.5px}.driver-brand>span{width:34px;height:34px;display:grid;place-items:center;border-radius:10px;background:#d9ff54;color:#15180f;font-size:24px}.driver-brand small{font-size:9px;letter-spacing:1.6px;color:#d9ff54;margin-left:4px}
.driver-header nav{display:flex;align-items:center;gap:18px}.driver-header nav a,.driver-header nav button{color:#c4c9bd;text-decoration:none;background:transparent;border:0;font-size:12px}
.driver-hero{max-width:1120px;margin:0 auto;display:grid;grid-template-columns:1.25fr .75fr;gap:36px;align-items:center;padding:64px 0 46px}
.driver-kicker{font-size:9px;letter-spacing:1.8px;color:#d9ff54;font-weight:800}
.driver-intro h1{font:800 clamp(42px,6vw,72px)/1.02 Manrope,Arial,sans-serif;letter-spacing:-3px;margin:13px 0}.driver-intro h1 em{font-style:normal;color:#d9ff54}.driver-intro>p{max-width:570px;color:#aab0a3;line-height:1.8;font-size:14px}
.driver-points{display:flex;flex-wrap:wrap;gap:16px;margin-top:24px;color:#d9e3c9;font-size:11px}
.driver-summary{border:1px solid #ffffff1a;border-radius:18px;background:linear-gradient(145deg,#20251b,#171b15);padding:24px}.driver-summary-icon{width:42px;height:42px;display:grid;place-items:center;border-radius:12px;background:#d9ff541c;color:#d9ff54;font-size:24px;margin-bottom:18px}.driver-summary>b{font-size:16px}.driver-summary>p{font-size:12px;color:#aab0a3;line-height:1.7}.driver-service-list{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px}.driver-service-list span{background:#ffffff0a;border:1px solid #ffffff10;border-radius:8px;padding:9px;font-size:10px;color:#e4ebd8}
.driver-auth,.driver-workspace{width:min(100%,920px);margin:0 auto 54px}.driver-auth{max-width:700px;border:1px solid #ffffff1a;background:#191e17;border-radius:18px;padding:clamp(18px,4vw,32px)}.driver-auth-heading h2,.driver-workspace-top h2{font:750 27px Manrope,Arial,sans-serif;letter-spacing:-1px;margin:8px 0}.driver-auth-heading p,.driver-workspace-top p{color:#aab0a3;font-size:12px;line-height:1.7;margin:0 0 18px}
.driver-form{display:grid;gap:14px}.driver-form label{display:grid;gap:7px;color:#d8dfd0;font-size:11px}.driver-form input,.driver-form select{width:100%;min-height:44px;border:1px solid #46513b;border-radius:9px;background:#0c100b;color:#fff;padding:11px 12px;font:inherit;font-size:12px}.driver-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.driver-primary{min-height:45px;padding:0 17px;border:0;border-radius:10px;background:#d9ff54;color:#15180f;font-size:11px;font-weight:850;display:flex;align-items:center;justify-content:center;gap:12px}.driver-primary:disabled{opacity:.55;cursor:not-allowed}.driver-primary span{font-size:18px}.driver-switch{font-size:11px;color:#aab0a3;margin:18px 0 0}.driver-switch button{border:0;background:none;color:#d9ff54;font-weight:700}
.driver-notice{border:1px solid #d9ff5450;background:#d9ff540d;color:#e4edcf;padding:12px;border-radius:9px;font-size:11px;line-height:1.65}.driver-muted{color:#9da596;font-size:12px;line-height:1.7}
.driver-workspace{padding:38px 0}.driver-workspace-top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:22px}.driver-workspace-top h2{margin:7px 0 4px}.driver-refresh{font-size:10px;color:#aab0a3}
.driver-status-card,.driver-online-card{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:18px;border:1px solid #ffffff18;background:#1a2018;border-radius:14px;margin:16px 0}.driver-status-card h3{margin:8px 0 4px}.driver-status-card p,.driver-online-card p{margin:4px 0 0;color:#aab0a3;font-size:11px;line-height:1.7}.driver-status{white-space:nowrap;border-radius:30px;padding:7px 11px;background:#3c2b19;color:#ffd29a;font-size:10px}.driver-status.approved{background:#20331a;color:#d9ff54}
.driver-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:16px 0}.driver-stats article{padding:16px;border-radius:12px;background:#1a2018;border:1px solid #ffffff15;display:grid;gap:8px}.driver-stats small{font-size:10px;color:#aab0a3}.driver-stats b{font-size:22px}.driver-online-card>div{min-width:0}.driver-online-card .driver-primary{min-width:160px}
.driver-rides{margin:20px 0}.driver-rides-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.driver-rides-heading h3{font:700 20px Manrope,Arial,sans-serif}.driver-rides-heading span{font-size:10px;color:#d9ff54}
.driver-ride-card{margin:12px 0;padding:17px;border-radius:13px;border:1px solid #ffffff19;background:#1a2018}.driver-ride-card h3{margin:8px 0}.driver-ride-card p{font-size:12px;color:#cbd2c2;line-height:1.6}.driver-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:14px}.driver-actions button{min-height:40px;padding:0 14px;border:0;border-radius:9px;background:#d9ff54;color:#15180f;font-size:11px;font-weight:800}.driver-actions button.secondary{background:#30372a;color:#fff}.driver-actions button:disabled{opacity:.5}
.driver-application{max-width:none;margin:20px 0}.driver-footer{max-width:1120px;margin:0 auto;border-top:1px solid #ffffff17;padding:22px 0 28px;display:flex;justify-content:space-between;gap:12px;color:#858d7e;font-size:10px}
@media(max-width:760px){.driver-hero{grid-template-columns:1fr;padding:42px 0 28px;gap:22px}.driver-intro h1{font-size:clamp(42px,12vw,62px)}.driver-workspace-top,.driver-status-card,.driver-online-card{align-items:flex-start;flex-direction:column}.driver-stats{grid-template-columns:1fr 1fr}.driver-stats article:last-child{grid-column:1/-1}.driver-online-card .driver-primary{width:100%}.driver-form-grid{grid-template-columns:1fr}.driver-header{height:68px}.driver-header nav{gap:10px}.driver-header nav a,.driver-header nav button{font-size:10px}.driver-footer{flex-direction:column}.driver-summary{padding:19px}}
@media(max-width:390px){.ober-driver-app{padding:0 13px}.driver-brand{font-size:13px}.driver-brand small{font-size:8px}.driver-header nav a:first-child{display:none}.driver-stats{grid-template-columns:1fr}.driver-stats article:last-child{grid-column:auto}}
`;
