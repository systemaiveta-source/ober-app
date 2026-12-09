import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { statusLabel, toSpanishMessage } from "../lib/locale";
import { supabaseConfig, type OberSession } from "../lib/auth";

type Mode = "driver" | "admin";
type Row = Record<string, any>;
const requiredDocs = [
  ["identity_front", "Cédula / identidad (frente)"],
  ["identity_back", "Cédula / identidad (reverso)"],
  ["driver_license", "Licencia de conducir"],
  ["vehicle_registration", "Circulación / matrícula del vehículo"],
  ["vehicle_insurance", "Seguro vigente del vehículo"],
  ["vehicle_inspection", "Inspección técnica vehicular"],
  ["vehicle_front", "Foto del vehículo (frente)"],
  ["vehicle_back", "Foto del vehículo (parte trasera)"],
  ["vehicle_side", "Foto lateral del vehículo"],
  ["vehicle_interior", "Foto interior del vehículo"],
  ["driver_profile_photo", "Foto de perfil del chofer"],
  ["driver_cover_photo", "Foto de portada del chofer"],
] as const;

async function api(session: OberSession, path: string, init: RequestInit = {}) {
  const { url, key } = supabaseConfig();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${session.access_token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${url}${path}`, { ...init, headers });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(toSpanishMessage(body?.message || body?.error, "No se pudo completar la operación."));
  return body;
}
async function uploadPrivateFile(baseUrl: string, apiKey: string, accessToken: string, path: string, file: File, mimeType: string): Promise<Response> {
  const endpoint = baseUrl + "/storage/v1/object/ober-driver-private/" + path.split("/").map(encodeURIComponent).join("/");
  return await new Promise((resolve,reject)=>{
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint, true); xhr.timeout = 120000;
    xhr.setRequestHeader("apikey", apiKey); xhr.setRequestHeader("Authorization", "Bearer " + accessToken);
    xhr.setRequestHeader("Content-Type", mimeType); xhr.setRequestHeader("x-upsert", "false");
    xhr.onload = () => resolve(new Response(xhr.responseText, {status:xhr.status,statusText:xhr.statusText}));
    xhr.onerror = () => reject(new Error("Se perdió la conexión durante la carga. El archivo no se ha confirmado; vuelve a intentarlo con la aplicación abierta."));
    xhr.ontimeout = () => reject(new Error("La carga tardó demasiado. Comprueba tu conexión y vuelve a intentarlo; no cierres la aplicación."));
    xhr.onabort = () => reject(new Error("La carga fue interrumpida antes de terminar."));
    xhr.send(file);
  });
}

function money(value: number, currency: string) {
  return new Intl.NumberFormat("es-NI", { style: "currency", currency, maximumFractionDigits: 2 }).format(value / 100);
}

export function DriverOperations({ mode, session, adminView = "all" }: { mode: Mode; session: OberSession | null; adminView?: "all" | "finance-config" }) {
  const [notice, setNotice] = useState("");
  const documentInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [wallet, setWallet] = useState<Row | null>(null);
  const [driverProfile, setDriverProfile] = useState<Row | null>(null);
  const [methods, setMethods] = useState<Row[]>([]);
  const [ownDocs, setOwnDocs] = useState<Row[]>([]);
  const [ownPayouts, setOwnPayouts] = useState<Row[]>([]);
  const [applicationNote, setApplicationNote] = useState("");
  const [topups, setTopups] = useState<Row[]>([]);
  const [drivers, setDrivers] = useState<Row[]>([]);
  const [vehicles, setVehicles] = useState<Row[]>([]);
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehicleYear, setVehicleYear] = useState(String(new Date().getFullYear()));
  const [vehicleColor, setVehicleColor] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [vehicleType, setVehicleType] = useState("car");
  const [vehicleService, setVehicleService] = useState("taxi");
  const [documents, setDocuments] = useState<Row[]>([]);
  const [commissions, setCommissions] = useState<Row[]>([]);
  const [adminMethods, setAdminMethods] = useState<Row[]>([]);
  const [selectedDriver, setSelectedDriver] = useState("");
  const [amount, setAmount] = useState("100");
  const [currency, setCurrency] = useState("NIO");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [proofPath, setProofPath] = useState("");
  const [payoutName, setPayoutName] = useState("");
  const [payoutType, setPayoutType] = useState("mobile_wallet");
  const [payoutAccount, setPayoutAccount] = useState("");
  const [methodName, setMethodName] = useState("");
  const [platformMethodType, setPlatformMethodType] = useState("bank");
  const [methodInstructions, setMethodInstructions] = useState("");
  const [methodAccount, setMethodAccount] = useState("");
  const [commissionPct, setCommissionPct] = useState("15");
  const [commissionCountry, setCommissionCountry] = useState("NI");
  const [commissionService, setCommissionService] = useState("taxi");

  async function refresh() {
    if (!session) return;
    if (mode === "driver") {
      const [w, m, d, p, t, v, dp] = await Promise.all([
        api(session, `/rest/v1/driver_wallets?select=*&driver_user_id=eq.${session.user.id}`),
        api(session, `/rest/v1/platform_payment_methods?select=*&is_active=eq.true&order=sort_order.asc`),
        api(session, `/rest/v1/driver_documents?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_payment_methods?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/wallet_topup_requests?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_vehicles?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_profiles?select=*&user_id=eq.${session.user.id}`),
      ]);
      const availableMethods = m ?? [];
      setWallet(w?.[0] ?? null);
      setDriverProfile(dp?.[0] ?? null);
      setApplicationNote(dp?.[0]?.moderation_reason || "");
      setMethods(availableMethods);
      setPaymentMethod(current => {
        if (current && availableMethods.some((method: Record<string, any>) => method["id"] === current)) return current;
        const first = availableMethods[0];
        if (first) setCurrency(first["currency_code"] || "NIO");
        return first?.["id"] || "";
      });
      setOwnDocs(d ?? []); setOwnPayouts(p ?? []); setTopups(t ?? []); setVehicles(v ?? []);
    } else {
      const [d, docs, t, c, m, v] = await Promise.all([
        api(session, "/rest/v1/driver_profiles?select=*&order=created_at.desc"),
        api(session, "/rest/v1/driver_documents?select=*&order=created_at.desc"),
        api(session, "/rest/v1/wallet_topup_requests?select=*&order=created_at.desc"),
        api(session, "/rest/v1/platform_commissions?select=*&order=country_code.asc"),
        api(session, "/rest/v1/platform_payment_methods?select=*&order=sort_order.asc"),
        api(session, "/rest/v1/driver_vehicles?select=*&order=created_at.desc"),
      ]);
      setDrivers(d ?? []); setDocuments(docs ?? []); setTopups(t ?? []); setCommissions(c ?? []); setAdminMethods(m ?? []); setVehicles(v ?? []);
    }
  }
  useEffect(() => {
    if (!session) return;
    let active = true;
    const run = () => { if (active) void refresh().catch(e => setNotice(e.message)); };
    run();
    const timer = mode === "admin" ? window.setInterval(run, 10000) : undefined;
    return () => { active = false; if (timer) window.clearInterval(timer); };
  }, [session?.access_token, session?.user.id, mode]);

  async function uploadDocument(type: string, file?: File) {
    if (!session || !file || busy) return;
    setBusy(true); setNotice("");
    try {
      const allowedTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
      const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
      if (!allowedTypes.includes(mimeType)) throw new Error("El archivo debe ser JPG, PNG, WebP o PDF.");
      if (file.size <= 0) throw new Error("El archivo está vacío. Selecciona otra imagen o documento.");
      if (file.size > 12 * 1024 * 1024) throw new Error("Cada archivo debe pesar como máximo 12 MB.");
      const { url, key } = supabaseConfig();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-100) || "documento";
      const path = `${session.user.id}/${Date.now()}-${safeName}`;
      const upload = await uploadPrivateFile(url, key, session.access_token, path, file, mimeType);
      if (!upload.ok) {
        const details = await upload.json().catch(() => null);
        throw new Error(details?.message || details?.error || `No se pudo guardar el archivo (HTTP ${upload.status}).`);
      }
      await api(session, "/rest/v1/driver_documents", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ driver_user_id: session.user.id, document_type: type, storage_path: path, status: "pending" }),
      });
      setNotice("Documento enviado correctamente. Queda pendiente de revisión de OBER.");
      try { await refresh(); } catch { setNotice("Documento enviado correctamente. La lista se actualizará al volver a cargar el panel."); }
    } catch (e) {
      setNotice(toSpanishMessage(e, "No se pudo enviar el documento. Inténtalo nuevamente."));
    } finally {
      setBusy(false);
    }
  }

  async function addVehicle() {
    if (!session || !vehicleMake.trim() || !vehicleModel.trim() || !vehiclePlate.trim()) return;
    setBusy(true);
    try {
      await api(session, "/rest/v1/driver_vehicles", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({
        driver_user_id: session.user.id, service_code: vehicleService, vehicle_type: vehicleType,
        make: vehicleMake.trim(), model: vehicleModel.trim(), model_year: Number(vehicleYear),
        color: vehicleColor.trim(), registration_country: "NI", registration_number: vehiclePlate.trim(),
        verification_status: "pending", is_active: false,
      }) });
      setNotice("Vehículo registrado. Debe ser verificado por administración antes de recibir viajes.");
      setVehicleMake(""); setVehicleModel(""); setVehiclePlate(""); await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo registrar el vehículo.")); }
    finally { setBusy(false); }
  }

  async function uploadProof(file?: File) {
    if (!session || !file || busy) return;
    setBusy(true); setNotice("");
    try {
      const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
      if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mimeType) || file.size <= 0 || file.size > 12 * 1024 * 1024) {
        throw new Error("Adjunta una imagen JPG, PNG, WebP o PDF válido de hasta 12 MB.");
      }
      const { url, key } = supabaseConfig();
      const path = `${session.user.id}/proof-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-100)}`;
      const response = await uploadPrivateFile(url, key, session.access_token, path, file, mimeType);
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.message || details?.error || `No se pudo subir el comprobante (HTTP ${response.status}).`);
      }
      setProofPath(path);
      setNotice("Comprobante de pago cargado correctamente. Ya puedes enviar la solicitud de recarga.");
    } catch (e) {
      setNotice(toSpanishMessage(e, "No se pudo cargar el comprobante."));
    } finally {
      setBusy(false);
    }
  }
  async function openPrivateFile(path: string) {
    if (!session) return;
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(`${url}/storage/v1/object/sign/ober-driver-private/${path}`, { method:"POST", headers:{apikey:key,Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"}, body:JSON.stringify({expiresIn:600}) });
      const data = await response.json();
      if (!response.ok || !data.signedURL) throw new Error("No se pudo abrir el archivo.");
      window.open(data.signedURL.startsWith("http") ? data.signedURL : `${url}/storage/v1${data.signedURL}`, "_blank", "noopener,noreferrer");
    } catch(e) { setNotice(toSpanishMessage(e, "No se pudo abrir el archivo.")); }
  }

  async function submitTopup() {
    if (busy) return;
    if (!session) { setNotice("Tu sesión expiró. Inicia sesión nuevamente para enviar la recarga."); return; }
    if (!paymentMethod) { setNotice("Selecciona primero un método de pago."); return; }
    if (!proofPath) { setNotice("El comprobante todavía no está cargado. Adjunta la imagen o PDF y espera la confirmación."); return; }
    setBusy(true);
    setNotice("Enviando comprobante y registrando la solicitud…");
    try {
      const value = Math.round(Number(amount) * 100);
      if (!Number.isFinite(value) || value < 100) throw new Error("La recarga mínima es 1 unidad monetaria.");
      const created = await api(session, "/rest/v1/rpc/ober_driver_submit_wallet_topup", {
        method: "POST",
        body: JSON.stringify({
          p_payment_method_id: paymentMethod,
          p_amount_minor: value,
          p_currency_code: currency,
          p_proof_path: proofPath
        })
      });
      const requestId = typeof created === "string" ? created : created?.id;
      if (!requestId) throw new Error("El servidor no confirmó la solicitud. Tu comprobante sigue cargado; vuelve a intentar.");
      setProofPath("");
      setNotice("✓ Comprobante enviado y solicitud registrada. El administrador ya recibió el reporte para validar tu pago.");
      try { await refresh(); } catch { /* The insert is confirmed; refresh is only for the visible history. */ }
    } catch (e) {
      setNotice(e instanceof Error ? `No se pudo enviar la solicitud: ${e.message}` : "No se pudo enviar la solicitud. Tu comprobante sigue cargado; inténtalo nuevamente.");
    } finally {
      setBusy(false);
    }
  }

  async function addPayoutMethod() {
    if (!session || !payoutName.trim()) return;
    setBusy(true);
    try {
      await api(session, "/rest/v1/driver_payment_methods", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ driver_user_id: session.user.id, name: payoutName.trim(), account_name: payoutName.trim(), account_number: payoutAccount.trim(), payment_type: payoutType, is_active: true }) });
      setPayoutName(""); setPayoutAccount(""); setNotice("Método de cobro guardado."); await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar el método.")); }
    finally { setBusy(false); }
  }

  async function adminRpc(fn: string, body: Row) {
    if (!session) return;
    setBusy(true);
    try { const result = await api(session, `/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify(body) }); setNotice("Cambio guardado correctamente."); await refresh(); return result; }
    catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar.")); }
    finally { setBusy(false); }
  }

  async function saveCommission() {
    const bps = Math.round(Number(commissionPct) * 100);
    await adminRpc("ober_admin_upsert_commission", { p_country_code: commissionCountry, p_service_code: commissionService, p_commission_bps: bps, p_minimum_commission_minor: 0 });
  }
  async function addPlatformMethod() {
    if (!session || !methodName.trim() || !methodInstructions.trim()) return;
    setBusy(true);
    try {
      await api(session, "/rest/v1/platform_payment_methods", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ country_code: commissionCountry, name: methodName.trim(), instructions: methodInstructions.trim(), account_name: methodName.trim(), account_number: methodAccount.trim(), payment_type: platformMethodType, currency_code: currency.toUpperCase(), is_active: true }) });
      setMethodName(""); setMethodInstructions(""); setMethodAccount(""); setNotice("Método de recarga publicado."); await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar el método.")); }
    finally { setBusy(false); }
  }
  async function reviewDoc(id: string, status: "approved" | "rejected") {
    await adminRpc("ober_review_driver_document", { p_document_id: id, p_status: status, p_reason: status === "rejected" ? "Documento rechazado por administración. Revisa y vuelve a enviarlo." : null });
  }
  async function reviewTopup(id: string, approve: boolean) {
    await adminRpc("ober_apply_wallet_topup", { p_request_id: id, p_approve: approve, p_note: null });
  }

  if (!session) return <p className="inline-notice">Inicia sesión para administrar documentación y saldo del conductor.</p>;

  if (mode === "admin" && adminView === "finance-config") return <section className="action-panel" style={{ marginTop: 18, padding: 18 }}>
    <span className="panel-eyebrow">OVER · CONFIGURACIÓN FINANCIERA</span>
    <h2>Métodos de pago y comisiones</h2>
    <p>Esta área administra únicamente los métodos habilitados para recargas y las comisiones por servicio. Los comprobantes se revisan en su bandeja independiente.</p>
    <h3>Comisión por viaje</h3>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8 }}>
      <label>País<input value={commissionCountry} onChange={e=>setCommissionCountry(e.target.value.toUpperCase())} maxLength={2} style={fieldStyle}></input></label>
      <label>Servicio<select value={commissionService} onChange={e=>setCommissionService(e.target.value)} style={fieldStyle}><option value="taxi">Taxi</option><option value="moto_taxi">Moto taxi</option><option value="delivery">Entregas</option><option value="package">Envíos</option></select></label>
      <label>Comisión (%)<input type="number" min="0" max="50" step=".5" value={commissionPct} onChange={e=>setCommissionPct(e.target.value)} style={fieldStyle}></input></label>
    </div>
    <button className="main-cta" disabled={busy} onClick={()=>void saveCommission()}>Guardar comisión</button>
    <p className="inline-notice">Comisiones: {commissions.map(x=>`${x["country_code"]}/${x["service_code"]}: ${Number(x["commission_bps"])/100}%`).join(" · ") || "Aún no hay tarifas"}</p>
    <h3>Métodos de recarga</h3>
    <label>Tipo de pago<select value={platformMethodType} onChange={e=>setPlatformMethodType(e.target.value)} style={fieldStyle}><option value="bank">Banco</option><option value="mobile_wallet">Billetera móvil</option><option value="cash_agent">Agente de pago</option><option value="crypto">Cripto</option><option value="other">Otro</option></select></label>
    <label>Moneda ISO<input value={currency} onChange={e=>setCurrency(e.target.value.toUpperCase())} maxLength={3} style={fieldStyle}></input></label>
    <label>Nombre del método<input value={methodName} onChange={e=>setMethodName(e.target.value)} style={fieldStyle}></input></label>
    <label>Cuenta / referencia<input value={methodAccount} onChange={e=>setMethodAccount(e.target.value)} style={fieldStyle}></input></label>
    <label>Instrucciones de pago<textarea value={methodInstructions} onChange={e=>setMethodInstructions(e.target.value)} style={fieldStyle}></textarea></label>
    <button className="sign-in" disabled={busy || !methodName.trim() || !methodInstructions.trim()} onClick={()=>void addPlatformMethod()}>Publicar método de pago</button>
    {adminMethods.map(m=><p key={m["id"]} className="inline-notice">{m["country_code"]} · {m["name"]} · {m["currency_code"]} · {m["is_active"] ? "Activo" : "Inactivo"}</p>)}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;

  const allRequiredDocsApproved = requiredDocs.every(([type]) => { const latest = ownDocs.find(d => d["document_type"] === type); return Boolean(latest && latest["status"] === "approved" && (!latest["expires_at"] || latest["expires_at"] >= new Date().toISOString().slice(0, 10))); });
  const approvedVehicle = vehicles.some(v => v["verification_status"] === "approved" && v["is_active"] === true);
  const canTopup = driverProfile?.["onboarding_status"] === "approved" && allRequiredDocsApproved && approvedVehicle;

  if (mode === "driver") return <section className="action-panel" style={{ marginTop: 18, padding: 18 }}>
    <span className="panel-eyebrow">OVER CONDUCTOR · VERIFICACIÓN Y CRÉDITO</span>
    <h2>Documentos y cuenta de conductor</h2>
    <p>Completa tu expediente desde este panel: datos del vehículo, identidad, documentos personales, fotografías y pago de activación/recarga. Todo se almacena de forma privada.</p>
    {applicationNote && <div role="alert" style={{ padding: 13, borderRadius: 10, border: "1px solid #f59e0b", background: "#78350f30", color: "#fde68a", margin: "12px 0" }}><b>OBER solicita correcciones o documentos adicionales</b><p style={{ margin: "6px 0 0", lineHeight: 1.6 }}>{applicationNote}</p></div>}
    <article style={{ padding: 14, borderRadius: 12, background: "#0b1420", margin: "12px 0" }}>
      <strong>Saldo disponible</strong>
      <h2>{wallet ? money(Number(wallet["balance_minor"]), wallet["currency_code"]) : money(0, currency)}</h2>
      <small>La comisión se descuenta automáticamente al completar cada viaje. Sin saldo suficiente no podrás aceptar nuevos viajes.</small>
    </article>
    <h3>Registrar vehículo</h3>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8 }}>
      <label>Tipo<select value={vehicleType} onChange={e=>setVehicleType(e.target.value)} style={fieldStyle}><option value="car">Automóvil</option><option value="motorcycle">Motocicleta</option><option value="van">Van</option></select></label>
      <label>Servicio<select value={vehicleService} onChange={e=>setVehicleService(e.target.value)} style={fieldStyle}><option value="taxi">Taxi</option><option value="moto_taxi">Moto taxi</option><option value="delivery">Entregas</option><option value="package">Envíos</option></select></label>
      <label>Marca<input value={vehicleMake} onChange={e=>setVehicleMake(e.target.value)} style={fieldStyle}></input></label>
      <label>Modelo<input value={vehicleModel} onChange={e=>setVehicleModel(e.target.value)} style={fieldStyle}></input></label>
      <label>Año<input type="number" value={vehicleYear} onChange={e=>setVehicleYear(e.target.value)} style={fieldStyle}></input></label>
      <label>Color<input value={vehicleColor} onChange={e=>setVehicleColor(e.target.value)} style={fieldStyle}></input></label>
      <label>Placa<input value={vehiclePlate} onChange={e=>setVehiclePlate(e.target.value)} style={fieldStyle}></input></label>
    </div>
    <button className="sign-in" disabled={busy || !vehicleMake.trim() || !vehicleModel.trim() || !vehiclePlate.trim()} onClick={()=>void addVehicle()}>Registrar vehículo para revisión</button>
    {vehicles.filter(v=>v["driver_user_id"]===session.user.id).map(v=><p key={v["id"]} className="inline-notice">{v["make"]} {v["model"]} · {v["registration_number"]} · {statusLabel(v["verification_status"])}</p>)}
    <h3>Documentación obligatoria</h3>
    <div style={{ display: "grid", gap: 9 }}>
      {requiredDocs.map(([type,label]) => {
        const latest = ownDocs.find(d => d["document_type"] === type);
        return <div key={type} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: 10, border: "1px solid #334155", borderRadius: 10 }}>
          <span><b>{label}</b><small style={{ display: "block", color: "#9ca3af" }}>{latest ? `Estado: ${latest["status"]}` : "Pendiente de enviar"}</small></span>
          <div style={{display:"grid",justifyItems:"end",gap:5}}>
            <button type="button" disabled={busy} onClick={()=>documentInputRefs.current[type]?.click()} style={{padding:"9px 12px",border:0,borderRadius:9,background:"#1d4ed8",color:"#fff",fontWeight:700,fontSize:12,opacity:busy?0.6:1,whiteSpace:"nowrap"}}>{busy ? "Enviando archivo…" : type.startsWith("vehicle_") ? "Seleccionar foto/documento" : "Seleccionar archivo"}</button>
            <input ref={node=>{documentInputRefs.current[type]=node;}} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={async(e:ChangeEvent<HTMLInputElement>)=>{e.preventDefault();e.stopPropagation();const input=e.currentTarget;const selected=input.files?.[0];if(selected)await uploadDocument(type,selected);input.value="";}} style={{position:"absolute",width:1,height:1,opacity:0,pointerEvents:"none"}} />
          </div>
        </div>;
      })}
    </div>
    {canTopup ? <>
    <h3 style={{ marginTop: 22 }}>Recargar crédito OBER</h3>
    <label>Método de pago habilitado por OBER<select value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);const selected=methods.find(m=>m["id"]===e.target.value);if(selected)setCurrency(selected["currency_code"]);}} style={fieldStyle}><option value="">Selecciona método</option>{methods.map(m=><option key={m["id"]} value={m["id"]}>{m["name"]} · {m["currency_code"]}</option>)}</select></label>
    {methods.filter(m=>m["id"]===paymentMethod).map(m=><p key={m["id"]} className="inline-notice">{m["instructions"]} {m["account_number"] ? ` · Cuenta: ${m["account_number"]}` : ""}</p>)}
    <label>Moneda de recarga<input value={currency} readOnly style={fieldStyle}></input></label>
    <label>Monto de recarga<input type="number" min="1" value={amount} onChange={e=>setAmount(e.target.value)} style={fieldStyle}></input></label>
    <div style={{display:"grid",gap:7}}>
      <b>Comprobante de pago (imagen o PDF)</b>
      <button type="button" disabled={busy} onClick={()=>proofInputRef.current?.click()} className="sign-in">{busy ? "Procesando archivo…" : "Seleccionar comprobante"}</button>
      <input ref={proofInputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={async e=>{e.preventDefault();e.stopPropagation();const input=e.currentTarget;const selected=input.files?.[0];if(selected)await uploadProof(selected);input.value="";}} style={{position:"absolute",width:1,height:1,opacity:0,pointerEvents:"none"}} />
    </div>
    {proofPath && <p role="status" style={{ padding: 11, borderRadius: 9, border: "1px solid #16a34a", background: "#14532d55", color: "#86efac", fontWeight: 700 }}>✓ Comprobante cargado y listo para enviar</p>}
    <button type="button" className="main-cta" style={busy ? { opacity: 0.65, cursor: "wait" } : !paymentMethod || !proofPath ? { opacity: 0.55, cursor: "not-allowed", background: "#475569", borderColor: "#64748b", color: "#fff" } : { background: "#15803d", borderColor: "#22c55e", color: "#fff" }} disabled={busy || !paymentMethod || !proofPath} onClick={()=>void submitTopup()}>{busy ? "Enviando comprobante…" : !paymentMethod ? "Selecciona un método de pago para continuar" : !proofPath ? "Adjunta el comprobante para continuar" : "✓ Enviar comprobante y solicitar recarga"}</button>
    {!methods.length && <p role="alert" className="inline-notice">OBER no tiene métodos de recarga activos en este momento. Administración debe habilitar uno para poder enviar el comprobante.</p>}
    </> : <article role="status" style={{ marginTop: 22, padding: 14, border: "1px solid #d97706", borderRadius: 12, background: "#78350f22" }}>
      <h3 style={{ marginTop: 0 }}>Recarga de crédito bloqueada temporalmente</h3>
      <p>La opción de recargar se habilitará automáticamente cuando OBER confirme todas estas aprobaciones:</p>
      <ul style={{ paddingLeft: 20, lineHeight: 1.8 }}>
        <li>Perfil del conductor: {driverProfile?.["onboarding_status"] === "approved" ? "Aprobado" : "Pendiente de aprobación"}</li>
        <li>Documentos obligatorios: {allRequiredDocsApproved ? "Todos aprobados y vigentes" : "Hay documentos pendientes, rechazados o vencidos"}</li>
        <li>Vehículo: {approvedVehicle ? "Aprobado y activado" : "Pendiente de aprobación o activación"}</li>
      </ul>
      <small>No necesitas volver a registrarte. Puedes consultar aquí el estado de tu expediente; la recarga aparecerá cuando las aprobaciones estén completas.</small>
    </article>}
    <h3>Historial de recargas</h3>
    {topups.map(t=><p key={t["id"]} className="inline-notice">{money(Number(t["amount_minor"]),t["currency_code"])} · {t["status"] === "pending" ? "En revisión por administración" : t["status"] === "approved" ? "Aprobada" : t["status"] === "rejected" ? "Rechazada" : statusLabel(t["status"])} · {t["proof_path"] ? "Comprobante enviado" : "Sin comprobante"}</p>)}
    <h3>Cómo deseas recibir pagos de pasajeros</h3>
    <label>Tipo de cobro<select value={payoutType} onChange={e=>setPayoutType(e.target.value)} style={fieldStyle}><option value="bank">Transferencia bancaria</option><option value="mobile_wallet">Billetera móvil</option><option value="cash">Efectivo</option><option value="crypto">Cripto</option><option value="other">Otro</option></select></label>
    <label>Nombre del método<input value={payoutName} onChange={e=>setPayoutName(e.target.value)} placeholder="Ej. Transferencia bancaria" style={fieldStyle}></input></label>
    <label>Cuenta / teléfono<input value={payoutAccount} onChange={e=>setPayoutAccount(e.target.value)} style={fieldStyle}></input></label>
    <button className="sign-in" disabled={busy || !payoutName.trim()} onClick={()=>void addPayoutMethod()}>Agregar método de cobro</button>
    {ownPayouts.map(p=><p key={p["id"]} className="inline-notice">{p["name"]} · {p["account_number"]}</p>)}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;

  return <section className="action-panel" style={{ marginTop: 18, padding: 18 }}>
    <span className="panel-eyebrow">OVER · CENTRO DE CONTROL, SEGURIDAD Y FINANZAS</span>
    <h2>Choferes, verificaciones y comisiones</h2>
    <h3>Comisión por viaje</h3>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8 }}>
      <label>País<input value={commissionCountry} onChange={e=>setCommissionCountry(e.target.value.toUpperCase())} maxLength={2} style={fieldStyle}></input></label>
      <label>Servicio<select value={commissionService} onChange={e=>setCommissionService(e.target.value)} style={fieldStyle}><option value="taxi">Taxi</option><option value="moto_taxi">Moto taxi</option><option value="delivery">Entregas</option><option value="package">Envíos</option></select></label>
      <label>Comisión (%)<input type="number" min="0" max="50" step=".5" value={commissionPct} onChange={e=>setCommissionPct(e.target.value)} style={fieldStyle}></input></label>
    </div>
    <button className="main-cta" disabled={busy} onClick={()=>void saveCommission()}>Guardar comisión</button>
    <p className="inline-notice">Comisiones configuradas: {commissions.map(c=>`${c["country_code"]}/${c["service_code"]}: ${Number(c["commission_bps"])/100}%`).join(" · ") || "Aún no hay tarifas"}</p>
    <h3>Métodos para recargar saldo</h3>
    <label>Tipo de pago<select value={platformMethodType} onChange={e=>setPlatformMethodType(e.target.value)} style={fieldStyle}><option value="bank">Banco</option><option value="mobile_wallet">Billetera móvil</option><option value="cash_agent">Agente de pago</option><option value="crypto">Cripto</option><option value="other">Otro</option></select></label>
    <label>Moneda ISO<input value={currency} onChange={e=>setCurrency(e.target.value.toUpperCase())} maxLength={3} style={fieldStyle}></input></label>
    <label>Nombre del método<input value={methodName} onChange={e=>setMethodName(e.target.value)} style={fieldStyle}></input></label>
    <label>Cuenta / referencia<input value={methodAccount} onChange={e=>setMethodAccount(e.target.value)} style={fieldStyle}></input></label>
    <label>Instrucciones de pago<textarea value={methodInstructions} onChange={e=>setMethodInstructions(e.target.value)} style={fieldStyle}></textarea></label>
    <button className="sign-in" disabled={busy || !methodName.trim() || !methodInstructions.trim()} onClick={()=>void addPlatformMethod()}>Publicar método de pago</button>
    {adminMethods.map(m=><p key={m["id"]} className="inline-notice">{m["country_code"]} · {m["name"]} · {m["currency_code"]}</p>)}
    <h3>Vehículos pendientes de verificación</h3>
    {vehicles.filter(v=>v["verification_status"]==="pending").map(v=><article key={v["id"]} style={{padding:12,border:"1px solid #334155",borderRadius:10,marginTop:8}}>
      <b>{v["make"]} {v["model"]} · {v["registration_number"]}</b><small style={{display:"block"}}>Chofer: {v["driver_user_id"]} · {v["service_code"]}</small>
      <div style={{display:"flex",gap:8,marginTop:8}}><button className="sign-in" disabled={busy} onClick={()=>void adminRpc("ober_review_driver_vehicle",{p_vehicle_id:v["id"],p_status:"approved",p_active:true})}>Aprobar vehículo</button><button className="sign-in" disabled={busy} onClick={()=>void adminRpc("ober_review_driver_vehicle",{p_vehicle_id:v["id"],p_status:"rejected",p_active:false})}>Rechazar</button></div>
    </article>)}
    <h3>Solicitudes de recarga pendientes</h3>
    {topups.filter(t=>t["status"]==="pending").map(t=><article key={t["id"]} style={{ padding: 12, border: "1px solid #16a34a", background: "#14532d22", borderRadius: 10, marginTop: 8 }}>
       <b>{money(Number(t["amount_minor"]),t["currency_code"])}</b>
       <small style={{ display: "block" }}>Reporte recibido · Chofer: {t["driver_user_id"]} · {t["created_at"] ? new Date(t["created_at"]).toLocaleString("es-NI") : "—"}</small>
       {t["proof_path"] ? <button className="sign-in" onClick={()=>void openPrivateFile(t["proof_path"])}>Abrir comprobante de pago</button> : <p role="alert" style={{ color: "#fbbf24" }}>Solicitud sin comprobante adjunto. No se puede acreditar.</p>}
       <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="main-cta" disabled={busy || !t["proof_path"]} onClick={()=>void reviewTopup(t["id"],true)}>Validar y acreditar saldo</button><button className="sign-in" disabled={busy} onClick={()=>void reviewTopup(t["id"],false)}>Rechazar comprobante</button></div>
     </article>)}
    <h3>Choferes registrados · {drivers.length}</h3>
    {drivers.map(d=><article key={d["user_id"]} style={{ padding: 12, border: "1px solid #334155", borderRadius: 10, marginTop: 8 }}>
      <b>{d["user_id"]}</b><p style={{ margin: "4px 0" }}>Estado: {statusLabel(d["onboarding_status"])} · Disponibilidad: {statusLabel(d["availability_status"])}</p>
      {d["moderation_reason"] && <small>{d["moderation_reason"]}</small>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button className="main-cta" disabled={busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"approved",p_reason:null})}>Aprobar chofer</button>
        <button className="sign-in" disabled={busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"suspended",p_reason:"Suspendido por administración"})}>Banear / suspender</button>
        <button className="sign-in" disabled={busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"pending",p_reason:null})}>Reactivar revisión</button>
        <button className="sign-in" onClick={()=>setSelectedDriver(selectedDriver===d["user_id"]?"":d["user_id"])}>Ver documentos</button>
      </div>
      {selectedDriver===d["user_id"] && documents.filter(doc=>doc["driver_user_id"]===d["user_id"]).map(doc=><p key={doc["id"]} className="inline-notice">{statusLabel(doc["document_type"])} · {statusLabel(doc["status"])}<span style={{ display:"flex",gap:6,marginTop:5 }}><button className="sign-in" onClick={()=>void openPrivateFile(doc["storage_path"])}>Ver archivo</button><button className="sign-in" disabled={busy} onClick={()=>void reviewDoc(doc["id"],"approved")}>Aprobar</button><button className="sign-in" disabled={busy} onClick={()=>void reviewDoc(doc["id"],"rejected")}>Rechazar</button></span></p>)}
    </article>)}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;
}

const fieldStyle = { display: "block", width: "100%", boxSizing: "border-box" as const, padding: 10, margin: "6px 0 12px", borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" };
