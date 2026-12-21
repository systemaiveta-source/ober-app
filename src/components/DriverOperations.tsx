import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { statusLabel, toSpanishMessage } from "../lib/locale";
import { supabaseConfig, type OberSession } from "../lib/auth";
import { notifyAdminDecision } from "../lib/email-events";
import { DriverEarningsDashboard } from "./DriverEarningsDashboard";
import { DriverReferralDashboard } from "./DriverReferralDashboard";

type Mode = "driver" | "admin";
type Row = Record<string, any>;
const requiredDocs = [
  ["identity_front", "Cédula / identidad (frente)"],
  ["identity_back", "Cédula / identidad (reverso)"],
  ["driver_license", "Licencia de conducir"],
  ["vehicle_registration", "Circulación / matrícula del vehículo"],
  ["vehicle_insurance", "Seguro vigente del vehículo"],
  ["vehicle_inspection", "Inspección técnica vehicular"],
  ["vehicle_front", "Foto principal del vehículo (la verá el pasajero)"],
  ["vehicle_back", "Foto del vehículo (parte trasera)"],
  ["vehicle_side", "Foto lateral del vehículo"],
  ["driver_cover_photo", "Foto de portada del perfil (horizontal)"],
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
async function uploadPrivateFile(baseUrl: string, apiKey: string, accessToken: string, path: string, file: File, mimeType: string, onProgress?: (percent: number) => void): Promise<Response> {
  const endpoint = baseUrl + "/storage/v1/object/ober-driver-private/" + path.split("/").map(encodeURIComponent).join("/");
  return await new Promise((resolve,reject)=>{
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint, true); xhr.timeout = 120000;
    xhr.setRequestHeader("apikey", apiKey); xhr.setRequestHeader("Authorization", "Bearer " + accessToken);
    xhr.setRequestHeader("Content-Type", mimeType); xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100))); };
    xhr.onload = () => { if (xhr.status >= 200 && xhr.status < 300) onProgress?.(100); resolve(new Response(xhr.responseText, {status:xhr.status,statusText:xhr.statusText})); };
    xhr.onerror = () => reject(new Error("Se perdió la conexión durante la carga. El archivo no se ha confirmado; vuelve a intentarlo con la aplicación abierta."));
    xhr.ontimeout = () => reject(new Error("La carga tardó demasiado. Comprueba tu conexión y vuelve a intentarlo; no cierres la aplicación."));
    xhr.onabort = () => reject(new Error("La carga fue interrumpida antes de terminar."));
    xhr.send(file);
  });
}

function money(value: number, currency: string, exponent = 2) {
  const places = Math.max(0, Math.min(6, exponent));
  const amount = value / Math.pow(10, places);
  // USDT is a four-character token code, not an ISO-4217 currency code.
  // Passing it to Intl.NumberFormat({ style: "currency" }) throws RangeError
  // and crashes the entire driver menu when the wallet is denominated in USDT.
  if (String(currency).toUpperCase() === "USDT") {
    return `${new Intl.NumberFormat("es-NI", { minimumFractionDigits: places, maximumFractionDigits: places }).format(amount)} USDT`;
  }
  try {
    return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: places, maximumFractionDigits: places }).format(amount);
  } catch {
    return `${new Intl.NumberFormat("es-NI", { minimumFractionDigits: places, maximumFractionDigits: places }).format(amount)} ${currency || ""}`.trim();
  }
}

export function DriverOperations({ mode, session, adminView = "all", readOnly = false }: { mode: Mode; session: OberSession | null; adminView?: "all" | "finance-config"; readOnly?: boolean }) {
  const [notice, setNotice] = useState("");
  const documentInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadingDocumentType, setUploadingDocumentType] = useState<string | null>(null);
  const [documentUploadProgress, setDocumentUploadProgress] = useState(0);
  const [uploadedDocumentNames, setUploadedDocumentNames] = useState<Record<string, string>>({});
  const [wallet, setWallet] = useState<Row | null>(null);
  const [walletSettings, setWalletSettings] = useState<Row | null>(null);
  const [walletFxRate, setWalletFxRate] = useState("36.70");
  const [walletMinTopup, setWalletMinTopup] = useState("1");
  const [walletNetworks, setWalletNetworks] = useState("TRC20");
  const [walletEnabled, setWalletEnabled] = useState(false);
  const [walletRateSource, setWalletRateSource] = useState("manual");
  const [driverProfile, setDriverProfile] = useState<Row | null>(null);
  const [methods, setMethods] = useState<Row[]>([]);
  const [ownDocs, setOwnDocs] = useState<Row[]>([]);
  const [ownPayouts, setOwnPayouts] = useState<Row[]>([]);
  const [applicationNote, setApplicationNote] = useState("");
  const [topups, setTopups] = useState<Row[]>([]);
  const [drivers, setDrivers] = useState<Row[]>([]);
  const [referralRows, setReferralRows] = useState<Row[]>([]);
  const [vehicles, setVehicles] = useState<Row[]>([]);
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehicleYear, setVehicleYear] = useState(String(new Date().getFullYear()));
  const [vehicleColor, setVehicleColor] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [vehicleType, setVehicleType] = useState("car");
  const [vehicleService, setVehicleService] = useState("taxi");
  const [vehicleCategory, setVehicleCategory] = useState("economico");
  const [documents, setDocuments] = useState<Row[]>([]);
  const [commissions, setCommissions] = useState<Row[]>([]);
  const [taxiCategoryCommissions, setTaxiCategoryCommissions] = useState<Row[]>([]);
  const [commissionTaxiCategory, setCommissionTaxiCategory] = useState("economico");
  const [marketCountries, setMarketCountries] = useState<Row[]>([]);
  const [commissionMarketCountry, setCommissionMarketCountry] = useState("NI");
  const [promotion, setPromotion] = useState<Row>({ country_code: "NI", enabled: true, amount_minor: 30000, currency_code: "NIO", banner_title: "¡Recibe C$300 de saldo promocional!", banner_body: "Al aprobar tu registro, Ober acreditará este bono una sola vez en tu billetera. Úsalo para pagar comisiones; al agotarlo, realiza una recarga para continuar operando." });
  const [promotionAmount, setPromotionAmount] = useState("300");
  const [adminMethods, setAdminMethods] = useState<Row[]>([]);
  const [paymentConfigCountry, setPaymentConfigCountry] = useState("NI");
  const [paymentCountrySearch, setPaymentCountrySearch] = useState("");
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
  const [methodAccountName, setMethodAccountName] = useState("");
  const [methodNetwork, setMethodNetwork] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [editingMethodId, setEditingMethodId] = useState<string | null>(null);
  const [commissionPct, setCommissionPct] = useState("15");
  const [commissionCountry, setCommissionCountry] = useState("NI");
  const [commissionService, setCommissionService] = useState("taxi");
  const [onboardingStep, setOnboardingStep] = useState(0);
  const [applicationStatus, setApplicationStatus] = useState("pending");
  const [driverTab, setDriverTab] = useState<"dashboard" | "documents" | "category" | "wallet" | "profile" | "earnings" | "referrals">(() => {
    if (mode !== "driver" || !session) return "dashboard";
    try {
      const saved = window.localStorage.getItem(`ober_driver_tab:${session.user.id}`);
      return saved === "documents" || saved === "category" || saved === "wallet" || saved === "profile" || saved === "earnings" || saved === "referrals" || saved === "dashboard" ? saved : "dashboard";
    } catch { return "dashboard"; }
  });
  const [categoryVehicle, setCategoryVehicle] = useState("");
  const [categoryService, setCategoryService] = useState("taxi");

  useEffect(() => {
    if (mode !== "driver" || !session) return;
    try { window.localStorage.setItem(`ober_driver_tab:${session.user.id}`, driverTab); } catch { /* El almacenamiento local puede estar deshabilitado. */ }
  }, [driverTab, mode, session?.user.id]);

  useEffect(() => {
    if (mode !== "driver" || !session) return;
    let active = true;
    const resumeAndSync = () => {
      if (active && document.visibilityState === "visible") void refresh().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", resumeAndSync);
    window.addEventListener("focus", resumeAndSync);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", resumeAndSync);
      window.removeEventListener("focus", resumeAndSync);
    };
  }, [mode, session?.access_token, session?.user.id]);

  async function refresh() {
    if (!session) return;
    if (mode === "driver") {
      // El menú no debe quedar bloqueado si una consulta secundaria falla.
      // Cargar cada sección de forma independiente permite mostrar el panel y
      // conservar los datos de saldo, recargas, documentos y vehículo que sí respondan.
      const results = await Promise.allSettled([
        api(session, `/rest/v1/driver_wallets?select=*&driver_user_id=eq.${session.user.id}`),
        api(session, `/rest/v1/platform_payment_methods?select=*&is_active=eq.true&order=sort_order.asc`),
        api(session, `/rest/v1/driver_documents?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_payment_methods?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/wallet_topup_requests?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_vehicles?select=*&driver_user_id=eq.${session.user.id}&order=created_at.desc`),
        api(session, `/rest/v1/driver_profiles?select=*&user_id=eq.${session.user.id}`),
        api(session, `/rest/v1/driver_applications?select=id,status,admin_review_note,submitted_at&user_id=eq.${session.user.id}&order=submitted_at.desc&limit=1`),
      ]);
      const [w, m, d, p, t, v, dp, applications] = results.map((result) =>
        result.status === "fulfilled" ? result.value : []
      );
      if (results.some((result) => result.status === "rejected")) {
        setNotice("El menú está disponible. Algunos datos no se pudieron sincronizar; puedes volver a actualizar.");
      }
      const driverCountry = String(dp?.[0]?.country_code || w?.[0]?.country_code || "").toUpperCase();
      const walletCurrency = String(w?.[0]?.currency_code || "").toUpperCase();
      const walletConfig = await api(session, "/rest/v1/rpc/ober_get_country_wallet_settings", { method: "POST", body: JSON.stringify({ p_country_code: driverCountry }) }).catch(() => ({ enabled: false }));
      setWalletSettings(walletConfig ?? { enabled: false });
      const countryLocalCurrency = String(walletConfig?.local_currency_code || dp?.[0]?.payout_currency_code || "").toUpperCase();
      // Los métodos activos del país son la fuente de disponibilidad. No ocultar la transferencia local si falla la consulta de configuración USDT.
      const availableMethods = (m ?? []).filter((method: Row) => {
        if (String(method["country_code"] || "").toUpperCase() !== driverCountry) return false;
        const methodCurrency = String(method["currency_code"] || "").toUpperCase();
        const methodType = String(method["payment_type"] || "").toLowerCase();
        if (methodType === "crypto") return methodCurrency === "USDT" && (walletConfig?.enabled === true || walletCurrency === "USDT");
        if (methodType === "bank") return !!countryLocalCurrency && methodCurrency === countryLocalCurrency;
        return methodCurrency === walletCurrency || methodCurrency === countryLocalCurrency;
      });
      setWallet(w?.[0] ?? null);
      setDriverProfile(dp?.[0] ?? null);
      setApplicationStatus(applications?.[0]?.status || "pending");
      setApplicationNote(applications?.[0]?.admin_review_note || dp?.[0]?.moderation_reason || "");
      setMethods(availableMethods);
      setPaymentMethod(current => {
        if (current && availableMethods.some((method: Record<string, any>) => method["id"] === current)) return current;
        const first = availableMethods[0];
        if (first) setCurrency(first["currency_code"] || walletCurrency || "NIO");
        return first?.["id"] || "";
      });
      setOwnDocs(d ?? []); setOwnPayouts(p ?? []); setTopups(t ?? []); setVehicles(v ?? []);
    } else {
      const [d, docs, t, c, m, v, p, countries, referrals, taxiCommissions] = await Promise.all([
        api(session, "/rest/v1/driver_profiles?select=*&order=created_at.desc"),
        api(session, "/rest/v1/driver_documents?select=*&order=created_at.desc"),
        api(session, "/rest/v1/wallet_topup_requests?select=*&order=created_at.desc"),
        api(session, "/rest/v1/platform_commissions?select=*&order=country_code.asc"),
        api(session, "/rest/v1/platform_payment_methods?select=*&order=sort_order.asc"),
        api(session, "/rest/v1/driver_vehicles?select=*&order=created_at.desc"),
        api(session, "/rest/v1/driver_signup_promotions?select=*&country_code=eq.NI").catch(() => []),
        api(session, "/rest/v1/countries?select=code,name,default_currency_code,is_enabled&order=name.asc"),
        api(session, "/rest/v1/driver_referrals?select=id,sponsor_user_id,referred_user_id,completed_trips,reward_status,reward_amount_minor,currency_code,rewarded_at,created_at&order=created_at.desc&limit=500").catch(() => []),
        api(session, "/rest/v1/taxi_category_commissions?select=country_code,vehicle_category,commission_bps,minimum_commission_minor,is_active&order=country_code.asc").catch(() => []),
      ]);
      setDrivers(d ?? []); setDocuments(docs ?? []); setTopups(t ?? []); setCommissions(c ?? []); setTaxiCategoryCommissions(taxiCommissions ?? []); setAdminMethods(m ?? []); setVehicles(v ?? []); setReferralRows(referrals ?? []); setMarketCountries((countries ?? []).filter((x: Row) => x["is_enabled"] !== false));
      if (p?.[0]) { setPromotion(p[0]); setPromotionAmount(String(Number(p[0].amount_minor || 0) / 100)); }
    }
  }
  useEffect(() => {
    const selected = commissionService === "taxi"
      ? taxiCategoryCommissions.find(x => x["country_code"] === commissionMarketCountry && x["vehicle_category"] === commissionTaxiCategory && x["is_active"] !== false)
      : commissions.find(x => x["country_code"] === commissionMarketCountry && x["service_code"] === commissionService && x["is_active"] !== false);
    setCommissionPct(selected ? String(Number(selected["commission_bps"] || 0) / 100) : "");
  }, [commissions, taxiCategoryCommissions, commissionMarketCountry, commissionService, commissionTaxiCategory]);

  useEffect(() => {
    if (!session || mode !== "admin" || !paymentConfigCountry) return;
    let active = true;
    void api(session, "/rest/v1/rpc/ober_admin_get_country_wallet_settings", { method:"POST", body:JSON.stringify({ p_country_code:paymentConfigCountry }) }).then((cfg: Row) => {
      if (!active) return;
      setWalletSettings(cfg);
      setWalletFxRate(cfg?.["usdt_to_local_rate"] == null ? "36.70" : String(cfg["usdt_to_local_rate"]));
      setWalletMinTopup(String(cfg?.["minimum_topup_usdt"] ?? 1));
      setWalletNetworks((cfg?.["accepted_networks"] ?? ["TRC20"]).join(", "));
      setWalletEnabled(Boolean(cfg?.["enabled"]));
      setWalletRateSource(cfg?.["rate_source"] ?? "manual");
    }).catch(() => { if (active) setWalletSettings({enabled:false}); });
    return () => { active = false; };
  }, [session?.access_token, mode, paymentConfigCountry]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const run = () => { if (active) void refresh().catch(e => setNotice(e.message)); };
    run();
    const timer = mode === "admin" ? window.setInterval(run, 10000) : undefined;
    return () => { active = false; if (timer) window.clearInterval(timer); };
  }, [session?.access_token, session?.user.id, mode]);

  async function uploadDocument(type: string, file?: File) {
    if (readOnly) return;
    if (!session || !file || busy) return;
    setBusy(true); setNotice(""); setUploadingDocumentType(type); setDocumentUploadProgress(0);
    setUploadedDocumentNames(current => ({ ...current, [type]: "" }));
    try {
      const imageOnlyTypes = ["driver_cover_photo", "vehicle_front", "vehicle_side"];
      const imageTypes = ["image/jpeg", "image/png", "image/webp"];
      const allowedTypes = [...imageTypes, "application/pdf"];
      const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
      if (imageOnlyTypes.includes(type) ? !imageTypes.includes(mimeType) : !allowedTypes.includes(mimeType)) {
        throw new Error(imageOnlyTypes.includes(type) ? "Esta fotografía debe ser JPG, PNG o WebP." : "El archivo debe ser JPG, PNG, WebP o PDF.");
      }
      if (file.size <= 0) throw new Error("El archivo está vacío. Selecciona otra imagen o documento.");
      if (file.size > 12 * 1024 * 1024) throw new Error("Cada archivo debe pesar como máximo 12 MB.");
      const { url, key } = supabaseConfig();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-100) || "documento";
      const path = `${session.user.id}/${Date.now()}-${safeName}`;
      const upload = await uploadPrivateFile(url, key, session.access_token, path, file, mimeType, setDocumentUploadProgress);
      if (!upload.ok) {
        const details = await upload.json().catch(() => null);
        throw new Error(details?.message || details?.error || `No se pudo guardar el archivo (HTTP ${upload.status}).`);
      }
      await api(session, "/rest/v1/driver_documents", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ driver_user_id: session.user.id, document_type: type, storage_path: path, status: "pending" }),
      });
      setUploadedDocumentNames(current => ({ ...current, [type]: file.name }));
      try { await refresh(); } catch { /* El archivo y su registro ya quedaron guardados; no ocultar la confirmación por un fallo de refresco. */ }
      setNotice("✓ " + (imageOnlyTypes.includes(type) ? "Imagen" : "Documento") + " enviada correctamente: " + file.name + ". No necesitas volver a cargarla. Queda pendiente de revisión de Ober.");
    } catch (e) {
      setNotice(toSpanishMessage(e, "No se pudo enviar el documento. Inténtalo nuevamente."));
    } finally {
      setBusy(false);
      setUploadingDocumentType(null);
      setDocumentUploadProgress(0);
    }
  }

  async function submitFileForReview() {
    if (readOnly || !session || busy) return;
    setBusy(true);
    setNotice("");
    try {
      await api(session, "/rest/v1/rpc/ober_driver_submit_file_for_review", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (driverProfile?.["onboarding_status"] !== "approved") setApplicationStatus("under_review");
      setNotice(driverProfile?.["onboarding_status"] === "approved"
        ? "✓ Expediente completo registrado dentro del plazo. Tu cuenta continúa activa."
        : "✓ Expediente enviado correctamente. Ahora está en revisión administrativa; no necesitas volver a enviarlo.");
      await refresh();
    } catch (e) {
      setNotice(toSpanishMessage(e, "No se pudo enviar el expediente a revisión. Verifica los documentos y vuelve a intentarlo."));
    } finally {
      setBusy(false);
    }
  }

  async function addVehicle() {
    if (readOnly) return;
    if (!session || !vehicleMake.trim() || !vehicleModel.trim() || !vehiclePlate.trim()) return;
    setBusy(true);
    try {
      await api(session, "/rest/v1/driver_vehicles", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({
        driver_user_id: session.user.id, service_code: vehicleService, vehicle_category: vehicleService === "taxi" ? vehicleCategory : null, vehicle_type: vehicleType,
        make: vehicleMake.trim(), model: vehicleModel.trim(), model_year: Number(vehicleYear),
        color: vehicleColor.trim(), registration_country: "NI", registration_number: vehiclePlate.trim(),
        verification_status: "pending", is_active: false,
      }) });
      setNotice("Vehículo registrado. Debe ser verificado por administración antes de recibir viajes.");
      setVehicleMake(""); setVehicleModel(""); setVehiclePlate(""); await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo registrar el vehículo.")); }
    finally { setBusy(false); }
  }

  async function copyPaymentDetail(value: string, label: string) {
    const text = String(value || "").trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setNotice(label + " copiado correctamente.");
    } catch {
      setNotice("No se pudo copiar automáticamente. Mantén presionado el dato para seleccionarlo y copiarlo.");
    }
  }

  async function uploadProof(file?: File) {
    if (readOnly) return;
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
    if (readOnly) return;
    if (busy) return;
    if (!session) { setNotice("Tu sesión expiró. Inicia sesión nuevamente para enviar la recarga."); return; }
    if (!paymentMethod) { setNotice("Selecciona primero un método de pago."); return; }
    if (!proofPath) { setNotice("El comprobante todavía no está cargado. Adjunta la imagen o PDF y espera la confirmación."); return; }
    setBusy(true);
    setNotice("Enviando comprobante y registrando la solicitud…");
    try {
      const isCrypto = methods.find(m => m["id"] === paymentMethod)?.["payment_type"] === "crypto";
      const value = Math.round(Number(amount) * (isCrypto ? 1000000 : 100));
      const minimum = isCrypto ? Number(walletSettings?.["minimum_topup_usdt"] ?? 1) : 1;
      if (!Number.isSafeInteger(value) || value < minimum * (isCrypto ? 1000000 : 100)) throw new Error(`La recarga mínima es ${minimum} ${isCrypto ? "USDT" : currency}.`);
      const topupArgs = {
        p_payment_method_id: paymentMethod,
        p_amount_minor: value,
        p_currency_code: currency,
        p_proof_path: proofPath,
      };
      // Local bank transfers use the four-argument RPC. Only USDT uses the
      // five-argument overload, which requires the blockchain transaction hash.
      const rpcArgs = isCrypto ? { ...topupArgs, p_transaction_hash: transactionHash.trim() } : topupArgs;
      const created = await api(session, "/rest/v1/rpc/ober_driver_submit_wallet_topup", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(rpcArgs)
      });
      const requestId = typeof created === "string" ? created : created?.id;
      if (!requestId) throw new Error("El servidor no confirmó la solicitud. Tu comprobante sigue cargado; vuelve a intentar.");
      setProofPath("");
      setTransactionHash("");
      setNotice("✓ Solicitud de recarga enviada correctamente. Tu comprobante está en revisión; recibirás la acreditación cuando administración apruebe el pago.");
      try { await refresh(); } catch { /* The insert is confirmed; refresh is only for the visible history. */ }
    } catch (e) {
      setNotice(e instanceof Error ? `No se pudo enviar la solicitud: ${e.message}` : "No se pudo enviar la solicitud. Tu comprobante sigue cargado; inténtalo nuevamente.");
    } finally {
      setBusy(false);
    }
  }

  async function addPayoutMethod() {
    if (readOnly) return;
    if (!session || !payoutName.trim()) return;
    setBusy(true);
    try {
      await api(session, "/rest/v1/driver_payment_methods", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ driver_user_id: session.user.id, name: payoutName.trim(), account_name: payoutName.trim(), account_number: payoutAccount.trim(), payment_type: payoutType, is_active: true }) });
      setPayoutName(""); setPayoutAccount(""); setNotice("Método de cobro guardado."); await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar el método.")); }
    finally { setBusy(false); }
  }

  async function togglePayoutMethod(method: Row) {
    if (readOnly || !session || busy) return;
    setBusy(true);
    try {
      const nextActive = method["is_active"] === false;
      await api(session, `/rest/v1/driver_payment_methods?id=eq.${encodeURIComponent(method["id"])}&driver_user_id=eq.${encodeURIComponent(session.user.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ is_active: nextActive, updated_at: new Date().toISOString() }),
      });
      setNotice(nextActive ? "Método de cobro activado; podrá aparecer a los pasajeros." : "Método de cobro desactivado.");
      await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo actualizar el método de cobro.")); }
    finally { setBusy(false); }
  }

  async function adminRpc(fn: string, body: Row) {
    if (readOnly) return;
    if (!session) return;
    setBusy(true);
    try { const result = await api(session, `/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify(body) }); notifyAdminDecision(session, fn, body); setNotice("Cambio guardado correctamente."); await refresh(); return result; }
    catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar.")); }
    finally { setBusy(false); }
  }

  async function saveCountryWalletSettings() {
    if (readOnly || !session) return;
    const rate = Number(walletFxRate), minimum = Number(walletMinTopup);
    const networks = walletNetworks.split(",").map(x=>x.trim().toUpperCase()).filter(Boolean);
    if (!(rate > 0) || !(minimum > 0) || !networks.length) { setNotice("Revisa el tipo de cambio, el mínimo y las redes permitidas."); return; }
    setBusy(true); setNotice("");
    try {
      const saved = await api(session, "/rest/v1/rpc/ober_admin_set_country_wallet_settings", { method:"POST", body:JSON.stringify({ p_country_code:paymentConfigCountry, p_usdt_to_local_rate:rate, p_minimum_topup_usdt:minimum, p_accepted_networks:networks, p_is_enabled:walletEnabled, p_rate_source:walletRateSource }) });
      if (!saved || saved.country_code !== paymentConfigCountry) throw new Error("El servidor no confirmó la configuración.");
      setWalletSettings(saved); setNotice("Configuración USDT guardada para " + paymentConfigCountry + ". Ya puedes agregar métodos de recarga en USDT.");
    } catch(e) { setNotice(toSpanishMessage(e,"No se pudo guardar la configuración USDT.")); }
    finally { setBusy(false); }
  }

  async function saveCommission() {
    if (readOnly || !session) return;
    const pct = Number(commissionPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) { setNotice("La comisión debe estar entre 0 % y 50 %."); return; }
    setBusy(true); setNotice("");
    try {
      if (commissionService === "taxi") {
        const saved = await api(session, "/rest/v1/rpc/ober_admin_set_taxi_category_commission", { method: "POST", body: JSON.stringify({ p_country_code: commissionMarketCountry, p_vehicle_category: commissionTaxiCategory, p_commission_bps: Math.round(pct * 100) }) });
        if (!saved || saved.country_code !== commissionMarketCountry || saved.vehicle_category !== commissionTaxiCategory || Number(saved.commission_bps) !== Math.round(pct * 100)) throw new Error("El servidor no confirmó la comisión de la categoría Taxi.");
      } else {
        const saved = await api(session, "/rest/v1/rpc/ober_admin_set_market_commission", { method: "POST", body: JSON.stringify({ p_country_code: commissionMarketCountry, p_service_code: commissionService, p_commission_bps: Math.round(pct * 100) }) });
        if (!saved || saved.country_code !== commissionMarketCountry || saved.service_code !== commissionService || Number(saved.commission_bps) !== Math.round(pct * 100)) throw new Error("El servidor no confirmó la comisión del país y servicio seleccionados.");
      }
      await refresh();
      setNotice("Comisión del " + pct + "% guardada únicamente para " + commissionMarketCountry + " · " + (commissionService === "taxi" ? commissionTaxiCategory : commissionService) + ".");
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo actualizar la comisión.")); }
    finally { setBusy(false); }
  }
  async function savePromotion() {
    if (readOnly || !session) return;
    const value = Math.round(Number(promotionAmount) * 100);
    if (!Number.isSafeInteger(value) || value < 0) { setNotice("Indica un monto válido para el bono."); return; }
    setBusy(true); setNotice("");
    try {
      const saved = await api(session, "/rest/v1/rpc/ober_admin_update_signup_promotion", { method: "POST", body: JSON.stringify({ p_country_code: "NI", p_enabled: Boolean(promotion["enabled"]), p_amount_minor: value, p_currency_code: "NIO", p_banner_title: promotion["banner_title"], p_banner_body: promotion["banner_body"] }) });
      if (!saved || Number(saved.amount_minor) !== value || saved.country_code !== "NI") throw new Error("El servidor no confirmó la promoción.");
      setPromotion(saved); setPromotionAmount(String(value / 100)); setNotice("Promoción guardada y verificada.");
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar la promoción.")); }
    finally { setBusy(false); }
  }

  function resetPlatformMethodForm() {
    setEditingMethodId(null);
    setMethodName("");
    setPlatformMethodType("bank");
    setMethodInstructions("");
    setMethodAccount("");
    setMethodAccountName("");
    setMethodNetwork("");
  }

  function editPlatformMethod(method: Row) {
    setEditingMethodId(method["id"]);
    setMethodName(method["name"] || "");
    setPlatformMethodType(method["payment_type"] || "bank");
    setMethodInstructions(method["payment_type"] === "crypto" ? String(method["instructions"] || "").replace(/^Red:\s*[^\n]*\n?/i, "") : (method["instructions"] || ""));
    setMethodAccount(method["account_number"] || "");
    setMethodAccountName(method["account_name"] || "");
    setMethodNetwork(String(method["instructions"] || "").match(/Red:\s*([^\n]+)/i)?.[1] || "");
    setPaymentConfigCountry(method["country_code"] || "NI");
    setNotice("");
  }

  async function savePlatformMethod() {
    if (readOnly || !session) return;
    const countryCode = paymentConfigCountry.trim().toUpperCase();
    const selectedCountry = marketCountries.find(x => x["code"] === countryCode);
    const currencyCode = platformMethodType === "crypto" ? "USDT" : String(selectedCountry?.["default_currency_code"] || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) { setNotice("Indica un código de país válido de dos letras."); return; }
    if (!/^(?:[A-Z]{3}|USDT)$/.test(currencyCode)) { setNotice("La moneda del método no es válida."); return; }
    if (!methodName.trim() || !methodInstructions.trim()) { setNotice("Completa el nombre y las instrucciones del método."); return; }
    setBusy(true);
    setNotice("");
    try {
      const payload = {
        country_code: countryCode,
        name: methodName.trim(),
        instructions: platformMethodType === "crypto" ? `Red: ${methodNetwork.trim()}\n${methodInstructions.trim()}` : methodInstructions.trim(),
        account_name: methodAccountName.trim() || null,
        account_number: methodAccount.trim() || null,
        payment_type: platformMethodType,
        currency_code: currencyCode,
        updated_at: new Date().toISOString(),
      };
      const editingId = editingMethodId;
      const result = await api(session, `/rest/v1/platform_payment_methods${editingId ? `?id=eq.${encodeURIComponent(editingId)}` : ""}`, {
        method: editingId ? "PATCH" : "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(editingId ? payload : { ...payload, is_active: true }),
      });
      const saved = Array.isArray(result) ? result[0] : result;
      if (!saved?.id || (editingId && saved.id !== editingId)) throw new Error("El servidor no confirmó el cambio del método de pago.");
      setNotice(editingId ? "Método de pago actualizado correctamente." : "Método de recarga publicado correctamente.");
      resetPlatformMethodForm();
      await refresh();
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo guardar el método de pago.")); }
    finally { setBusy(false); }
  }

  async function togglePlatformMethod(method: Row) {
    if (readOnly || !session || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await api(session, `/rest/v1/platform_payment_methods?id=eq.${encodeURIComponent(method["id"])}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ is_active: !method["is_active"], updated_at: new Date().toISOString() }),
      });
      const saved = Array.isArray(result) ? result[0] : result;
      if (!saved?.id || saved.id !== method["id"] || Boolean(saved.is_active) === Boolean(method["is_active"])) {
        throw new Error("El servidor no confirmó el estado del método de pago.");
      }
      setAdminMethods(current => current.map(item => item["id"] === saved.id ? saved : item));
      setNotice(saved.is_active ? "Método de pago activado." : "Método de pago desactivado. Ya no aparecerá para nuevas recargas.");
    } catch (e) { setNotice(toSpanishMessage(e, "No se pudo cambiar el estado del método.")); }
    finally { setBusy(false); }
  }

  const platformPaymentMethodsPanel = <>
    <h3>Configuración de billetera internacional</h3>
    <p>El conductor recarga en USDT. ober calcula cada comisión en moneda nacional y convierte el débito usando el tipo de cambio guardado para este país.</p>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:9,padding:12,border:"1px solid #2563eb",borderRadius:10,marginBottom:14}}>
      <label>1 USDT equivale a ( {marketCountries.find(x=>x["code"]===paymentConfigCountry)?.["default_currency_code"] || "moneda local"})<input type="number" min="0.000001" step="0.000001" value={walletFxRate} onChange={e=>setWalletFxRate(e.target.value)} style={fieldStyle}/></label>
      <label>Recarga mínima (USDT)<input type="number" min="0.000001" step="0.000001" value={walletMinTopup} onChange={e=>setWalletMinTopup(e.target.value)} style={fieldStyle}/></label>
      <label>Redes permitidas<input value={walletNetworks} onChange={e=>setWalletNetworks(e.target.value)} placeholder="TRC20, ERC20" style={fieldStyle}/></label>
      <label>Fuente del tipo de cambio<select value={walletRateSource} onChange={e=>setWalletRateSource(e.target.value)} style={fieldStyle}><option value="manual">Manual (administrador)</option><option value="external">Externa (integración futura)</option></select></label>
      <label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" checked={walletEnabled} onChange={e=>setWalletEnabled(e.target.checked)}/> Habilitar billetera USDT</label>
    </div>
    <button className="sign-in" disabled={readOnly || busy || !(Number(walletFxRate)>0) || !(Number(walletMinTopup)>0)} onClick={()=>void saveCountryWalletSettings()}>Guardar configuración USDT · {paymentConfigCountry}</button>
    <h3>Métodos de pago por país</h3>
    <p>Selecciona el mercado y registra únicamente las cuentas y billeteras de ese país. Los conductores solo verán los métodos de su propio país y moneda.</p>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:8}}>
      <label>Buscar país<input value={paymentCountrySearch} onChange={e=>setPaymentCountrySearch(e.target.value)} placeholder="Escribe el nombre del país" style={fieldStyle}/></label>
      <label>País<select value={paymentConfigCountry} onChange={e=>{setPaymentConfigCountry(e.target.value);setEditingMethodId(null);}} style={fieldStyle}>{marketCountries.filter(x=>(x["name"]+" "+x["code"]).toLowerCase().includes(paymentCountrySearch.toLowerCase())).map(x=><option key={x["code"]} value={x["code"]}>{x["name"]} ({x["code"]})</option>)}</select></label>
      <div aria-live="polite" style={{padding:"10px 12px",margin:"6px 0 12px",borderRadius:9,border:"1px solid #2563eb",background:"#172554",color:"#fff",display:"flex",flexDirection:"column",justifyContent:"center",minHeight:48}}><small style={{color:"#bfdbfe",fontWeight:700}}>MONEDA ASIGNADA AUTOMÁTICAMENTE</small><strong style={{fontSize:18,marginTop:3}}>{platformMethodType==="crypto"?"USDT":marketCountries.find(x=>x["code"]===paymentConfigCountry)?.["default_currency_code"] || "No disponible"}</strong><small style={{color:"#bfdbfe",marginTop:2}}>{platformMethodType==="crypto"?"Las recargas cripto se contabilizan en USDT.":"Se obtiene del país seleccionado automáticamente."}</small></div>
      <label>Tipo de pago<select value={platformMethodType} onChange={e=>setPlatformMethodType(e.target.value)} style={fieldStyle}><option value="bank">Banco</option><option value="mobile_wallet">Billetera móvil</option><option value="cash_agent">Agente de pago</option><option value="crypto">Criptomoneda</option><option value="digital_payment">Pago digital</option><option value="other">Otro</option></select></label>
      <label>Nombre del método<input value={methodName} onChange={e=>setMethodName(e.target.value)} maxLength={120} style={fieldStyle} /></label>
      {platformMethodType === "crypto" ? <>
        <label>Red blockchain<input value={methodNetwork} onChange={e=>setMethodNetwork(e.target.value)} placeholder="Ej. TRC20, ERC20, BEP20" maxLength={80} style={fieldStyle}/></label>
        <label>Criptomoneda / token<input value={methodAccountName} onChange={e=>setMethodAccountName(e.target.value)} placeholder="Ej. USDT, BTC, ETH" maxLength={80} style={fieldStyle}/></label>
        <label>Dirección de la billetera receptora<input value={methodAccount} onChange={e=>setMethodAccount(e.target.value)} placeholder="Dirección pública para recibir fondos" maxLength={200} style={fieldStyle}/></label>
      </> : <>
        <label>Titular de la cuenta<input value={methodAccountName} onChange={e=>setMethodAccountName(e.target.value)} maxLength={160} style={fieldStyle} /></label>
        <label>Cuenta / referencia<input value={methodAccount} onChange={e=>setMethodAccount(e.target.value)} maxLength={160} style={fieldStyle} /></label>
      </>}
    </div>
    <label>{platformMethodType === "crypto" ? "Instrucciones para enviar criptomonedas" : "Instrucciones de pago"}<textarea value={methodInstructions} onChange={e=>setMethodInstructions(e.target.value)} maxLength={2000} style={fieldStyle} /></label>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button className="sign-in" disabled={readOnly || busy || !methodName.trim() || !methodInstructions.trim() || (platformMethodType === "crypto" && (!methodNetwork.trim() || !methodAccountName.trim() || !methodAccount.trim()))} onClick={()=>void savePlatformMethod()}>{busy ? "Guardando…" : editingMethodId ? "Guardar cambios" : "Publicar método"}</button>
      {editingMethodId && <button type="button" className="sign-in" disabled={busy} onClick={resetPlatformMethodForm}>Cancelar edición</button>}
    </div>
    <h3>Métodos configurados · {adminMethods.filter(method=>method["country_code"]===paymentConfigCountry).length} · {marketCountries.find(x=>x["code"]===paymentConfigCountry)?.["name"] || paymentConfigCountry}</h3>
    {adminMethods.filter(method=>method["country_code"]===paymentConfigCountry).map(method=><article key={method["id"]} style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:12,flexWrap:"wrap",padding:12,border:"1px solid #334155",borderRadius:10,marginTop:8}}>
      <div style={{flex:"1 1 220px",minWidth:0}}>
        <b>{method["name"]} · {method["currency_code"]}</b>
        <small style={{display:"block",marginTop:4}}>{method["country_code"]} · {method["payment_type"]} · {method["is_active"] ? "Activo" : "Inactivo"}</small>
        {method["account_name"] && <small style={{display:"block"}}>Titular: {method["account_name"]}</small>}
        {method["account_number"] && <small style={{display:"block"}}>Cuenta: {method["account_number"]}</small>}
        <small style={{display:"block",whiteSpace:"pre-wrap",marginTop:4}}>{method["instructions"]}</small>
      </div>
      <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
        <button type="button" className="sign-in" disabled={readOnly || busy} onClick={()=>editPlatformMethod(method)}>Editar</button>
        <button type="button" className="sign-in" disabled={readOnly || busy} onClick={()=>void togglePlatformMethod(method)}>{method["is_active"] ? "Desactivar" : "Activar"}</button>
      </div>
    </article>)}
    {!adminMethods.length && <p className="inline-notice">Todavía no hay métodos de pago configurados.</p>}
  </>;
  async function reviewDoc(id: string, status: "approved" | "rejected") {
    if (readOnly) return;
    await adminRpc("ober_review_driver_document", { p_document_id: id, p_status: status, p_reason: status === "rejected" ? "Documento rechazado por administración. Revisa y vuelve a enviarlo." : null });
  }
  async function reviewTopup(id: string, approve: boolean) {
    if (readOnly) return;
    await adminRpc("ober_apply_wallet_topup", { p_request_id: id, p_approve: approve, p_note: null });
  }

  if (!session) return <p className="inline-notice">Inicia sesión para administrar documentación y saldo del conductor.</p>;

  if (mode === "admin" && adminView === "finance-config") return <section className="action-panel" style={{ marginTop: 18, padding: 18 }}>
    <span className="panel-eyebrow">Ober · Configuración financiera</span>
    <h2>Métodos de pago y comisiones</h2>
    <p>Esta área administra únicamente los métodos habilitados para recargas y las comisiones por servicio. Los comprobantes se revisan en su bandeja independiente.</p>
    <h3>Comisiones independientes por país y categoría</h3>
    <p>Cada cambio afecta exclusivamente al país y servicio seleccionados. Los porcentajes de otros países y categorías permanecen intactos.</p>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:10}}>
      <label>País<select value={commissionMarketCountry} onChange={e=>setCommissionMarketCountry(e.target.value)} style={fieldStyle}>{marketCountries.map(x=><option key={x["code"]} value={x["code"]}>{x["name"]} ({x["code"]})</option>)}</select></label>
      <label>Categoría<select value={commissionService} onChange={e=>setCommissionService(e.target.value)} style={fieldStyle}><option value="taxi">Taxi</option><option value="moto_taxi">Moto Taxi</option><option value="delivery">Entregas</option><option value="package">Envíos</option></select></label>
      {commissionService === "taxi" && <label>Categoría de automóvil<select value={commissionTaxiCategory} onChange={e=>setCommissionTaxiCategory(e.target.value)} style={fieldStyle}><option value="economico">Económico</option><option value="estandar">Estándar</option><option value="comfort">Comfort</option><option value="xl">XL</option><option value="premium">Premium</option></select></label>}
      <label>Comisión del chofer (%)<input type="number" min="0" max="50" step=".01" value={commissionPct} onChange={e=>setCommissionPct(e.target.value)} style={fieldStyle}></input></label>
    </div>
    <button className="main-cta" disabled={readOnly || busy || !commissionMarketCountry} onClick={()=>void saveCommission()}>Guardar comisión de este país y categoría</button>
    <div style={{display:"grid",gap:6,marginTop:12}}>
      <b>Comisiones configuradas por mercado</b>
      {marketCountries.map(country=><div key={country["code"]} style={{padding:10,border:"1px solid #334155",borderRadius:9}}><b>{country["name"]} ({country["code"]})</b><div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:5}}>{["economico","estandar","comfort","xl","premium"].map(category=>{const row=taxiCategoryCommissions.find(x=>x["country_code"]===country["code"]&&x["vehicle_category"]===category);return <small key={category}>Taxi {category}: {row ? (Number(row["commission_bps"])/100).toFixed(2)+"%" : "Hereda Taxi general"}</small>;})}{["moto_taxi","delivery","package"].map(service=>{const row=commissions.find(x=>x["country_code"]===country["code"]&&x["service_code"]===service);return <small key={service}>{service}: {row ? (Number(row["commission_bps"])/100).toFixed(2)+"%" : "Sin configurar"}</small>;})}</div></div>)}
    </div>
    {platformPaymentMethodsPanel}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;

  const allRequiredDocsApproved = requiredDocs.every(([type]) => { const latest = ownDocs.find(d => d["document_type"] === type); return Boolean(latest && latest["status"] === "approved" && (!latest["expires_at"] || latest["expires_at"] >= new Date().toISOString().slice(0, 10))); });
  const allRequiredDocsSubmitted = requiredDocs.every(([type]) => { const latest = ownDocs.find(d => d["document_type"] === type); return Boolean(latest && ["pending","approved"].includes(latest["status"]) && (!latest["expires_at"] || latest["expires_at"] >= new Date().toISOString().slice(0, 10))); });
  const approvedVehicle = vehicles.some(v => v["verification_status"] === "approved" && v["is_active"] === true);
  const completionDeadline = driverProfile?.["completion_deadline_at"] ? new Date(driverProfile["completion_deadline_at"]) : null;
  const completionExpired = Boolean(completionDeadline && completionDeadline.getTime() <= Date.now() && !driverProfile?.["completion_completed_at"] && !allRequiredDocsSubmitted);
  const canTopup = driverProfile?.["onboarding_status"] === "approved" && approvedVehicle && !completionExpired;

  if (mode === "driver") {
    const approved = driverProfile?.["onboarding_status"] === "approved" && approvedVehicle && !completionExpired;
    const latestDoc = (type: string) => ownDocs.find(d => d["document_type"] === type);
    const docGroup = (types: readonly (readonly [string,string])[]) => types.map(([type,label]) => {
      const latest = latestDoc(type);
      const expired = Boolean(latest?.["expires_at"] && latest["expires_at"] < new Date().toISOString().slice(0,10));
      const isUploading = uploadingDocumentType === type;
      const uploadedName = uploadedDocumentNames[type];
      const pendingReview = latest?.["status"] === "pending" && !expired;
      const approvedDocument = latest?.["status"] === "approved" && !expired;
      const alreadySubmitted = pendingReview || approvedDocument;
      const rejectedDocument = latest?.["status"] === "rejected";
      const cardBackground = pendingReview ? "#123a2a" : approvedDocument ? "#173b24" : (expired || rejectedDocument) ? "#3b2020" : "var(--card-bg, #111827)";
      const cardBorder = pendingReview ? "#22c55e" : approvedDocument ? "#4ade80" : (expired || rejectedDocument) ? "#ef4444" : "#334155";
      const statusText = !latest ? "Pendiente de enviar" : expired ? "Vencido · requiere reemplazo" : pendingReview ? "✓ Enviado · pendiente de revisión" : approvedDocument ? "✓ Documento aprobado" : rejectedDocument ? "Rechazado · vuelve a cargarlo" : "Estado: " + statusLabel(latest["status"]);
      return <div key={type} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,padding:11,border:`1px solid ${cardBorder}`,background:cardBackground,borderRadius:10,flexWrap:"wrap",transition:"background .2s,border-color .2s"}}>
        <span style={{flex:"1 1 180px",minWidth:0}}><b>{label}</b><small style={{display:"block",color:pendingReview || approvedDocument ? "#86efac" : expired || rejectedDocument ? "#fca5a5" : "var(--muted-text, #9ca3af)",fontWeight:pendingReview || approvedDocument ? 800 : 500}}>{statusText}</small>
          {isUploading && <small role="status" aria-live="polite" style={{display:"block",marginTop:7,color:"#60a5fa",fontWeight:800}}>Cargando documento… {documentUploadProgress}%</small>}
          {isUploading && <div style={{height:6,background:"#dbe3ed",borderRadius:99,overflow:"hidden",marginTop:5}}><div style={{height:"100%",width:documentUploadProgress+"%",background:"#2563eb",transition:"width .15s"}} /></div>}
          {!isUploading && (uploadedName || latest?.["created_at"]) && (pendingReview || approvedDocument) && <small role="status" style={{display:"block",marginTop:6,color:"#86efac",fontWeight:800}}>✓ Ya está en Ober. No necesitas volver a enviarlo.</small>}
        </span>
        <div style={{display:"grid",justifyItems:"end",gap:5}}>
          <button type="button" disabled={readOnly || busy || alreadySubmitted} onClick={()=>documentInputRefs.current[type]?.click()} style={{padding:"9px 12px",border:0,borderRadius:9,background:alreadySubmitted ? "#166534" : "#1d4ed8",color:"#fff",fontWeight:800,fontSize:12,whiteSpace:"nowrap",opacity:alreadySubmitted ? 1 : 1}}>{isUploading ? "Cargando…" : pendingReview ? "En revisión ✓" : approvedDocument ? "Aprobado ✓" : latest ? "Reemplazar" : "Adjuntar"}</button>
          <input ref={node=>{documentInputRefs.current[type]=node;}} type="file" accept={["driver_cover_photo","vehicle_front","vehicle_side"].includes(type) ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"} disabled={readOnly || busy || alreadySubmitted} onChange={async e=>{const input=e.currentTarget;const selected=input.files?.[0];if(selected)await uploadDocument(type,selected);input.value="";}} style={{position:"absolute",width:1,height:1,opacity:0,pointerEvents:"none"}} />
        </div>
      </div>;
    });
    const personalDocs = requiredDocs.filter(([type]) => ["identity_front","identity_back","driver_license","driver_cover_photo"].includes(type));
    const vehicleDocs = requiredDocs.filter(([type]) => type.startsWith("vehicle_"));
    const publicPhotoDocs = requiredDocs.filter(([type]) => ["driver_cover_photo","vehicle_front","vehicle_side"].includes(type));
    const otherRequiredDocs = requiredDocs.filter(([type]) => !["driver_cover_photo","vehicle_front","vehicle_side"].includes(type));
    const localWalletCurrency = driverProfile?.["payout_currency_code"] || wallet?.["currency_code"] || "NIO";
    const localWalletBalance = Number(wallet?.["balance_minor"] || 0);
    const usdtWalletBalance = Number(wallet?.["balance_usdt_micro"] || 0);
    const hasAnyWalletFunds = localWalletBalance > 0 || usdtWalletBalance > 0;
    const lowBalance = localWalletCurrency === "NIO" && localWalletBalance <= 5000 && usdtWalletBalance <= 0;
    const tabs = [
      ["dashboard","Inicio","⌂"],["earnings","Ganancias","＄"],["referrals","Referidos","↗"],["profile","Mi perfil","●"],["documents","Documentos","▤"],["category","Categoría","◇"],["wallet","Saldo y recargas","◉"]
    ] as const;
    return <section className="action-panel" style={{marginTop:18,padding:18}}>
      <span className="panel-eyebrow">Ober · {approved ? "PANEL DEL CONDUCTOR" : "SOLICITUD DE REGISTRO"}</span>
      {approved && completionDeadline && !driverProfile?.["completion_completed_at"] && !allRequiredDocsApproved && <p role="status" className="inline-notice">Completa los documentos restantes antes del {completionDeadline.toLocaleString("es-NI")}. Tienes 48 horas desde la aprobación administrativa.</p>}
      {notice && <p className="driver-upload-feedback" role="status" aria-live="polite">{notice}</p>}
      {applicationNote && <div role="alert" style={{padding:13,borderRadius:10,border:"1px solid #f59e0b",background:"#78350f30",color:"#fde68a",margin:"12px 0"}}><b>Ober solicita correcciones</b><p style={{margin:"6px 0 0",lineHeight:1.6}}>{applicationNote}</p></div>}
      {!approved ? <>
        {applicationStatus === "under_review" && !applicationNote ? <section role="status" aria-live="polite" style={{ marginTop: 14, padding: 20, borderRadius: 14, border: "1px solid #b7f52c88", background: "linear-gradient(145deg,#182516,#101a10)", color: "#f1f7eb" }}>
          <span className="panel-eyebrow">EXPEDIENTE RECIBIDO</span>
          <h2 style={{ margin: "8px 0", fontSize: 22 }}>Tu expediente está en revisión</h2>
          <p style={{ lineHeight: 1.65, margin: "8px 0" }}>Recibimos tu información y los documentos enviados. El equipo de Ober está verificando tu expediente. Mientras no recibas la aprobación, no se habilitará tu panel de conductor ni podrás recibir viajes.</p>
          <p style={{ margin: "8px 0", color: "#c7d9ba", fontSize: 12 }}>Estado: <b>En revisión administrativa</b></p>
          {applicationNote && <p style={{ margin: "8px 0", color: "#fde68a" }}>Nota de Ober: {applicationNote}</p>}
          <button type="button" className="sign-in" disabled={busy || readOnly} onClick={() => void refresh()}>Actualizar estado</button>
        </section> : <>
        <h2>Completa tu registro por secciones</h2>
        <p>Avanza paso a paso. Puedes guardar cada parte y continuar con la siguiente; no necesitas recorrer una lista larga.</p>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:7,margin:"16px 0"}}>
          {["Vehículo","Datos personales","Documentos del vehículo"].map((label,index)=><button key={label} type="button" onClick={()=>setOnboardingStep(index)} style={{padding:10,borderRadius:9,border:"1px solid "+(onboardingStep===index?"#60a5fa":"#334155"),background:onboardingStep===index?"#1d4ed833":"#0b1420",color:"#fff",fontSize:12,fontWeight:800}}>{index+1}. {label}</button>)}
        </div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}><b>Sección {onboardingStep+1} de 3</b><small>{Math.round(((onboardingStep+1)/3)*100)}% completado</small></div>
        <div style={{height:6,background:"#263445",borderRadius:99,overflow:"hidden",marginBottom:18}}><div style={{height:"100%",width:((onboardingStep+1)/3*100)+"%",background:"#3b82f6",transition:"width .2s"}} /></div>
        {onboardingStep===0 && <>
          {vehicles.length > 0 ? <>
            <h3>1. Vehículo registrado</h3>
            <p>El vehículo y las fotografías frontal y lateral ya fueron enviados con tu solicitud inicial.</p>
            {vehicles.map(v=><p key={v["id"]} className="inline-notice">{v["make"]} {v["model"]} · {v["model_year"]} · {v["color"]} · {v["registration_number"]} · {statusLabel(v["verification_status"])}</p>)}
          </> : <>
          <h3>1. Información del vehículo</h3>
          <p>Registra el vehículo que utilizarás para prestar el servicio.</p>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:8}}>
            <label>Tipo<select value={vehicleType} onChange={e=>setVehicleType(e.target.value)} style={fieldStyle}><option value="car">Automóvil</option><option value="motorcycle">Motocicleta</option><option value="van">Van</option></select></label>
            <label>Categoría<select value={vehicleService} onChange={e=>setVehicleService(e.target.value)} style={fieldStyle}><option value="taxi">Ober Taxi</option><option value="moto_taxi">Ober Moto</option><option value="delivery">Ober Entregas</option><option value="package">Ober Envíos</option></select></label>
            {vehicleService === "taxi" && <label>Categoría del automóvil<select value={vehicleCategory} onChange={e=>setVehicleCategory(e.target.value)} style={fieldStyle}><option value="economico">Económico</option><option value="estandar">Estándar</option><option value="comfort">Comfort</option><option value="xl">XL</option><option value="premium">Premium</option></select></label>}
            <label>Marca<input value={vehicleMake} onChange={e=>setVehicleMake(e.target.value)} style={fieldStyle}/></label>
            <label>Modelo<input value={vehicleModel} onChange={e=>setVehicleModel(e.target.value)} style={fieldStyle}/></label>
            <label>Año<input type="number" value={vehicleYear} onChange={e=>setVehicleYear(e.target.value)} style={fieldStyle}/></label>
            <label>Color<input value={vehicleColor} onChange={e=>setVehicleColor(e.target.value)} style={fieldStyle}/></label>
            <label>Placa<input value={vehiclePlate} onChange={e=>setVehiclePlate(e.target.value)} style={fieldStyle}/></label>
          </div>
          <button className="main-cta" disabled={readOnly || busy||!vehicleMake.trim()||!vehicleModel.trim()||!vehiclePlate.trim()} onClick={()=>void addVehicle()}>{busy?"Guardando…":"Guardar vehículo"}</button>
          </>}
        </>}
        {onboardingStep===1 && <>
          <h3>2. Identidad y datos personales</h3><p>Adjunta tus documentos personales y la portada que se conserva en tu expediente.</p>
          <div style={{display:"grid",gap:9}}>{docGroup(personalDocs)}</div>
        </>}
        {onboardingStep===2 && <>
          <h3>3. Documentación del vehículo</h3><p>Adjunta los documentos y fotografías necesarios para verificar el vehículo.</p>
          <div style={{display:"grid",gap:9}}>{docGroup(vehicleDocs)}</div>
        </>}
        <div style={{display:"flex",justifyContent:"space-between",gap:10,marginTop:20}}>
          <button type="button" className="sign-in" disabled={onboardingStep===0} onClick={()=>setOnboardingStep(v=>Math.max(0,v-1))}>Anterior</button>
          {onboardingStep<2 ? <button type="button" className="main-cta" onClick={()=>setOnboardingStep(v=>Math.min(2,v+1))}>Guardar y continuar</button> : <button type="button" className="main-cta" disabled={readOnly || busy} onClick={()=>void submitFileForReview()}>{busy ? "Enviando expediente…" : "Finalizar revisión del expediente"}</button>}
        </div>
        <p className="inline-notice">Estado de tu solicitud: {statusLabel(driverProfile?.["onboarding_status"] || applicationStatus || "pending")}. Después de la aprobación inicial podrás trabajar durante 48 horas mientras completas los documentos restantes.</p>
        </>}
      </> : <>
        <nav className="driver-section-nav" aria-label="Secciones del conductor">
          {tabs.map(([id,label,icon])=><button key={id} type="button" className={"driver-section-tab"+(driverTab===id?" is-active":"")} aria-current={driverTab===id?"page":undefined} onClick={()=>setDriverTab(id)}>
            <span className="driver-section-tab-icon" aria-hidden="true">{icon}</span>
            <span className="driver-section-tab-label">{label}</span>
            {driverTab===id && <span className="driver-section-tab-indicator" aria-hidden="true">Estás aquí</span>}
          </button>)}
        </nav>
        {driverTab==="dashboard" && <>
          <h2>Tu dashboard de conductor</h2>
          <article style={{padding:18,borderRadius:14,background:"#0b1420",border:"1px solid #334155",margin:"12px 0"}}>
            <small>Billetera en moneda local</small><h2 style={{fontSize:32,margin:"8px 0"}}>{money(localWalletBalance,localWalletCurrency,2)}</h2>
            <small>Billetera en USDT</small><h3 style={{fontSize:21,margin:"4px 0 8px"}}>{money(usdtWalletBalance,"USDT",6)}</h3>
            <small>Son saldos independientes. Las comisiones se descuentan completas de una sola billetera, sin mezclar monedas.</small>
            {lowBalance && <p role="alert" style={{color:"#fbbf24",fontWeight:800,marginBottom:0}}>La billetera local tiene C$50 o menos y no hay saldo USDT disponible. Recarga para volver a recibir solicitudes.</p>}
            {!hasAnyWalletFunds && <p role="alert" style={{color:"#fca5a5",fontWeight:800}}>Ambas billeteras están agotadas. No puedes recibir viajes hasta recargar.</p>}
          </article>
          <p>Estado de aprobación: <b>{statusLabel(driverProfile?.["onboarding_status"])}</b> · Vehículo aprobado: <b>{approvedVehicle?"Sí":"No"}</b> · Expediente completo: <b>{allRequiredDocsApproved?"Sí":"No"}</b></p>
          <button className="main-cta" onClick={()=>setDriverTab("wallet")}>Recargar saldo</button>
        </>}
        {driverTab==="earnings" && <DriverEarningsDashboard session={session} />}
        {driverTab==="referrals" && <DriverReferralDashboard session={session} />}
        {driverTab==="profile" && <>
          <h2>Mi información y fotografías</h2>
          <p>Actualiza las imágenes que verá el pasajero cuando acepte tu viaje. Las fotografías nuevas pasan por revisión antes de mostrarse públicamente.</p>
          <p>Estado de cuenta: <b>{statusLabel(driverProfile?.["onboarding_status"])}</b></p>
          <p>Correcciones solicitadas: {applicationNote||"No hay observaciones pendientes."}</p>
          <h3 style={{marginTop:18}}>Tu perfil visible para los pasajeros</h3>
          <div style={{display:"grid",gap:9}}>{docGroup(publicPhotoDocs)}</div>
          <p className="inline-notice">La foto frontal y lateral del vehículo se solicitan al inicio del registro y se conservan en el expediente. La portada del perfil sigue siendo obligatoria. Usa imágenes JPG, PNG o WebP.</p>
        </>}
        {driverTab==="documents" && <>
          <h2>Mis documentos</h2><p>Puedes reemplazar un documento desde aquí. Cada actualización vuelve a revisión y no sustituye el historial anterior. Las fotografías exteriores del vehículo se administran en “Mi información”: vista frontal y lateral.</p>
          <div style={{display:"grid",gap:9}}>{docGroup(otherRequiredDocs)}</div>
          {approved && !driverProfile?.["completion_completed_at"] && allRequiredDocsSubmitted && <button type="button" className="main-cta" disabled={readOnly || busy} onClick={()=>void submitFileForReview()}>{busy ? "Confirmando…" : "Confirmar expediente completo"}</button>}
        </>}
        {driverTab==="category" && <>
          <h2>Cambiar categoría de servicio</h2><p>El cambio de categoría del vehículo requiere una nueva revisión antes de operar en esa modalidad.</p>
          <label>Vehículo<select value={categoryVehicle} onChange={e=>setCategoryVehicle(e.target.value)} style={fieldStyle}><option value="">Selecciona un vehículo</option>{vehicles.map(v=><option key={v["id"]} value={v["id"]}>{v["make"]} {v["model"]} · {v["registration_number"]}</option>)}</select></label>
          <label>Nueva categoría<select value={categoryService} onChange={e=>setCategoryService(e.target.value)} style={fieldStyle}><option value="taxi">Ober Taxi</option><option value="moto_taxi">Ober Moto</option><option value="delivery">Ober Entregas</option><option value="package">Ober Envíos</option></select></label>
          <button className="main-cta" disabled={readOnly || busy||!categoryVehicle} onClick={async()=>{if(readOnly)return;setBusy(true);try{await api(session,"/rest/v1/driver_vehicles?id=eq."+categoryVehicle+"&driver_user_id=eq."+session.user.id,{method:"PATCH",body:JSON.stringify({service_code:categoryService,verification_status:"pending",is_active:false})});setNotice("Solicitud de cambio de categoría enviada. El vehículo quedará fuera de servicio hasta que Ober apruebe el cambio.");await refresh();}catch(e){setNotice(toSpanishMessage(e,"No se pudo solicitar el cambio de categoría."));}finally{setBusy(false);}}}>Solicitar cambio de categoría</button>
        </>}
        {driverTab==="wallet" && <>
          <h2>Saldo y recargas</h2>
          <article style={{padding:16,borderRadius:12,background:"#0b1420",margin:"10px 0",display:"grid",gap:8}}><div><small>Billetera en moneda local ({localWalletCurrency})</small><h2>{money(localWalletBalance,localWalletCurrency,2)}</h2></div><div><small>Billetera en USDT</small><h3>{money(usdtWalletBalance,"USDT",6)}</h3></div><small>Las dos billeteras son independientes. Cada recarga acredita únicamente la moneda seleccionada.</small>{lowBalance&&<p role="alert" style={{color:"#fbbf24"}}>Te quedan C$50 o menos en la billetera local y no tienes saldo USDT. Recarga pronto.</p>}{!hasAnyWalletFunds&&<p role="alert" style={{color:"#fca5a5"}}>Ambas billeteras están agotadas. No puedes recibir viajes hasta que tu recarga sea aprobada.</p>}</article>
          <h3>Recargar crédito · {driverProfile?.["country_code"] || "País no asignado"}</h3>
          {walletSettings?.["enabled"] && <p className="inline-notice">Tienes dos billeteras independientes: {walletSettings["local_currency_code"]} y USDT. Una transferencia en moneda local se acredita solo en {walletSettings["local_currency_code"]}; una recarga cripto se acredita solo en USDT. Tipo de cambio informativo: 1 USDT = {Number(walletSettings["usdt_to_local_rate"]).toFixed(4)} {walletSettings["local_currency_code"]}. No se convierten ni se duplican los saldos.</p>}
          <label>Método de pago<select value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);setTransactionHash("");const selected=methods.find(m=>m["id"]===e.target.value);if(selected)setCurrency(selected["currency_code"]);}} style={fieldStyle}><option value="">Selecciona método</option>{methods.map(m=><option key={m["id"]} value={m["id"]}>{m["name"]} · {m["currency_code"]}</option>)}</select></label>
          {methods.filter(m=>m["id"]===paymentMethod).map(m=>{
            const isCrypto = m["payment_type"] === "crypto";
            const instructions = String(m["instructions"] || "");
            const networkMatch = instructions.match(/^Red:\s*([^\n]+)/i);
            const paymentInstructions = isCrypto ? instructions.replace(/^Red:\s*[^\n]*\n?/i, "").trim() : instructions;
            const accountValue = String(m["account_number"] || "").trim();
            return <article key={m["id"]} aria-label="Datos para realizar la recarga" style={{display:"grid",gap:12,margin:"14px 0 18px",padding:18,border:"2px solid #22c55e",borderRadius:14,background:"linear-gradient(145deg,#10251d,#0b1722)",color:"#fff",boxShadow:"0 8px 24px rgba(0,0,0,.2)"}}>
              <div>
                <small style={{display:"block",fontSize:12,fontWeight:800,letterSpacing:".08em",color:"#86efac",textTransform:"uppercase"}}>{isCrypto ? "TRANSFERENCIA CRIPTO · DATOS DE ENVÍO" : "DATOS PARA REALIZAR EL DEPÓSITO"}</small>
                <h3 style={{fontSize:21,lineHeight:1.25,margin:"5px 0 0",overflowWrap:"anywhere"}}>{m["name"]}</h3>
                <span style={{display:"inline-block",marginTop:7,padding:"5px 9px",borderRadius:7,background:"#1e3a2d",color:"#bbf7d0",fontSize:14,fontWeight:800}}>{m["currency_code"]}</span>
              </div>
              {isCrypto ? <>
                <div style={{display:"grid",gap:5}}>
                  <small style={{fontSize:13,color:"#cbd5e1",fontWeight:700}}>RED BLOCKCHAIN</small>
                  <strong style={{fontSize:20,lineHeight:1.3,color:"#fff"}}>{networkMatch?.[1]?.trim() || "Consulta la red en las instrucciones"}</strong>
                </div>
                <div style={{display:"grid",gap:7}}>
                  <small style={{fontSize:13,color:"#cbd5e1",fontWeight:700}}>CRIPTO / TOKEN</small>
                  <strong style={{fontSize:20,lineHeight:1.3,overflowWrap:"anywhere"}}>{m["account_name"] || m["currency_code"] || "—"}</strong>
                </div>
                <div style={{display:"grid",gap:8,padding:13,borderRadius:10,background:"#07111b",border:"1px solid #36516a"}}>
                  <small style={{fontSize:13,color:"#cbd5e1",fontWeight:700}}>DIRECCIÓN DE LA BILLETERA RECEPTORA</small>
                  <strong style={{fontSize:17,lineHeight:1.5,letterSpacing:".02em",overflowWrap:"anywhere",wordBreak:"break-word",userSelect:"text"}}>{accountValue || "No configurada"}</strong>
                  <button type="button" className="main-cta" disabled={!accountValue} onClick={()=>void copyPaymentDetail(accountValue,"Dirección de billetera")} style={{width:"100%",minHeight:48,fontSize:16,fontWeight:800}}>Copiar dirección</button>
                </div>
              </> : <>
                {m["account_name"] && <div style={{display:"grid",gap:5}}>
                  <small style={{fontSize:13,color:"#cbd5e1",fontWeight:700}}>TITULAR DE LA CUENTA</small>
                  <strong style={{fontSize:21,lineHeight:1.35,overflowWrap:"anywhere"}}>{m["account_name"]}</strong>
                </div>}
                {accountValue && <div style={{display:"grid",gap:8,padding:13,borderRadius:10,background:"#07111b",border:"1px solid #36516a"}}>
                  <small style={{fontSize:13,color:"#cbd5e1",fontWeight:700}}>NÚMERO DE CUENTA / REFERENCIA</small>
                  <strong style={{fontSize:25,lineHeight:1.35,letterSpacing:".025em",overflowWrap:"anywhere",wordBreak:"break-word",userSelect:"text"}}>{accountValue}</strong>
                  <button type="button" className="main-cta" onClick={()=>void copyPaymentDetail(accountValue,"Número de cuenta")} style={{width:"100%",minHeight:48,fontSize:16,fontWeight:800}}>Copiar número de cuenta</button>
                </div>}
              </>}
              {paymentInstructions && <div style={{paddingTop:10,borderTop:"1px solid #36516a"}}>
                <small style={{display:"block",fontSize:13,color:"#cbd5e1",fontWeight:700,marginBottom:5}}>INSTRUCCIONES DE PAGO</small>
                <p style={{margin:0,fontSize:15,lineHeight:1.65,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{paymentInstructions}</p>
              </div>}
            </article>;
          })}
          <label>Moneda<input value={currency} readOnly style={fieldStyle}/></label><label>Monto a recargar<input type="number" min={methods.find(m=>m["id"]===paymentMethod)?.["payment_type"]==="crypto"?Number(walletSettings?.["minimum_topup_usdt"]??1):1} step={methods.find(m=>m["id"]===paymentMethod)?.["payment_type"]==="crypto"?"0.000001":"0.01"} value={amount} onChange={e=>setAmount(e.target.value)} style={fieldStyle}/></label>
          {methods.find(m=>m["id"]===paymentMethod)?.["payment_type"] === "crypto" && <label>Hash / ID de transacción (obligatorio)<input value={transactionHash} onChange={e=>setTransactionHash(e.target.value)} placeholder="Pega aquí el TXID de la blockchain" maxLength={200} style={fieldStyle} required /></label>}
          <section aria-label="Cargar comprobante de pago" style={{display:"grid",gap:10,margin:"18px 0",padding:15,border:"1px solid #53764b",borderRadius:14,background:"#102319"}}>
            <div style={{display:"grid",gap:4}}>
              <b style={{fontSize:17,lineHeight:1.35,color:"#f4ffe9"}}>{methods.find(m=>m["id"]===paymentMethod)?.["payment_type"] === "crypto" ? "1. Adjunta el comprobante de la transacción" : "1. Adjunta tu comprobante de pago"}</b>
              <span style={{fontSize:13,lineHeight:1.5,color:"#d0dfca"}}>Toca el botón de abajo para elegir una foto o un archivo PDF desde tu teléfono.</span>
            </div>
            <button type="button" disabled={readOnly || busy} onClick={()=>proofInputRef.current?.click()} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:12,width:"100%",minHeight:82,padding:"14px 16px",border:"2px dashed #b9e66a",borderRadius:12,background:"#203b25",color:"#f3ffd9",fontSize:17,lineHeight:1.3,fontWeight:900,textAlign:"center",whiteSpace:"normal",cursor:"pointer",opacity:busy ? 0.7 : 1}}>
              <span aria-hidden="true" style={{display:"grid",placeItems:"center",flexShrink:0,width:40,height:40,borderRadius:10,background:"#d9ff54",color:"#17230e",fontSize:27}}>↑</span>
              <span>{busy ? "Cargando comprobante…" : proofPath ? "Cambiar comprobante" : "TOCA AQUÍ PARA SUBIR EL COMPROBANTE"}</span>
            </button>
            <small style={{fontSize:12,lineHeight:1.5,color:"#c2d2bc"}}>Formatos permitidos: JPG, PNG, WebP o PDF · Máximo 12 MB.</small>
            <input ref={proofInputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={readOnly || busy} onChange={async e=>{const input=e.currentTarget;const selected=input.files?.[0];if(selected)await uploadProof(selected);input.value="";}} style={{position:"absolute",width:1,height:1,opacity:0,pointerEvents:"none"}}/>
            {proofPath&&<p role="status" style={{margin:0,padding:11,borderRadius:9,background:"#173d27",border:"1px solid #4b9a61",color:"#c9ffd2",fontSize:14,fontWeight:800}}>✓ Comprobante cargado correctamente. Ya puedes enviar tu solicitud.</p>}
          </section>
          <button type="button" className="main-cta" disabled={readOnly || busy||!paymentMethod||!proofPath||(methods.find(m=>m["id"]===paymentMethod)?.["payment_type"] === "crypto" && !transactionHash.trim())} onClick={()=>void submitTopup()}>{busy?"Enviando…":"2. Enviar comprobante y solicitar recarga"}</button>
          {!methods.length&&<p className="inline-notice">No hay métodos de pago habilitados. Contacta con administración.</p>}
          <h3>Historial de recargas</h3>{topups.map(t=><article key={t["id"]} className="inline-notice" style={{marginTop:8,padding:12,borderRadius:10,border:"1px solid #334155"}}><b>{money(Number(t["amount_minor"]),t["currency_code"],t["currency_code"]==="USDT"?6:2)}</b><p role="status" style={{margin:"6px 0 0",fontWeight:700,color:t["status"]==="approved"?"#86efac":t["status"]==="pending"?"#fbbf24":t["status"]==="rejected"?"#fca5a5":"inherit"}}>{t["status"]==="pending"?"En revisión: recibimos tu comprobante. Estamos verificando el pago.":t["status"]==="approved"?"¡Recarga aprobada! Tu saldo ya fue acreditado en tu billetera.":t["status"]==="rejected"?"Recarga rechazada. Revisa la observación y vuelve a enviar el comprobante.":statusLabel(t["status"])}</p>{t["admin_note"]&&<small style={{display:"block",marginTop:5}}>Observación: {t["admin_note"]}</small>}{t["reviewed_at"]&&<small style={{display:"block",marginTop:4}}>Revisada: {new Date(t["reviewed_at"]).toLocaleString("es-NI")}</small>}</article>)}
          <section aria-label="Métodos de pago que aceptas" style={{marginTop:22,padding:15,border:"1px solid #334155",borderRadius:12,background:"#101b27"}}>
            <h3 style={{marginTop:0}}>Métodos de pago que aceptas de los pasajeros</h3>
            <p style={{fontSize:13,lineHeight:1.5,color:"#cbd5e1"}}>Agrega las cuentas o billeteras donde puedes recibir transferencias. Si solo aceptas efectivo, deja únicamente efectivo activo. Los pasajeros podrán ver tus métodos activos y, si el viaje comenzó en efectivo, podrán solicitar cambiar a una opción digital durante el viaje.</p>
            <label>Tipo de cobro<select value={payoutType} onChange={e=>setPayoutType(e.target.value)} style={fieldStyle}>
              <option value="cash">Efectivo</option><option value="bank">Transferencia bancaria</option><option value="mobile_wallet">Billetera móvil</option><option value="crypto">Cripto</option><option value="other">Otro</option>
            </select></label>
            <label>Nombre del método<input value={payoutName} onChange={e=>setPayoutName(e.target.value)} placeholder="Ej. BAC, Lafise, Tigo Money o Efectivo" style={fieldStyle}/></label>
            <label>Cuenta / teléfono (opcional para efectivo)<input value={payoutAccount} onChange={e=>setPayoutAccount(e.target.value)} placeholder="Número de cuenta o teléfono" style={fieldStyle}/></label>
            <button type="button" className="main-cta" disabled={readOnly || busy || !payoutName.trim()} onClick={()=>void addPayoutMethod()}>{busy?"Guardando…":"Agregar método de pago"}</button>
            <h4 style={{marginBottom:8}}>Tus métodos registrados · {ownPayouts.length}</h4>
            {ownPayouts.length===0&&<p className="inline-notice">Todavía no has agregado métodos de pago para pasajeros.</p>}
            {ownPayouts.map(method=><article key={method["id"]} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",padding:11,border:"1px solid #334155",borderRadius:9,marginTop:8}}>
              <div style={{minWidth:0,flex:"1 1 180px"}}>
                <b>{method["name"]}</b>
                <small style={{display:"block",marginTop:3}}>{method["payment_type"]==="cash"?"Efectivo":method["payment_type"]==="bank"?"Transferencia bancaria":method["payment_type"]==="mobile_wallet"?"Billetera móvil":method["payment_type"]==="crypto"?"Cripto":"Otro"}{method["account_number"]?" · "+method["account_number"]:""}</small>
                <small style={{display:"block",color:method["is_active"]===false?"#fca5a5":"#86efac"}}>{method["is_active"]===false?"Inactivo":"Activo para pasajeros"}</small>
              </div>
              <div className="driver-payout-control">
                <small>{method["is_active"]===false?"Está desactivado: los pasajeros no pueden elegir este método.":"Está activo: los pasajeros pueden elegir este método para pagarte."}</small>
                <button type="button" className="driver-payout-toggle" aria-pressed={method["is_active"]!==false} disabled={readOnly || busy} onClick={()=>void togglePayoutMethod(method)}>{method["is_active"]===false?"ACTIVAR PARA RECIBIR PAGOS":"DESACTIVAR MÉTODO DE COBRO"}</button>
              </div>
            </article>)}
          </section>
        </>}
      </>}
      {notice&&<p className="inline-notice" role="status">{notice}</p>}
    </section>;
  }

  return <section className="action-panel" style={{ marginTop: 18, padding: 18 }}>
    <span className="panel-eyebrow">Ober · Centro de control, SEGURIDAD Y FINANZAS</span>
    <h2>Choferes, verificaciones y comisiones</h2>
    <h3>Comisión global por viaje</h3>
    <label>Porcentaje único para todos los países y categorías<input type="number" min="0" max="50" step=".5" value={commissionPct} onChange={e=>setCommissionPct(e.target.value)} style={fieldStyle}></input></label>
    <button className="main-cta" disabled={readOnly || busy} onClick={()=>void saveCommission()}>Aplicar comisión a todo ober</button>
    <p className="inline-notice">Se aplica a taxi, moto taxi, entregas y envíos en todos los países habilitados. Los países nuevos heredarán esta comisión global.</p>
    {platformPaymentMethodsPanel}
    <h3>Vehículos pendientes de verificación</h3>
    {vehicles.filter(v=>v["verification_status"]==="pending").map(v=><article key={v["id"]} style={{padding:12,border:"1px solid #334155",borderRadius:10,marginTop:8}}>
      <b>{v["make"]} {v["model"]} · {v["registration_number"]}</b><small style={{display:"block"}}>Chofer: {v["driver_user_id"]} · {v["service_code"]}</small>
      <div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>{v["service_code"]==="taxi" && <label style={{display:"grid",gap:4,fontSize:12}}>Categoría aprobada<select aria-label="Categoría Taxi aprobada" defaultValue={v["vehicle_category"] || "economico"} disabled={readOnly || busy} onChange={e=>void adminRpc("ober_admin_set_driver_taxi_category",{p_vehicle_id:v["id"],p_vehicle_category:e.target.value})} style={fieldStyle}><option value="economico">Económico</option><option value="estandar">Estándar</option><option value="comfort">Comfort</option><option value="xl">XL</option><option value="premium">Premium</option></select></label>}<button className="sign-in" disabled={readOnly || busy} onClick={()=>void adminRpc("ober_review_driver_vehicle",{p_vehicle_id:v["id"],p_status:"approved",p_active:true})}>Aprobar vehículo</button><button className="sign-in" disabled={readOnly || busy} onClick={()=>void adminRpc("ober_review_driver_vehicle",{p_vehicle_id:v["id"],p_status:"rejected",p_active:false})}>Rechazar</button></div>
    </article>)}
    <h3>Solicitudes de recarga pendientes</h3>
    {topups.filter(t=>t["status"]==="pending").map(t=><article key={t["id"]} style={{ padding: 12, border: "1px solid #16a34a", background: "#14532d22", borderRadius: 10, marginTop: 8 }}>
       <b>{money(Number(t["amount_minor"]),t["currency_code"])}</b>
       <small style={{ display: "block" }}>Reporte recibido · Chofer: {t["driver_user_id"]} · {t["created_at"] ? new Date(t["created_at"]).toLocaleString("es-NI") : "—"}</small>
       {t["proof_path"] ? <button className="sign-in" onClick={()=>void openPrivateFile(t["proof_path"])}>Abrir comprobante de pago</button> : <p role="alert" style={{ color: "#fbbf24" }}>Solicitud sin comprobante adjunto. No se puede acreditar.</p>}
       <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="main-cta" disabled={readOnly || busy || !t["proof_path"]} onClick={()=>void reviewTopup(t["id"],true)}>Validar y acreditar saldo</button><button className="sign-in" disabled={readOnly || busy} onClick={()=>void reviewTopup(t["id"],false)}>Rechazar comprobante</button></div>
     </article>)}
    <h3>Choferes registrados · {drivers.length}</h3>
    {drivers.map(d=><article key={d["user_id"]} style={{ padding: 12, border: "1px solid #334155", borderRadius: 10, marginTop: 8 }}>
      <b>{d["user_id"]}</b><p style={{ margin: "4px 0" }}>Teléfono: {d["phone_number"] || "No registrado"} · Estado: {statusLabel(d["onboarding_status"])} · Disponibilidad: {statusLabel(d["availability_status"])}</p>
      {d["moderation_reason"] && <small>{d["moderation_reason"]}</small>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button className="main-cta" disabled={readOnly || busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"approved",p_reason:null})}>Aprobar chofer</button>
        <button className="sign-in" disabled={readOnly || busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"suspended",p_reason:"Suspendido por administración"})}>Banear / suspender</button>
        <button className="sign-in" disabled={readOnly || busy} onClick={()=>void adminRpc("ober_admin_set_driver_status",{p_driver_user_id:d["user_id"],p_status:"pending",p_reason:null})}>Reactivar revisión</button>
        <button className="sign-in" onClick={()=>setSelectedDriver(selectedDriver===d["user_id"]?"":d["user_id"])}>Ver documentos</button>
      </div>
      {selectedDriver===d["user_id"] && documents.filter(doc=>doc["driver_user_id"]===d["user_id"]).map(doc=><p key={doc["id"]} className="inline-notice">{statusLabel(doc["document_type"])} · {statusLabel(doc["status"])}<span style={{ display:"flex",gap:6,marginTop:5 }}><button className="sign-in" onClick={()=>void openPrivateFile(doc["storage_path"])}>Ver archivo</button><button className="sign-in" disabled={readOnly || busy} onClick={()=>void reviewDoc(doc["id"],"approved")}>Aprobar</button><button className="sign-in" disabled={readOnly || busy} onClick={()=>void reviewDoc(doc["id"],"rejected")}>Rechazar</button></span></p>)}
    </article>)}
    <h3>Programa de referidos · Nicaragua</h3>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:9,margin:"10px 0"}}>
      <article style={{padding:12,border:"1px solid #334155",borderRadius:10}}><small>Referidos registrados</small><h2>{referralRows.length}</h2></article>
      <article style={{padding:12,border:"1px solid #334155",borderRadius:10}}><small>Bonos acreditados</small><h2>{referralRows.filter(x=>x["reward_status"]==="paid").length}</h2></article>
      <article style={{padding:12,border:"1px solid #334155",borderRadius:10}}><small>Bonos pendientes</small><h2>{referralRows.filter(x=>x["reward_status"]==="pending").length}</h2></article>
      <article style={{padding:12,border:"1px solid #334155",borderRadius:10}}><small>Total acreditado</small><h2>C${(referralRows.filter(x=>x["reward_status"]==="paid").reduce((sum,x)=>sum+Number(x["reward_amount_minor"]||10000),0)/100).toLocaleString("es-NI")}</h2></article>
    </div>
    {referralRows.map(referral=><article key={referral["id"]} style={{padding:12,border:"1px solid #334155",borderRadius:10,marginTop:8}}>
      <b>Patrocinador: {String(referral["sponsor_user_id"]).slice(0,8)} · Conductor referido: {String(referral["referred_user_id"]).slice(0,8)}</b>
      <p style={{margin:"5px 0"}}>Viajes completados: {referral["completed_trips"]}/5 · Bono: C$100 · Estado: {referral["reward_status"]==="paid"?"Acreditado":Number(referral["completed_trips"])>=5?"Pendiente de acreditación":"En progreso"}</p>
      <small>{referral["rewarded_at"] ? "Acreditado: " + new Date(referral["rewarded_at"]).toLocaleString("es-NI") : "Registro: " + new Date(referral["created_at"]).toLocaleString("es-NI")}</small>
    </article>)}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;
}

const fieldStyle = { display: "block", width: "100%", boxSizing: "border-box" as const, padding: 10, margin: "6px 0 12px", borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" };
