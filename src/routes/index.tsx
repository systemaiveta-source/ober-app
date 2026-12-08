import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity, ArrowDownLeft, ArrowRight, Bike, CarFront, Bell, Clock3,
  Compass, CreditCard, LocateFixed, LogOut, MapPin, Package, PackageCheck,
  RefreshCw, ShieldCheck, Truck, UserRound, Wallet, X,
} from "lucide-react";
import { checkGoogleProvider } from "@/lib/google-auth";
import { SUPABASE_URL, SUPABASE_ANON_KEY, isSupabaseConfigured, supabase } from "@/lib/supabase";
import { enableOberPush } from "@/lib/push";
import { OberMap } from "@/components/OberMap";
import { ServiceTrackingMap } from "@/components/ServiceTrackingMap";
import { shouldPublishLocation } from "@/lib/tracking";
import { googleGeocode } from "@/lib/maps.functions";

type Role = "customer" | "driver" | "courier" | "admin" | "dispatcher";
type ServiceType = "taxi" | "delivery" | "parcel";
type Profile = { id: string; full_name: string; phone: string | null; role: Role };
type ManagedUser = Profile & { original_role: Role; driver_verified: boolean; driver_available: boolean; driver_rating: number };
type Service = {
  id: string; customer_id: string; driver_id: string | null; service_type: ServiceType;
  status: string; pickup_label: string; pickup_lat: number; pickup_lng: number;
  destination_label: string; destination_lat: number; destination_lng: number;
  estimated_fare: number; currency: string; requested_at: string;
};

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Ober — Plataforma de movilidad" },
    { name: "description", content: "Taxi, delivery y envíos con seguimiento en tiempo real." },
    { property: "og:title", content: "Ober — Plataforma de movilidad" },
    { property: "og:description", content: "Solicita un taxi, una entrega o un envío y sigue cada servicio en un mapa." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: OberApp,
});

const serviceLabels: Record<ServiceType, string> = {
  taxi: "Taxi", delivery: "Delivery", parcel: "Envíos",
};
const statusLabels: Record<string, string> = {
  requested: "Buscando conductor", accepted: "Conductor asignado", arriving: "En camino a recogerte",
  in_progress: "Servicio en curso", completed: "Completado", cancelled: "Cancelado",
};
const money = (amount: number, currency = "NIO") =>
  new Intl.NumberFormat("es-NI", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
const distanceKm = (a: number, b: number, c: number, d: number) => {
  const rad = (n: number) => n * Math.PI / 180;
  const x = Math.sin(rad(c-a)/2)**2 + Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
};

function OberApp() {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup" | "reset" | "recovery">("login");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState("");
  const [services, setServices] = useState<Service[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [tab, setTab] = useState<"overview" | "services" | "profile" | "users">("overview");
  const [kind, setKind] = useState<ServiceType>("taxi");
  const [pickup, setPickup] = useState("Mi ubicación actual");
  const [destination, setDestination] = useState("");
  const [recipient, setRecipient] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [packageInfo, setPackageInfo] = useState("");
  const [notes, setNotes] = useState("");
  const [position, setPosition] = useState<{lat:number;lng:number} | null>(null);
  const [geoMessage, setGeoMessage] = useState("Activa tu ubicación para solicitar un servicio.");
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState(false);

  const loadProfile = useCallback(async (userId: string) => {
    if (!supabase) return;
    const { data: existing, error: readError } = await supabase
      .from("ober_profiles")
      .select("id,full_name,phone,role")
      .eq("id", userId)
      .maybeSingle();
    if (readError) {
      setAuthError("No se pudo leer tu perfil. Verifica que el esquema de Ober esté instalado.");
      return;
    }

    // Google OAuth can create an auth.users row without creating the matching
    // Ober profile. Create a least-privilege customer profile on first login.
    if (!existing) {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user || user.id !== userId) {
        setAuthError("No se pudo verificar tu cuenta para preparar el perfil de Ober.");
        return;
      }
      const metadata = user.user_metadata ?? {};
      const full_name = String(
        metadata["full_name"] || metadata["name"] || user.email?.split("@")[0] || "Usuario Ober",
      ).slice(0, 120);
      const phone = typeof metadata["phone"] === "string" && metadata["phone"].trim()
        ? metadata["phone"].trim().slice(0, 40)
        : null;
      const { error: createError } = await supabase
        .from("ober_profiles")
        .upsert(
          { id: userId, full_name, phone, role: "customer" },
          { onConflict: "id", ignoreDuplicates: true },
        );
      if (createError) {
        setAuthError("No se pudo crear tu perfil de Ober. Intenta cerrar sesión y volver a entrar.");
        return;
      }
    }

    const { data: profile, error: profileError } = await supabase
      .from("ober_profiles")
      .select("id,full_name,phone,role")
      .eq("id", userId)
      .single();
    if (profileError || !profile) {
      setAuthError("No se pudo preparar tu perfil de Ober. Intenta nuevamente.");
      return;
    }
    setProfile(profile as Profile);
    setAuthError("");
  }, []);

  const loadServices = useCallback(async () => {
    if (!supabase || !session?.user?.id) return;
    const query = supabase.from("ober_service_requests").select("*").order("created_at", { ascending: false }).limit(40);
    const { data, error } = profile?.role === "admin" || profile?.role === "dispatcher"
      ? await query
      : profile?.role === "driver" || profile?.role === "courier"
        ? await query.or("status.eq.requested,driver_id.eq." + session.user.id)
        : await query.eq("customer_id", session.user.id);
    if (!error && data) setServices(data as Service[]);
  }, [session, profile]);

  const loadUsers = useCallback(async () => {
    if (!supabase || profile?.role !== "admin") return;
    const [profilesResult, driversResult] = await Promise.all([
      supabase.from("ober_profiles").select("id,full_name,phone,role").order("created_at", { ascending: false }).limit(200),
      supabase.from("ober_driver_profiles").select("user_id,is_verified,is_available,rating"),
    ]);
    if (profilesResult.error || driversResult.error) {
      setNotice("No se pudo cargar la administración de usuarios. Verifica los permisos del administrador.");
      return;
    }
    const drivers = new Map((driversResult.data ?? []).map((driver) => [driver.user_id, driver]));
    setManagedUsers((profilesResult.data ?? []).map((item) => {
      const driver = drivers.get(item.id);
      return {
        ...(item as Profile),
        original_role: item.role as Role,
        driver_verified: driver?.is_verified ?? false,
        driver_available: driver?.is_available ?? false,
        driver_rating: Number(driver?.rating ?? 5),
      };
    }));
  }, [profile?.role]);

  async function saveManagedRole(user: ManagedUser) {
    if (!supabase || profile?.role !== "admin" || user.role === user.original_role) return;
    setBusy(true); setNotice("");
    const { error } = await supabase.from("ober_profiles").update({ role: user.role }).eq("id", user.id);
    if (!error && (user.role === "driver" || user.role === "courier")) {
      const { error: driverError } = await supabase.from("ober_driver_profiles")
        .upsert({ user_id: user.id }, { onConflict: "user_id" });
      if (driverError) {
        setNotice("El rol se guardó, pero no se pudo crear el perfil operativo del conductor: " + driverError.message);
        setBusy(false);
        await loadUsers();
        return;
      }
    }
    if (error) setNotice(error.message);
    else setNotice("Rol actualizado. Los permisos se aplican desde Supabase.");
    setBusy(false);
    await loadUsers();
  }

  async function setDriverVerification(userId: string, verified: boolean) {
    if (!supabase || profile?.role !== "admin") return;
    setBusy(true); setNotice("");
    const { error } = await supabase.from("ober_driver_profiles")
      .upsert({ user_id: userId, is_verified: verified, is_available: false }, { onConflict: "user_id" });
    if (error) setNotice(error.message);
    else setNotice(verified ? "Conductor verificado. Ya puede ponerse disponible." : "Verificación retirada y conductor desconectado.");
    setBusy(false);
    await loadUsers();
  }

  useEffect(() => {
    if (tab === "users" && profile?.role === "admin") void loadUsers();
  }, [tab, profile?.role, loadUsers]);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      if (data.session?.user) void loadProfile(data.session.user.id);
      else setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setAuthMode("recovery");
        setNotice("Crea una contraseña nueva para tu cuenta Ober.");
        setBusy(false);
      }
      setSession(nextSession);
      if (nextSession?.user) {
        window.setTimeout(() => void loadProfile(nextSession.user.id), 0);
      } else { setProfile(null); setServices([]); setLoading(false); }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, [loadProfile]);

  useEffect(() => {
    if (!session?.user || !profile) { setLoading(false); return; }
    void loadServices().finally(() => setLoading(false));
    const channel = supabase!.channel("ober-live-" + session.user.id)
      .on("postgres_changes", { event: "*", schema: "public", table: "ober_service_requests" }, () => void loadServices())
      .subscribe();
    return () => { void supabase!.removeChannel(channel); };
  }, [session, profile, loadServices]);

  useEffect(() => {
    if (!navigator.geolocation) { setGeoMessage("Este navegador no permite geolocalización."); return; }
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => { setPosition({ lat: coords.latitude, lng: coords.longitude }); setGeoMessage("Ubicación detectada."); },
      () => setGeoMessage("No pudimos acceder a tu ubicación. Revisa los permisos del navegador."),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const publishLocation = !!profile && shouldPublishLocation(profile.id, services);
  useEffect(() => {
    if (!profile || !supabase || !position || !publishLocation ||
      (profile.role !== "driver" && profile.role !== "courier")) return;
    let alive = true;
    void supabase.from("ober_driver_locations").upsert({
      driver_id: profile.id, latitude: position.lat, longitude: position.lng, recorded_at: new Date().toISOString(),
    }).then(({ error }) => {
      if (alive && error) setNotice("No se pudo compartir tu ubicación. Revisa tu conexión y los permisos de Ober.");
    });
    return () => { alive = false; };
  }, [position, publishLocation, profile]);

  const activeServices = useMemo(() => services.filter((s) => !["completed","cancelled"].includes(s.status)), [services]);
  const isDriver = profile?.role === "driver" || profile?.role === "courier";
  const isAdmin = profile?.role === "admin" || profile?.role === "dispatcher";

  async function authenticate(event: FormEvent) {
    event.preventDefault();
    if (!supabase) { setAuthError("Ober no está conectado con su servicio de cuentas."); return; }
    setBusy(true); setAuthError(""); setNotice("");
    try {
      if (authMode === "reset") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin + "/",
        });
        if (error) throw error;
        setNotice("Si existe una cuenta con ese correo, recibirás un enlace para restablecer tu contraseña.");
        setAuthMode("login");
        return;
      }
      if (authMode === "recovery") {
        if (password.length < 8) throw new Error("La contraseña debe tener al menos 8 caracteres.");
        if (password !== confirmPassword) throw new Error("Las contraseñas no coinciden.");
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        await supabase.auth.signOut();
        setPassword(""); setConfirmPassword(""); setAuthMode("login");
        setNotice("Contraseña actualizada. Ya puedes iniciar sesión con tu nueva contraseña.");
        return;
      }
      const result = authMode === "signup"
        ? await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: fullName.trim(), phone: phone.trim() }, emailRedirectTo: window.location.origin + "/" } })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (authMode === "signup" && !result.data.session) {
        setNotice("Revisa tu correo para confirmar la cuenta y después inicia sesión.");
        setAuthMode("login");
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "No se pudo completar la operación. Intenta nuevamente.");
    } finally { setBusy(false); }
  }

  async function signInWithGoogle() {
    if (!supabase) return;
    setBusy(true); setAuthError(""); setNotice("");
    try {
      await checkGoogleProvider(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin + "/",
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "No pudimos iniciar el acceso con Google. Intenta de nuevo.");
      setBusy(false);
    }
  }

  async function signOut() { await supabase?.auth.signOut(); setSession(null); setProfile(null); }

  async function enableNotifications() {
    if (!profile) return;
    try { await enableOberPush(profile.id); setNotice("Notificaciones activadas en este dispositivo."); }
    catch (error) { setNotice(error instanceof Error ? error.message : "No se pudieron activar las notificaciones."); }
  }

  async function geocode(query: string) {
    const accessToken = (await supabase?.auth.getSession())?.data.session?.access_token ?? "";
    const result = await googleGeocode({ data: { address: query, accessToken } });
    if (result.status === "ok") return { lat: result.lat, lng: result.lng, label: result.label };
    if (result.status === "not_found") throw new Error("Google Maps no encontró esa dirección. Agrega ciudad, barrio o punto de referencia.");
    const response = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(query + ", Nicaragua"));
    if (!response.ok) throw new Error("No pudimos localizar el destino. Intenta con una dirección más precisa.");
    const results = await response.json();
    if (!results[0]) throw new Error("No encontramos esa dirección. Agrega ciudad, barrio o punto de referencia.");
    return { lat: Number(results[0].lat), lng: Number(results[0].lon), label: String(results[0].display_name) };
  }

  async function createService(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || !session?.user || !position) { setNotice("Necesitamos tu ubicación actual para continuar."); return; }
    setBusy(true); setNotice("");
    try {
      const dest = await geocode(destination);
      const km = distanceKm(position.lat, position.lng, dest.lat, dest.lng);
      const base = kind === "taxi" ? 45 : kind === "delivery" ? 55 : 65;
      const fare = Math.max(base, base + km * (kind === "taxi" ? 12 : 10));
      const { data, error } = await supabase.from("ober_service_requests").insert({
        customer_id: session.user.id, service_type: kind, status: "requested",
        pickup_label: pickup, pickup_lat: position.lat, pickup_lng: position.lng,
        destination_label: dest.label, destination_lat: dest.lat, destination_lng: dest.lng,
        recipient_name: recipient || null, recipient_phone: recipientPhone || null,
        package_description: packageInfo || null, notes: notes || null,
        estimated_fare: Number(fare.toFixed(2)), currency: "NIO",
      }).select().single();
      if (error) throw error;
      setServices((old) => [data as Service, ...old]);
      setDestination(""); setRecipient(""); setRecipientPhone(""); setPackageInfo(""); setNotes("");
      setNotice("Solicitud creada. Ober está buscando un conductor disponible.");
      setTab("services");
    } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo crear la solicitud."); }
    finally { setBusy(false); }
  }

  async function driverAction(service: Service, action: "accept" | "arriving" | "start" | "complete" | "cancel") {
    if (!supabase || !profile) return;
    setBusy(true); setNotice("");
    const updates: Record<string, any> = {
      accept: { driver_id: profile.id, status: "accepted", accepted_at: new Date().toISOString() },
      arriving: { status: "arriving" }, start: { status: "in_progress", started_at: new Date().toISOString() },
      complete: { status: "completed", completed_at: new Date().toISOString() },
      cancel: { status: "cancelled", cancelled_at: new Date().toISOString() },
    };
    const { error } = await supabase.from("ober_service_requests").update(updates[action]).eq("id", service.id);
    if (error) setNotice(error.message);
    else {
      await supabase.from("ober_service_events").insert({ service_id: service.id, actor_id: profile.id, event_type: action, message: statusLabels[updates[action].status] ?? "Conductor asignado" });
      await supabase.functions.invoke("send-push", { body: { serviceId: service.id, title: "Actualización de Ober", body: statusLabels[updates[action].status] ?? "Tu servicio se ha actualizado." } });
      setNotice("Estado actualizado.");
      await loadServices();
    }
    setBusy(false);
  }

  async function toggleAvailability() {
    if (!supabase || !profile) return;
    const next = !available; setAvailable(next);
    const { error } = await supabase.from("ober_driver_profiles").upsert({ user_id: profile.id, is_available: next });
    if (error) { setAvailable(!next); setNotice(error.message); }
  }

  if (!isSupabaseConfigured) return <SetupScreen />;
  if (loading) return <div className="ober-loading"><div className="ober-spinner"/>Cargando Ober…</div>;
  if (!session || authMode === "recovery") return <AuthScreen {...{ authMode,setAuthMode,email,setEmail,password,setPassword,confirmPassword,setConfirmPassword,fullName,setFullName,phone,setPhone,authenticate,signInWithGoogle,busy,authError,notice }} />;
  if (!profile) return <div className="ober-loading"><div className="ober-spinner"/>Preparando tu perfil… {authError && <p>{authError}</p>}</div>;

  return <main className="ober-console">
    <aside className="ober-sidebar">
      <a className="ober-console-brand" href="/"><span className="ober-brand-mark">O</span><span>Ober<small>MOVE THE CITY</small></span></a>
      <div className="ober-side-label">ESPACIO DE TRABAJO</div>
      <button className={tab === "overview" ? "ober-side-link active" : "ober-side-link"} onClick={() => setTab("overview")}><Activity size={18}/> Resumen</button>
      <button className={tab === "services" ? "ober-side-link active" : "ober-side-link"} onClick={() => setTab("services")}><CarFront size={18}/> {isDriver ? "Solicitudes" : "Mis servicios"}<span>{activeServices.length}</span></button>
      <button className={tab === "profile" ? "ober-side-link active" : "ober-side-link"} onClick={() => setTab("profile")}><UserRound size={18}/> Mi cuenta</button>
      {profile.role === "admin" && <button className={tab === "users" ? "ober-side-link active" : "ober-side-link"} onClick={() => setTab("users")}><ShieldCheck size={18}/> Usuarios y conductores</button>}
      <div className="ober-side-bottom"><div className="ober-user-chip"><span>{(profile.full_name || "O").slice(0,1).toUpperCase()}</span><div><b>{profile.full_name || "Usuario Ober"}</b><small>{profile.role}</small></div></div><button className="ober-side-link" onClick={signOut}><LogOut size={18}/> Cerrar sesión</button></div>
    </aside>
    <section className="ober-main">
      <header className="ober-topbar"><div><span className="ober-kicker">PLATAFORMA DE MOVILIDAD</span><h1>{tab === "overview" ? "Tu espacio Ober" : tab === "services" ? (isDriver ? "Centro de solicitudes" : "Tus servicios") : tab === "users" ? "Administración" : "Mi cuenta"}</h1></div><div className="ober-top-actions"><span className="ober-live-indicator"><i/> Sistema conectado</span><button className="ober-notification-button" onClick={enableNotifications} title="Activar notificaciones push"><Bell size={17}/></button><span className="ober-avatar">{(profile.full_name || "O").slice(0,1).toUpperCase()}</span></div></header>
      {notice && <div className="ober-notice"><span>{notice}</span><button onClick={() => setNotice("")}><X size={16}/></button></div>}
      {tab === "overview" && <>
        <div className="ober-welcome"><div><span className="ober-kicker">HOLA, {((profile.full_name || "USUARIO").split(" ")[0] ?? "").toUpperCase()}</span><h2>¿Qué hacemos por ti hoy?</h2><p>Solicita un viaje, envía un paquete o gestiona tus servicios desde un solo lugar.</p></div><div className="ober-welcome-icon"><Compass size={42}/></div></div>
        <div className="ober-stat-grid">
          <Stat icon={<Activity/>} label="Servicios activos" value={String(activeServices.length)} detail="En seguimiento"/>
          <Stat icon={<Clock3/>} label="Servicios registrados" value={String(services.length)} detail="Últimos movimientos"/>
          <Stat icon={<ShieldCheck/>} label="Tu perfil" value={profile.role === "customer" ? "Cliente" : profile.role === "admin" ? "Administrador" : profile.role === "dispatcher" ? "Despachador" : "Conductor"} detail="Acceso verificado"/>
        </div>
        {isDriver && <div className="ober-availability"><div><b>Disponibilidad de conductor</b><p>Activa tu estado para recibir nuevas solicitudes.</p></div><button className={available ? "ober-toggle on" : "ober-toggle"} onClick={toggleAvailability}>{available ? "En línea" : "Desconectado"}</button></div>}
        {isAdmin && <div className="ober-admin-banner"><ShieldCheck/><div><b>Consola de operaciones</b><p>Vista operativa de solicitudes y servicios registrados en Ober.</p></div><button onClick={() => setTab("services")}>Ver operaciones <ArrowRight size={16}/></button></div>}
        {!isDriver && !isAdmin && <div className="ober-booking">
          <div className="ober-booking-heading"><div><span className="ober-kicker">SERVICIOS Ober</span><h3>¿A dónde vamos?</h3></div><span className="ober-secure"><ShieldCheck size={15}/> Solicitud segura</span></div>
          <div className="ober-service-choices">
            {(["taxi","delivery","parcel"] as ServiceType[]).map((type) => <button key={type} className={kind === type ? "ober-choice selected" : "ober-choice"} onClick={() => setKind(type)}>{type === "taxi" ? <CarFront/> : type === "delivery" ? <Bike/> : <Package/>}<span>{serviceLabels[type]}</span></button>)}
          </div>
          <form onSubmit={createService} className="ober-booking-form">
            <label>Punto de recogida<input value={pickup} onChange={(e) => setPickup(e.target.value)} required/></label>
            <label>Destino<input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Dirección, barrio o lugar de referencia" required/></label>
            {kind !== "taxi" && <div className="ober-form-grid"><label>Nombre de quien recibe<input value={recipient} onChange={(e)=>setRecipient(e.target.value)} placeholder="Nombre"/></label><label>Teléfono de contacto<input value={recipientPhone} onChange={(e)=>setRecipientPhone(e.target.value)} placeholder="+505…" /></label><label className="span-two">Descripción del paquete<input value={packageInfo} onChange={(e)=>setPackageInfo(e.target.value)} placeholder="Qué debemos recoger o entregar"/></label></div>}
            <label>Indicaciones adicionales<input value={notes} onChange={(e)=>setNotes(e.target.value)} placeholder="Punto de referencia, detalles…"/></label>
            <OberMap pickup={position ? { ...position, label: pickup } : null} className="ober-map"/>
            <div className="ober-booking-footer"><span className="ober-location-state"><LocateFixed size={15}/>{geoMessage}</span><button className="ober-primary" disabled={busy || !position}>{busy ? "Procesando…" : "Solicitar " + serviceLabels[kind]} <ArrowRight size={17}/></button></div>
          </form>
        </div>}
        <div className="ober-section-title"><div><span className="ober-kicker">ACTIVIDAD RECIENTE</span><h3>Servicios recientes</h3></div><button onClick={() => setTab("services")}>Ver todos <ArrowRight size={15}/></button></div>
        <ServiceList items={services.slice(0,4)} isDriver={!!isDriver} isAdmin={!!isAdmin} onAction={driverAction} busy={busy}/>
      </>}
      {tab === "services" && <><div className="ober-section-title"><div><span className="ober-kicker">ACTUALIZACIÓN EN VIVO</span><h3>{isAdmin ? "Todas las operaciones" : isDriver ? "Solicitudes disponibles y asignadas" : "Historial de servicios"}</h3></div><button onClick={() => void loadServices()}><RefreshCw size={15}/> Actualizar</button></div><ServiceList items={services} isDriver={!!isDriver} isAdmin={!!isAdmin} onAction={driverAction} busy={busy}/></>}
      {tab === "users" && profile.role === "admin" && <section className="ober-admin-users">
        <div className="ober-section-title"><div><span className="ober-kicker">CONTROL DE ACCESO</span><h3>Usuarios y conductores</h3></div><button onClick={() => void loadUsers()}><RefreshCw size={15}/> Actualizar</button></div>
        <p className="ober-admin-help">Asigna roles desde la cuenta administrativa. La verificación de conductores se controla en la base de datos y no puede aprobarla el propio conductor.</p>
        {managedUsers.length === 0 ? <div className="ober-empty"><UserRound size={28}/><b>No hay usuarios para mostrar</b><p>Los perfiles registrados aparecerán aquí.</p></div> : managedUsers.map((user) => <article className="ober-admin-user-row" key={user.id}>
          <div className="ober-admin-user-main"><b>{user.full_name || "Usuario Ober"}</b><small>{user.phone || "Sin teléfono"} · {user.id.slice(0,8)}</small>{(user.role === "driver" || user.role === "courier") && <small>{user.driver_verified ? "Conductor verificado" : "Pendiente de verificación"} · {user.driver_available ? "Disponible" : "Desconectado"}</small>}</div>
          <label>Rol<select value={user.role} disabled={busy || user.id === profile.id} onChange={(event) => setManagedUsers((old) => old.map((item) => item.id === user.id ? { ...item, role: event.target.value as Role } : item))}>
            <option value="customer">Cliente</option><option value="driver">Conductor</option><option value="courier">Repartidor</option><option value="dispatcher">Despachador</option><option value="admin">Administrador</option>
          </select></label>
          {user.role !== user.original_role && user.id !== profile.id && <button className="ober-outline" disabled={busy} onClick={() => void saveManagedRole(user)}>Guardar rol</button>}
          {(user.role === "driver" || user.role === "courier") && <button className="ober-outline" disabled={busy || user.role !== user.original_role} onClick={() => void setDriverVerification(user.id, !user.driver_verified)}>{user.driver_verified ? "Retirar verificación" : "Aprobar conductor"}</button>}
        </article>)}
      </section>}
      {tab === "profile" && <div className="ober-profile-card"><div className="ober-profile-avatar">{(profile.full_name || "O").slice(0,1).toUpperCase()}</div><h2>{profile.full_name || "Usuario Ober"}</h2><p>{session.user.email}</p><div className="ober-profile-details"><span>Rol</span><b>{profile.role}</b><span>Teléfono</span><b>{profile.phone || "No agregado"}</b><span>Identificador</span><b>{profile.id.slice(0,8)}…</b></div><button className="ober-outline" onClick={signOut}><LogOut size={16}/> Cerrar sesión</button></div>}
    </section>
  </main>;
}

function Stat({ icon, label, value, detail }: {icon:React.ReactNode;label:string;value:string;detail:string}) {
  return <article className="ober-stat"><span>{icon}</span><small>{label}</small><strong>{value}</strong><em>{detail}</em></article>;
}

function ServiceList({items,isDriver,isAdmin,onAction,busy}:{items:Service[];isDriver:boolean;isAdmin:boolean;onAction:(s:Service,a:"accept"|"arriving"|"start"|"complete"|"cancel")=>void;busy:boolean}) {
  if (!items.length) return <div className="ober-empty"><PackageCheck size={30}/><b>Aún no hay servicios</b><p>Cuando se creen solicitudes, aparecerán aquí.</p></div>;
  return <div className="ober-service-list">{items.map((service) => <article className="ober-service-card" key={service.id}><div className="ober-service-row">
    <span className={"ober-service-icon " + service.service_type}>{service.service_type === "taxi" ? <CarFront/> : service.service_type === "delivery" ? <Bike/> : <Package/>}</span>
    <div className="ober-service-detail"><b>{serviceLabels[service.service_type]} · {money(Number(service.estimated_fare),service.currency)}</b><span><MapPin size={13}/>{service.pickup_label}</span><span><ArrowDownLeft size={13}/>{service.destination_label}</span><small>{new Date(service.requested_at).toLocaleString("es-NI")}</small></div>
    <div className="ober-service-state"><span className={"ober-status " + service.status}>{statusLabels[service.status] || service.status}</span>
      {isDriver && service.status === "requested" && <button disabled={busy} onClick={()=>onAction(service,"accept")}>Aceptar</button>}
      {isDriver && service.status === "accepted" && <button disabled={busy} onClick={()=>onAction(service,"arriving")}>Voy en camino</button>}
      {isDriver && service.status === "arriving" && <button disabled={busy} onClick={()=>onAction(service,"start")}>Iniciar</button>}
      {isDriver && service.status === "in_progress" && <button disabled={busy} onClick={()=>onAction(service,"complete")}>Completar</button>}
      {isAdmin && <small>Cliente: {service.customer_id.slice(0,8)}</small>}
      {!isDriver && !isAdmin && service.status === "requested" && <button disabled={busy} onClick={()=>onAction(service,"cancel")}>Cancelar solicitud</button>}
    </div>
  </div><ServiceTrackingMap service={service}/></article>)}</div>;
}

function AuthScreen(props:any) {
  const recovery = props.authMode === "recovery";
  const reset = props.authMode === "reset";
  const signup = props.authMode === "signup";
  return <main className="ober-auth-shell"><section className="ober-auth-art"><span className="ober-brand-mark">O</span><span className="ober-kicker">MOVE THE CITY</span><h1>La ciudad<br/>se mueve contigo.</h1><p>Tu próximo viaje, entrega o envío empieza aquí.</p><div className="ober-auth-art-footer"><CarFront/><Bike/><PackageCheck/><span>Ober · MOVILIDAD EN TIEMPO REAL</span></div></section><section className="ober-auth-panel"><div className="ober-auth-form-wrap"><span className="ober-kicker">BIENVENIDO A Ober</span><h2>{recovery ? "Nueva contraseña" : reset ? "Recupera tu cuenta" : signup ? "Crea tu cuenta" : "Inicia sesión"}</h2><p>{recovery ? "Elige una contraseña segura para volver a entrar." : reset ? "Te enviaremos un enlace seguro a tu correo." : "Accede a tus servicios y mantente en movimiento."}</p>{props.notice && <div className="ober-notice" role="status">{props.notice}</div>}{props.authError && <div className="ober-error" role="alert">{props.authError}</div>}<form onSubmit={props.authenticate}>
    {signup && <><label>Nombre completo<input value={props.fullName} onChange={(e)=>props.setFullName(e.target.value)} required autoComplete="name"/></label><label>Teléfono<input value={props.phone} onChange={(e)=>props.setPhone(e.target.value)} placeholder="+505" autoComplete="tel"/></label></>}
    {!reset && !recovery && <><button type="button" className="ober-google-button" onClick={props.signInWithGoogle} disabled={props.busy}><span className="ober-google-mark">G</span> Continuar con Google</button><div className="ober-auth-divider"><span>o continúa con tu correo</span></div></>}
    {!recovery && <label>Correo electrónico<input type="email" value={props.email} onChange={(e)=>props.setEmail(e.target.value)} required autoComplete="email"/></label>}
    {!reset && <label>{recovery ? "Nueva contraseña" : "Contraseña"}<input type="password" value={props.password} onChange={(e)=>props.setPassword(e.target.value)} minLength={8} required autoComplete={recovery || signup ? "new-password" : "current-password"}/></label>}
    {recovery && <label>Confirmar contraseña<input type="password" value={props.confirmPassword} onChange={(e)=>props.setConfirmPassword(e.target.value)} minLength={8} required autoComplete="new-password"/></label>}
    <button className="ober-primary full" disabled={props.busy}>{props.busy ? "Un momento…" : recovery ? "Guardar contraseña" : reset ? "Enviar enlace seguro" : signup ? "Crear cuenta" : "Entrar a Ober"} <ArrowRight size={17}/></button></form>
    {props.authMode === "login" && <button className="ober-auth-switch" onClick={()=>props.setAuthMode("reset")}>¿Olvidaste tu contraseña?</button>}
    {(reset || recovery) ? <button className="ober-auth-switch" onClick={()=>{props.setAuthMode("login");props.setPassword("");props.setConfirmPassword("");}}>Volver a iniciar sesión</button> : <button className="ober-auth-switch" onClick={()=>{props.setAuthMode(signup ? "login" : "signup");props.setPassword("");}}> {signup ? "¿Ya tienes cuenta? Inicia sesión" : "¿No tienes cuenta? Regístrate"}</button>}
    <small>Al continuar aceptas los términos y la política de privacidad de Ober.</small></div></section></main>;
}

function SetupScreen() {
  return <main className="ober-setup"><div className="ober-brand-mark">O</div><span className="ober-kicker">Ober · CONFIGURACIÓN INICIAL</span><h1>Conectemos Ober con su backend.</h1><p>La aplicación ya tiene el cliente de Supabase preparado. Para activar cuentas, solicitudes y seguimiento en vivo, configura las variables del proyecto independiente de Ober.</p><div className="ober-setup-steps"><b>1. Crea o selecciona el proyecto Supabase exclusivo de Ober.</b><b>2. Ejecuta <code>database/ober-schema.sql</code> en su SQL Editor.</b><b>3. Copia <code>.env.example</code> a <code>.env</code> y agrega la URL y la clave pública.</b><b>4. Despliega de nuevo desde GitHub con esas variables configuradas.</b></div><p className="ober-setup-warning">No conectes aquí la base de datos de Let's Go ni la de WhatsShop. La clave service_role nunca debe exponerse en el navegador.</p></main>;
}
