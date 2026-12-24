import { OberChristmasExperience } from "../components/OberChristmasExperience";
import { AdminInspectionBanner } from "../components/AdminApplicationAccess";
import { currentAdminStatus, fetchIsSuperAdmin, fetchIsCorporateAdmin, type AdminStatus } from "../lib/roles";
import { OberCorporateWorkspace } from "../components/OberCorporateWorkspace";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { getCurrentSession, signInWithPassword, signOut, signUpWithPassword, supabaseConfig, type OberSession } from "../lib/auth";
import { DriverOperations } from "../components/DriverOperations";
import { enableOberPush } from "../lib/push";
import { statusLabel, toSpanishMessage } from "../lib/locale";
import { sendWelcomeEmail } from "../lib/email-templates/email.functions";
import { useDriverOfferEmails } from "../lib/email-events";
import { canDriverCancelRide } from "../lib/ride-cancel";
import { loadDriverDashboard, setDriverAvailability, updateDriverLocation, transitionRide, reviewRidePayment, getGoogleMapsNavigationUrl, getGoogleMapsNavigationUri, type DriverDashboard, type DriverRide, type OberServiceCode, actOnExternalDelivery, type ExternalDelivery } from "../lib/ride";

type DriverCountry = { code: string; name: string; default_currency_code: string | null };
type DriverCity = { id: string; country_code: string; name: string };

type DriverGpsState = "checking" | "ready" | "permission-needed" | "disabled" | "unavailable";

function driverGpsErrorMessage(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return "Permite el acceso a la ubicación de Ober desde los ajustes del navegador o del teléfono.";
  if (error.code === error.POSITION_UNAVAILABLE) return "La ubicación del teléfono está desactivada o no está disponible. Activa el GPS e inténtalo de nuevo.";
  if (error.code === error.TIMEOUT) return "El GPS está tardando demasiado. Activa la ubicación precisa y vuelve a intentarlo.";
  return "No se pudo obtener tu ubicación GPS. Comprueba los permisos y vuelve a intentarlo.";
}

function requestDriverGpsPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Este dispositivo o navegador no permite obtener la ubicación GPS."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 20000,
    });
  });
}

export const Route = createFileRoute("/chofer")({
  head: () => ({ meta: [
    { title: "Ober Conductores" },
    { name: "description", content: "Activa tu disponibilidad y recibe solicitudes de Ober." },
    { property: "og:title", content: "Ober Conductores" },
    { property: "og:description", content: "Aplicación de conductores Ober." },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Ober" },
    { property: "og:url", content: "https://oberr.app/chofer" },
    { property: "og:image", content: "https://oberr.app/ober-icon-512.png?v=20261218-driver-share" },
    { property: "og:image:secure_url", content: "https://oberr.app/ober-icon-512.png?v=20261218-driver-share" },
    { property: "og:image:type", content: "image/png" },
    { property: "og:image:width", content: "512" },
    { property: "og:image:height", content: "512" },
    { property: "og:image:alt", content: "Logo oficial de Ober: O verde" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: "Ober Conductores" },
    { name: "twitter:description", content: "Únete como conductor a Ober." },
    { name: "twitter:image", content: "https://oberr.app/ober-icon-512.png?v=20261218-driver-share" },
    { name: "twitter:image:alt", content: "Logo oficial de Ober: O verde" },
  ] }),
  component: DriverAppPage,
});

const services: { value: OberServiceCode; label: string }[] = [
  { value: "taxi", label: "Ober Taxi" },
  { value: "moto_taxi", label: "Ober Moto" },
  { value: "delivery", label: "Ober Entregas" },
  { value: "package", label: "Ober Envíos" },
];

function DriverAppPage() {
  const seenOfferIds = useRef<Set<string>>(new Set());
  const welcomeEmailAttemptedForUser = useRef<Set<string>>(new Set());
  const alarmAudioRef = useRef<AudioContext | null>(null);
  const [alarmAudioReady, setAlarmAudioReady] = useState(false);
  const lowWalletNotified = useRef(false);
  const autoArrivedDeliveryId = useRef<string | null>(null);
  const autoArrivedRideId = useRef<string | null>(null);
  const [session, setSession] = useState<OberSession | null>(null);
  const [roleStatus, setRoleStatus] = useState<AdminStatus>("none");
  const [checkedCredential, setCheckedCredential] = useState("");
  const adminStatus = currentAdminStatus(session, checkedCredential, roleStatus);
  const [corporateStatus, setCorporateStatus] = useState<"none" | "loading" | "corporate" | "error">("loading");
  const [corporateCheckedCredential, setCorporateCheckedCredential] = useState("");
  const corporateCredential = session ? session.user.id + ":" + session.access_token : "";
  const corporateRoleResolved = Boolean(session && corporateCheckedCredential === corporateCredential);
  const inspection = adminStatus === "admin";
  // Resolve both independent account roles in parallel so a normal driver
  // refresh does not wait for sequential permission requests.
  useEffect(() => {
    if (!session) {
      setRoleStatus("none");
      setCheckedCredential("");
      setCorporateStatus("none");
      setCorporateCheckedCredential("");
      return;
    }
    let active = true;
    const credential = session.user.id + ":" + session.access_token;
    setRoleStatus("loading");
    setCheckedCredential("");
    setCorporateStatus("loading");
    setCorporateCheckedCredential("");
    Promise.allSettled([fetchIsSuperAdmin(session), fetchIsCorporateAdmin(session)]).then(([adminResult, corporateResult]) => {
      if (!active) return;
      setCheckedCredential(credential);
      setRoleStatus(adminResult.status === "fulfilled" ? (adminResult.value ? "admin" : "none") : "error");
      setCorporateCheckedCredential(credential);
      setCorporateStatus(adminResult.status === "fulfilled" && adminResult.value
        ? "none"
        : corporateResult.status === "fulfilled"
          ? (corporateResult.value ? "corporate" : "none")
          : "error");
    });
    return () => { active = false; };
  }, [session?.user.id, session?.access_token]);

  const [sessionLoading, setSessionLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"register" | "login">("login");
  const [referralCode, setReferralCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [legalName, setLegalName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [cityId, setCityId] = useState("");
  const [serviceCode, setServiceCode] = useState<OberServiceCode>("taxi");
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehicleYear, setVehicleYear] = useState(String(new Date().getFullYear()));
  const [vehicleColor, setVehicleColor] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [vehicleFrontPhoto, setVehicleFrontPhoto] = useState<File | null>(null);
  const [vehicleSidePhoto, setVehicleSidePhoto] = useState<File | null>(null);
  const [driverLicensePhoto, setDriverLicensePhoto] = useState<File | null>(null);
  const [driverProfilePhoto, setDriverProfilePhoto] = useState<File | null>(null);
  const [requestedTaxiCategory, setRequestedTaxiCategory] = useState<"economico" | "estandar" | "comfort" | "xl" | "premium">("economico");
  const [signupPromotion, setSignupPromotion] = useState<{enabled:boolean;amount_minor:number;currency_code:string;banner_title:string;banner_body:string}|null>(null);
  const [countries, setCountries] = useState<DriverCountry[]>([]);
  const [cities, setCities] = useState<DriverCity[]>([]);
  const [marketLoading, setMarketLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [dashboard, setDashboard] = useState<DriverDashboard | null>(null);
  const offerAlarmKey = [...(dashboard?.available_rides.map((ride) => "ride:" + ride.id) ?? []), ...(dashboard?.available_deliveries.map((order) => "delivery:" + order.id) ?? [])].sort().join("|");
  useDriverOfferEmails(session, dashboard?.available_rides.map((ride) => ride.id) ?? []);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardLoadFailed, setDashboardLoadFailed] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<DriverGpsState>("checking");
  const [applicationSent, setApplicationSent] = useState(false);
  const [rideBusy, setRideBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const incoming = (new URLSearchParams(window.location.search).get("ref") || "").trim().toUpperCase();
    const stored = (window.localStorage.getItem("ober_driver_referral_code") || "").trim().toUpperCase();
    const candidate = /^[A-Z0-9]{10}$/.test(incoming) ? incoming : stored;
    if (/^[A-Z0-9]{10}$/.test(candidate)) {
      if (incoming) window.localStorage.setItem("ober_driver_referral_code", candidate);
      setReferralCode(candidate);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const { url, key } = supabaseConfig();
    fetch(`${url}/rest/v1/driver_signup_promotions?select=enabled,amount_minor,currency_code,banner_title,banner_body&country_code=eq.${countryCode}&enabled=eq.true`, { headers: { apikey: key } })
      .then(async response => { if (!response.ok) throw new Error("Promotion unavailable"); return response.json(); })
      .then(rows => { if (active) setSignupPromotion(rows?.[0] ?? null); })
      .catch(() => { if (active) setSignupPromotion(null); });
    return () => { active = false; };
  }, [countryCode]);

  useEffect(() => {
    let active = true;
    const { url, key } = supabaseConfig();
    Promise.all([
      fetch(`${url}/rest/v1/countries?select=code,name,default_currency_code&is_enabled=eq.true&order=name.asc`, { headers: { apikey: key } }),
      fetch(`${url}/rest/v1/cities?select=id,country_code,name&is_enabled=eq.true&order=name.asc`, { headers: { apikey: key } }),
    ]).then(async ([countryResponse, cityResponse]) => {
      if (!countryResponse.ok || !cityResponse.ok) throw new Error("No se pudieron cargar los mercados habilitados.");
      const [countryRows, cityRows] = await Promise.all([countryResponse.json(), cityResponse.json()]);
      if (!active) return;
      setCountries(countryRows as DriverCountry[]);
      setCities(cityRows as DriverCity[]);
      if (countryRows.some((country: DriverCountry) => country.code === "NI")) setCountryCode("NI");
      else if (countryRows[0]) setCountryCode(countryRows[0].code);
    }).catch((error) => { if (active) setNotice(toSpanishMessage(error, "No se pudieron cargar los países.")); })
      .finally(() => { if (active) setMarketLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const value = await getCurrentSession(false, undefined, true);
        if (active) {
          if (value) {
            // Restore this tab's last dashboard immediately after a hard refresh.
            // The live request below always revalidates it before relying on it.
            try {
              const cached = window.sessionStorage.getItem("ober_driver_dashboard_cache");
              if (cached) {
                const parsed = JSON.parse(cached) as { userId?: string; dashboard?: DriverDashboard };
                if (parsed.userId === value.user.id && parsed.dashboard && typeof parsed.dashboard === "object") {
                  setDashboard(parsed.dashboard);
                  setDashboardLoading(false);
                  setDashboardLoadFailed(false);
                }
              }
            } catch {
              try { window.sessionStorage.removeItem("ober_driver_dashboard_cache"); } catch { /* Ignore unavailable session storage. */ }
            }
          }
          setSession(value);
          if (value && !welcomeEmailAttemptedForUser.current.has(value.user.id)) {
            welcomeEmailAttemptedForUser.current.add(value.user.id);
            void sendWelcomeEmail({
              data: {
                accessToken: value.access_token,
                firstName: String(value.user.user_metadata?.display_name || value.user.user_metadata?.full_name || value.user.user_metadata?.name || ""),
              },
            }).catch((emailError) => console.error("Ober driver welcome email retry failed:", emailError));
          }
        }
      } catch {
        // A temporary connection problem must not clear the locally stored session.
      } finally {
        if (active) setSessionLoading(false);
      }
    };
    void sync();
    const onVisible = () => { if (document.visibilityState === "visible") void sync(); };
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const availableCities = cities.filter((city) => city.country_code === countryCode);
  const approvedVehicles = dashboard?.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved") ?? [];
  const online = dashboard?.profile?.availability_status === "available";
  const serviceInProgress = Boolean(dashboard?.active_ride || (dashboard?.active_delivery && dashboard.active_delivery.status !== "delivered"));
  const shouldKeepDriverAwake = online || serviceInProgress;
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  // Keep the driver's screen awake while available. Browsers may release the
  // lock when the tab is hidden, so it is requested again when Ober is visible.
  async function keepDriverScreenAwake() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    if (wakeLockRef.current && !wakeLockRef.current.released) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
      wakeLockRef.current.addEventListener("release", () => {
        wakeLockRef.current = null;
      }, { once: true });
    } catch (error) {
      // Unsupported devices, battery restrictions, or browser policy can deny it.
      console.info("Ober screen wake lock unavailable", error);
    }
  }

  function releaseDriverScreenWakeLock() {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock && !lock.released) void lock.release().catch(() => undefined);
  }

  useEffect(() => {
    if (!shouldKeepDriverAwake || inspection || !session) {
      releaseDriverScreenWakeLock();
      return;
    }
    void keepDriverScreenAwake();
    const resume = () => {
      if (document.visibilityState === "visible") void keepDriverScreenAwake();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      releaseDriverScreenWakeLock();
    };
  }, [shouldKeepDriverAwake, inspection, session?.user.id]);

  const driverDisplayName = dashboard?.driver_name?.trim() || String(session?.user.user_metadata?.display_name || session?.user.user_metadata?.full_name || session?.user.user_metadata?.name || "").trim() || "conductor";
  const walletBalance = Number(dashboard?.wallet_balance_minor ?? 0);
  const walletCurrency = dashboard?.wallet_currency_code ?? "NIO";
  const meetsWalletMinimum = walletCurrency !== "NIO" || walletBalance > 5000;
  const canGoOnline = Boolean(dashboard?.approved && approvedVehicles.length && walletBalance > 0 && meetsWalletMinimum);
  const status = dashboard?.profile?.onboarding_status;

  // Request location when an approved driver opens the app and keep a
  // visible, actionable status instead of silently failing.
  useEffect(() => {
    if (!session || !dashboard?.approved || inspection) return;
    let active = true;
    setGpsStatus("checking");
    void requestDriverGpsPosition().then(() => {
      if (active) setGpsStatus("ready");
    }).catch((error: unknown) => {
      if (!active) return;
      if (error && typeof error === "object" && "code" in error) {
        const geoError = error as GeolocationPositionError;
        setGpsStatus(geoError.code === geoError.PERMISSION_DENIED ? "permission-needed" : geoError.code === geoError.POSITION_UNAVAILABLE ? "disabled" : "unavailable");
        setNotice(driverGpsErrorMessage(geoError));
      } else {
        setGpsStatus("unavailable");
        setNotice(error instanceof Error ? error.message : "No se pudo obtener tu ubicación GPS.");
      }
    });
    return () => { active = false; };
  }, [session?.user.id, dashboard?.approved, inspection]);

  // Re-register push silently when this device already has notification
  // permission. Browsers do not allow an app to grant permission by itself.
  useEffect(() => {
    if (!session || !dashboard?.approved || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let active = true;
    void enableOberPush(session).catch((error) => {
      if (active) console.warn("Ober push auto-registration failed", error);
    });
    return () => { active = false; };
  }, [session?.user.id, session?.access_token, dashboard?.approved]);


  function publishDriverAssistantContext(field?: string) {
    const detail = {
      screen: "Formulario de registro de conductor",
      step: session ? (dashboard?.profile ? "Solicitud existente / expediente" : "Completar solicitud") : (authMode === "register" ? "Crear cuenta" : "Iniciar sesión"),
      ...(field ? { field } : {}),
    };
    window.dispatchEvent(new CustomEvent("ober-assistant-context", { detail }));
  }

  async function submitApplication(activeSession: OberSession) {
    if (legalName.trim().length < 2) throw new Error("Escribe tu nombre legal completo.");
    const normalizedPhone = phoneNumber.trim();
    if (!/^\+?[0-9\s().-]{7,20}$/.test(normalizedPhone) || normalizedPhone.replace(/\D/g, "").length < 7 || normalizedPhone.replace(/\D/g, "").length > 15) throw new Error("Escribe un número de teléfono válido con código de país.");
    if (!countryCode) throw new Error("Selecciona un país habilitado.");
    if (!vehicleMake.trim() || !vehicleModel.trim() || !vehicleColor.trim() || !vehiclePlate.trim()) throw new Error("Completa placa, marca, modelo y color del vehículo.");
    const parsedVehicleYear = Number(vehicleYear);
    if (!Number.isInteger(parsedVehicleYear) || parsedVehicleYear < 1900 || parsedVehicleYear > new Date().getFullYear() + 1) throw new Error("Escribe un año válido para el vehículo.");
    if (!driverLicensePhoto || !driverProfilePhoto || !vehicleFrontPhoto || !vehicleSidePhoto) throw new Error("Adjunta la foto de tu licencia, tu foto de perfil y las fotos frontal y lateral del vehículo.");
    for (const photo of [driverLicensePhoto, driverProfilePhoto, vehicleFrontPhoto, vehicleSidePhoto]) {
      if (!["image/jpeg","image/png","image/webp"].includes(photo.type) || photo.size <= 0 || photo.size > 12 * 1024 * 1024) throw new Error("Las fotos del vehículo deben ser JPG, PNG o WebP de hasta 12 MB.");
    }
    const { url, key } = supabaseConfig();
    const response = await fetch(`${url}/functions/v1/submit-driver-application`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${activeSession.access_token}` },
      body: JSON.stringify({ legal_name: legalName.trim(), phone_number: normalizedPhone, country_code: countryCode, city_id: cityId || null, service_code: serviceCode }),
    });
    const result = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok && !(response.status === 409 && /already have a driver application/i.test(result.error || ""))) {
      throw new Error(toSpanishMessage(result.error, "No se pudo enviar tu solicitud."));
    }
    // Register the vehicle and the two initial photos with the driver's private file.
    const vehicleLookup = await fetch(`${url}/rest/v1/driver_vehicles?select=id,verification_status&driver_user_id=eq.${activeSession.user.id}&order=created_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}` },
    });
    if (!vehicleLookup.ok) throw new Error("No se pudo verificar el vehículo registrado.");
    const existingVehicles = await vehicleLookup.json() as Array<{id:string;verification_status:string}>;
    let vehicleId = existingVehicles[0]?.id;
    const vehicleDetails = {
      service_code: serviceCode, vehicle_category: serviceCode === "taxi" ? requestedTaxiCategory : null,
      vehicle_type: serviceCode === "moto_taxi" ? "motorcycle" : "car",
      make: vehicleMake.trim(), model: vehicleModel.trim(), model_year: parsedVehicleYear,
      color: vehicleColor.trim(), registration_country: countryCode, registration_number: vehiclePlate.trim(),
    };
    if (!vehicleId) {
      const vehicleResponse = await fetch(`${url}/rest/v1/driver_vehicles`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}`, "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({
          driver_user_id: activeSession.user.id, ...vehicleDetails,
          verification_status: "pending", is_active: false,
        }),
      });
      const vehicleRows = await vehicleResponse.json().catch(() => []);
      if (!vehicleResponse.ok || !vehicleRows?.[0]?.id) throw new Error("No se pudo guardar el vehículo. Revisa sus datos e inténtalo nuevamente.");
      vehicleId = vehicleRows[0].id;
    } else if (existingVehicles[0]?.verification_status !== "approved") {
      const updateVehicle = await fetch(`${url}/rest/v1/driver_vehicles?id=eq.${vehicleId}`, {
        method: "PATCH",
        headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify(vehicleDetails),
      });
      if (!updateVehicle.ok) throw new Error("No se pudieron actualizar los datos del vehículo registrado.");
    }
    const documentLookup = await fetch(`${url}/rest/v1/driver_documents?select=document_type,status&driver_user_id=eq.${activeSession.user.id}&document_type=in.(vehicle_front,vehicle_side,driver_license,driver_profile_photo)`,  {
      headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}` },
    });
    const existingTypes = documentLookup.ok ? (await documentLookup.json() as Array<{document_type:string;status:string}>).filter(row => ["pending","approved"].includes(row.status)).map(row => row.document_type) : [];
    for (const [documentType, photo] of [["driver_license", driverLicensePhoto], ["driver_profile_photo", driverProfilePhoto], ["vehicle_front", vehicleFrontPhoto], ["vehicle_side", vehicleSidePhoto]] as const) {
      if (existingTypes.includes(documentType)) continue;
      const safeName = photo.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-80) || "foto.webp";
      const storagePath = `${activeSession.user.id}/${documentType}-${crypto.randomUUID()}-${safeName}`;
      const upload = await fetch(`${url}/storage/v1/object/ober-driver-private/${storagePath.split("/").map(encodeURIComponent).join("/")}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}`, "Content-Type": photo.type, "x-upsert": "false" },
        body: photo,
      });
      if (!upload.ok) throw new Error(`No se pudo cargar la foto ${documentType === "vehicle_front" ? "frontal" : "lateral"} del vehículo.`);
      const documentResponse = await fetch(`${url}/rest/v1/driver_documents`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${activeSession.access_token}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ driver_user_id: activeSession.user.id, vehicle_id: vehicleId, document_type: documentType, storage_path: storagePath, status: "pending" }),
      });
      if (!documentResponse.ok) throw new Error("La foto se cargó, pero no se pudo registrar en el expediente. Contacta a soporte antes de volver a subirla.");
    }
    window.localStorage.removeItem("ober_driver_referral_code");
    setReferralCode("");
    setApplicationSent(true);
    setNotice("Solicitud enviada con licencia, foto de perfil y datos del vehículo. Los demás documentos se completan dentro de las 48 horas posteriores a la aprobación inicial.");
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (authMode === "register") {
        if (legalName.trim().length < 2) throw new Error("Escribe tu nombre legal completo.");
        const normalizedPhone = phoneNumber.trim();
        if (!/^\+?[0-9\s().-]{7,20}$/.test(normalizedPhone) || normalizedPhone.replace(/\D/g, "").length < 7 || normalizedPhone.replace(/\D/g, "").length > 15) throw new Error("Escribe un número de teléfono válido con código de país.");
        const selectedCountry = countries.find((country) => country.code === countryCode);
        const defaultCurrency = selectedCountry?.default_currency_code;
        const result = await signUpWithPassword(email, password, {
          country_code: countryCode,
          ...(defaultCurrency ? { preferred_currency_code: defaultCurrency } : {}),
          locale: "es",
          ...(referralCode ? { referral_code: referralCode } : {}),
        });
        if (!result.session) {
          setAuthMode("login");
          setNotice("Cuenta creada. Inicia sesión para enviar tu solicitud.");
          return;
        }
        setDashboardLoading(true);
        setDashboardLoadFailed(false);
        setSession(result.session);
        try {
          await sendWelcomeEmail({
            data: {
              accessToken: result.session.access_token,
              firstName: legalName.trim(),
            },
          });
        } catch (emailError) {
          console.error("Ober driver welcome email failed:", emailError);
          setNotice("Tu cuenta fue creada y tu solicitud continúa. No pudimos enviar el correo de bienvenida en este momento.");
        }
        await submitApplication(result.session);
      } else {
        const next = await signInWithPassword(email, password);
        setDashboardLoading(true);
        setDashboardLoadFailed(false);
        setSession(next);
        setApplicationSent(false);
        // Retry the one-time welcome on an explicit driver sign-in. The
        // stable idempotency key prevents duplicate messages after signup.
        void sendWelcomeEmail({
          data: {
            accessToken: next.access_token,
            firstName: String(next.user.user_metadata?.display_name || next.user.user_metadata?.full_name || next.user.user_metadata?.name || email.split("@")[0]),
          },
        }).catch((emailError) => console.error("Ober driver welcome email sign-in retry failed:", emailError));
        setNotice("Sesión iniciada.");
      }
      setPassword("");
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudo completar el acceso."));
    } finally {
      setBusy(false);
    }
  }

  async function refreshDashboard() {
    if (!session || adminStatus === "admin") return;
    try {
      const result = await loadDriverDashboard(session);
      setDashboard(result);
      try { window.sessionStorage.setItem("ober_driver_dashboard_cache", JSON.stringify({ userId: session.user.id, dashboard: result })); } catch { /* Cache is optional; live dashboard remains authoritative. */ }
    } catch (error) {
      if (/sesión de conductor venció/i.test(error instanceof Error ? error.message : String(error))) {
        setSession(null);
        setDashboard(null);
        setDashboardLoadFailed(false);
        setNotice("Tu sesión expiró. Inicia sesión nuevamente para continuar.");
        return;
      }
      throw error;
    }
  }

  function unlockDriverAlarm() {
    const AudioContextConstructor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) return;
    try {
      const audio = alarmAudioRef.current ?? new AudioContextConstructor();
      alarmAudioRef.current = audio;
      void audio.resume().then(() => setAlarmAudioReady(audio.state === "running")).catch(() => setAlarmAudioReady(false));
    } catch { setAlarmAudioReady(false); }
  }

  async function activatePushNotifications() {
    if (!session || pushBusy) return;
    unlockDriverAlarm();
    setPushBusy(true);
    try {
      await enableOberPush(session);
      setNotice("✓ Notificaciones activadas. Este dispositivo recibirá las nuevas solicitudes de Ober.");
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudieron activar las notificaciones de Ober."));
    } finally {
      setPushBusy(false);
    }
  }

  useEffect(() => {
    // Load the driver dashboard while the independent admin-role check runs.
    // This removes the serial network wait when Android restores the app after Maps.
    // Never start the regular driver dashboard until the corporate role has
    // been resolved for this exact session. Corporate drivers must stay in
    // their corporate workspace and must not briefly mount the standard app.
    if (session && (!corporateRoleResolved || corporateStatus === "loading" || corporateStatus === "error" || corporateStatus === "corporate")) {
      setDashboardLoading(true);
      return;
    }
    if (!session || adminStatus === "admin") {
      setDashboard(null);
      setDashboardLoading(false);
      setDashboardLoadFailed(false);
      return;
    }
    let active = true;
    let requestInFlight = false;
    const refresh = async () => {
      if (requestInFlight || document.visibilityState !== "visible") return;
      requestInFlight = true;
      try {
        const result = await loadDriverDashboard(session);
        if (active) {
          setDashboard(result);
          setDashboardLoadFailed(false);
          try { window.sessionStorage.setItem("ober_driver_dashboard_cache", JSON.stringify({ userId: session.user.id, dashboard: result })); } catch { /* Cache is optional; live dashboard remains authoritative. */ }
        }
      } catch (error) {
        if (active) {
          // A dashboard refresh is background synchronization, never a reason
          // to sign the driver out or replace an already working driver screen.
          // Keep the last known dashboard visible and retry on the next poll.
          setDashboardLoadFailed(false);
          if (!dashboard) setDashboardLoading(true);
          setNotice(toSpanishMessage(error, "Conexión inestable. Ober conservará tu sesión y volverá a sincronizar automáticamente."));
        }
      } finally {
        requestInFlight = false;
      }
    };
    if (!dashboard) setDashboardLoading(true);
    void refresh().finally(() => { if (active) setDashboardLoading(false); });
    const onResume = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("online", onResume);
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("online", onResume);
    };
  }, [session?.user.id, session?.access_token, adminStatus, corporateRoleResolved, corporateStatus]);

  useEffect(() => {
    if (!dashboard?.approved) { lowWalletNotified.current = false; return; }
    const balance = Number(dashboard.wallet_balance_minor ?? 0);
    const currency = dashboard.wallet_currency_code ?? "NIO";
    if (currency !== "NIO" || balance > 5000) { lowWalletNotified.current = false; return; }
    if (lowWalletNotified.current) return;
    lowWalletNotified.current = true;
    const message = balance > 0
      ? "Tu saldo está llegando al mínimo de C$50. Recarga pronto para seguir recibiendo viajes."
      : "Tu saldo Ober se agotó. No puedes recibir nuevos viajes hasta que se apruebe una recarga.";
    setNotice(message);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try { new Notification("Aviso de saldo Ober", { body: message, tag: "ober-low-wallet" }); } catch { /* notifications are optional */ }
    }
  }, [dashboard?.approved, dashboard?.wallet_balance_minor, dashboard?.wallet_currency_code]);

  useEffect(() => {
    if (!dashboard?.approved) return;
    const incomingRides = dashboard.available_rides.filter((ride) => !seenOfferIds.current.has("ride:" + ride.id));
    const incomingDeliveries = dashboard.available_deliveries.filter((order) => !seenOfferIds.current.has("delivery:" + order.id));
    dashboard.available_rides.forEach((ride) => seenOfferIds.current.add("ride:" + ride.id));
    dashboard.available_deliveries.forEach((order) => seenOfferIds.current.add("delivery:" + order.id));
    if (!incomingRides.length && !incomingDeliveries.length) return;
    try { if ("vibrate" in navigator) navigator.vibrate([180, 90, 180, 90, 180]); } catch { /* optional */ }
    if (document.visibilityState !== "visible" && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const ride = incomingRides[0];
        const delivery = incomingDeliveries[0];
        const notification = delivery
          ? new Notification("Nueva entrega de Ober", { body: delivery.store_name + " · " + delivery.pickup_address, tag: "ober-delivery-offer-" + delivery.id, requireInteraction: true })
          : ride ? new Notification("Nueva solicitud de Ober", { body: ride.pickup_label + " → " + ride.destination_label, tag: "ober-driver-offer-" + ride.id, requireInteraction: true }) : null;
        if (notification) notification.onclick = () => { window.focus(); notification.close(); };
      } catch { /* browser notifications are optional */ }
    }
  }, [dashboard?.approved, offerAlarmKey]);

  // A new offer rings loudly and repeatedly until it is accepted/rejected or
  // the backend removes it from this driver's available offers. Audio is
  // unlocked by the driver's explicit tap (mobile autoplay policy).
  useEffect(() => {
    if (!dashboard?.approved || dashboard.active_ride || dashboard.active_delivery || !offerAlarmKey || !alarmAudioReady) return;
    const audio = alarmAudioRef.current;
    if (!audio || audio.state === "closed") return;
    let stopped = false;
    const ring = () => {
      if (stopped || document.visibilityState !== "visible" || audio.state !== "running") return;
      [0, 0.34, 0.68].forEach((offset, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = "square";
        oscillator.frequency.value = index === 1 ? 1046 : 784;
        gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.72, audio.currentTime + offset + 0.025);
        gain.gain.setValueAtTime(0.72, audio.currentTime + offset + 0.22);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.27);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(audio.currentTime + offset);
        oscillator.stop(audio.currentTime + offset + 0.28);
      });
      try { if ("vibrate" in navigator) navigator.vibrate([450, 120, 450, 120, 650]); } catch { /* optional */ }
    };
    const resumeWhenVisible = () => {
      if (document.visibilityState === "visible" && audio.state === "suspended") void audio.resume().then(ring).catch(() => undefined);
    };
    void audio.resume().then(() => { if (!stopped) ring(); }).catch(() => undefined);
    const timer = window.setInterval(ring, 1650);
    document.addEventListener("visibilitychange", resumeWhenVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resumeWhenVisible);
      try { if ("vibrate" in navigator) navigator.vibrate(0); } catch { /* optional */ }
    };
  }, [dashboard?.approved, dashboard?.active_ride?.id, dashboard?.active_delivery?.id, offerAlarmKey, alarmAudioReady]);
  useEffect(() => {
    if (!dashboard?.approved || dashboard.active_ride || dashboard.active_delivery || !offerAlarmKey) return;
    const AudioContextConstructor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) return;
    let audio: AudioContext;
    try { audio = new AudioContextConstructor(); } catch { return; }
    let stopped = false;
    const ring = () => {
      if (stopped || audio.state !== "running") return;
      [0, 0.24, 0.48].forEach((offset, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = index === 1 ? 1046 : 880;
        gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.19);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(audio.currentTime + offset);
        oscillator.stop(audio.currentTime + offset + 0.2);
      });
      try { if ("vibrate" in navigator) navigator.vibrate([180, 90, 180]); } catch { /* optional */ }
    };
    void audio.resume().then(() => { if (!stopped) ring(); }).catch(() => { /* browser may require prior audio permission */ });
    const timer = window.setInterval(ring, 1800);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      try { if (audio.state !== "closed") void audio.close(); } catch { /* optional */ }
      try { if ("vibrate" in navigator) navigator.vibrate(0); } catch { /* optional */ }
    };
  }, [dashboard?.approved, dashboard?.active_ride?.id, dashboard?.active_delivery?.id, offerAlarmKey]);

  useEffect(() => {
    // Once a delivery is assigned, stop idle GPS heartbeats. The driver is
    // navigating between fixed pickup/drop-off coordinates and must not be
    // blocked by the idle-location rate limiter.
    if (!session || adminStatus !== "none" || corporateStatus !== "none" || dashboard?.profile?.onboarding_status !== "approved" || dashboard?.active_delivery?.status === "delivered" || (!online && !dashboard?.active_delivery && !dashboard?.active_ride)) return;
    if (!navigator.geolocation) { setNotice("Este dispositivo no permite compartir la ubicación GPS."); return; }
    let active = true;
    let latestPosition: GeolocationPosition | null = null;
    let sending = false;
    let lastPublishedAt = 0;
    const publish = async (position: GeolocationPosition) => {
      if (!active || sending) return;
      // The location endpoint applies a 1.5s server-side rate limit. GPS
      // watchPosition can emit several fixes in quick succession on Android.
      if (Date.now() - lastPublishedAt < 5000) return;
      latestPosition = position;
      sending = true;
      lastPublishedAt = Date.now();
      try {
        await updateDriverLocation(session, {
          latitude: position.coords.latitude, longitude: position.coords.longitude,
          headingDegrees: position.coords.heading, speedMps: position.coords.speed,
        }, dashboard.active_ride?.id ?? null, dashboard.active_delivery?.id ?? null);
        // Automatically register arrival at the merchant using the live GPS.
        // The driver no longer has to press a separate "Ya llegué" button.
        const delivery = dashboard.active_delivery;
        if (delivery?.status === "accepted" && autoArrivedDeliveryId.current !== delivery.id) {
          const toRadians = (value: number) => value * Math.PI / 180;
          const dLat = toRadians(Number(delivery.pickup_latitude) - position.coords.latitude);
          const dLon = toRadians(Number(delivery.pickup_longitude) - position.coords.longitude);
          const lat1 = toRadians(position.coords.latitude);
          const lat2 = toRadians(Number(delivery.pickup_latitude));
          const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
          const distanceMeters = 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
          if (Number.isFinite(distanceMeters) && distanceMeters <= 120) {
            await actOnExternalDelivery({ session, orderId: delivery.id, action: "arrive" });
            autoArrivedDeliveryId.current = delivery.id;
            if (active) {
              setNotice("Llegaste al comercio. Ober registró tu llegada automáticamente. Cuando tengas el pedido contigo, pulsa «PEDIDO RECOGIDO» para abrir la navegación al cliente.");
              await refreshDashboard();
            }
          }
        }
        // For passenger rides, register pickup arrival from the same foreground
        // GPS stream used by the driver dashboard. Packages keep their existing
        // manual pickup flow; external deliveries use their own state machine.
        const ride = dashboard.active_ride;
        if (ride && ride.service_code !== "package" && ride.status === "accepted" && autoArrivedRideId.current !== ride.id) {
          const toRadians = (value: number) => value * Math.PI / 180;
          const dLat = toRadians(Number(ride.pickup_latitude) - position.coords.latitude);
          const dLon = toRadians(Number(ride.pickup_longitude) - position.coords.longitude);
          const lat1 = toRadians(position.coords.latitude);
          const lat2 = toRadians(Number(ride.pickup_latitude));
          const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
          const distanceMeters = 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
          if (Number.isFinite(distanceMeters) && distanceMeters <= 120) {
            await transitionRide({ session, rideId: ride.id, action: "arrive" });
            autoArrivedRideId.current = ride.id;
            if (active) {
              setDashboard(current => current?.active_ride?.id === ride.id
                ? { ...current, active_ride: { ...current.active_ride!, status: "driver_arriving" } }
                : current);
              setNotice("Llegaste al punto de recogida. Ober registró tu llegada automáticamente. Ya puedes iniciar el viaje.");
              await refreshDashboard();
            }
          }
        }
      } catch (error) {
        // GPS heartbeat errors must never overwrite the result of accepting
        // or progressing a delivery. A rate-limit response is self-recovering.
        const message = error instanceof Error ? error.message : String(error ?? "");
        if (active && !rideBusy && !/too frequently|429/i.test(message)) {
          setNotice(toSpanishMessage(error, "No se pudo actualizar tu ubicación GPS. Mantén Ober abierto y permite el GPS."));
        }
      } finally { sending = false; }
    };
    const onPosition = (position: GeolocationPosition) => { latestPosition = position; void publish(position); };
    const onPositionError = () => {
      if (active) setNotice("No se pudo obtener tu GPS en tiempo real. Activa la ubicación precisa y permite el acceso a Ober.");
    };
    let watchId: number | null = null;
    const startLocationWatch = () => {
      if (!active || document.visibilityState !== "visible" || watchId !== null) return;
      watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
        enableHighAccuracy: true, maximumAge: 0, timeout: 20000,
      });
    };
    const restartLocationWatch = () => {
      if (!active || document.visibilityState !== "visible") return;
      // Android may suspend a long-lived GPS watch while Google Maps is in
      // front. Recreate it on return instead of requiring an app restart.
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      startLocationWatch();
      requestFreshPosition();
    };
    // Force an initial GPS fix and a fresh heartbeat even when watchPosition
    // does not emit another event while the driver is stationary.
    const requestFreshPosition = () => {
      if (!active || document.visibilityState !== "visible") return;
      navigator.geolocation.getCurrentPosition(
        onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
      );
    };
    startLocationWatch();
    requestFreshPosition();
    const timer = window.setInterval(() => {
      if (!active || sending || document.visibilityState !== "visible") return;
      requestFreshPosition();
    }, 12000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") restartLocationWatch();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", restartLocationWatch);
    window.addEventListener("pageshow", restartLocationWatch);
    window.addEventListener("online", restartLocationWatch);
    return () => {
      active = false;
      window.clearInterval(timer);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", restartLocationWatch);
      window.removeEventListener("pageshow", restartLocationWatch);
      window.removeEventListener("online", restartLocationWatch);
    };
  }, [session?.user.id, dashboard?.profile?.onboarding_status, online, dashboard?.active_ride?.id, dashboard?.active_ride?.status, dashboard?.active_delivery?.id, dashboard?.active_delivery?.status, adminStatus, corporateStatus]);

  async function switchToUserApp() {
    if (adminStatus !== "none" || corporateStatus !== "none") return;
    if (!session || !dashboard?.approved) {
      window.location.assign("/?mode=usuario");
      return;
    }
    if (dashboard.active_ride) {
      setNotice("Completa o resuelve tu viaje activo antes de cambiar al modo usuario.");
      return;
    }
    setAvailabilityBusy(true);
    setNotice("");
    try {
      if (dashboard.profile?.availability_status === "available") {
        await setDriverAvailability(session, false);
      }
      window.location.assign("/?mode=usuario");
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudo desconectar tu cuenta de chofer."));
      setAvailabilityBusy(false);
    }
  }

  async function toggleAvailability() {
    if (!session || !dashboard?.approved) return;
    unlockDriverAlarm();
    // Invoke the browser API directly from the driver's tap, before awaits,
    // so Android Chrome can honor the user activation.
    if (!online) void keepDriverScreenAwake();
    setAvailabilityBusy(true);
    setNotice("");
    try {
      if (online) {
        releaseDriverScreenWakeLock();
        await setDriverAvailability(session, false);
        setNotice("Estás fuera de servicio. No recibirás nuevas solicitudes.");
      } else {
        if (!canGoOnline) throw new Error(approvedVehicles.length ? (toSpanishMessage(dashboard.wallet_message, "Necesitas saldo disponible para conectarte.")) : "Necesitas un vehículo aprobado para conectarte.");
        // Retry from the driver's explicit tap so Android can show the
        // permission prompt when it was not granted during app entry.
        setGpsStatus("checking");
        let position: GeolocationPosition;
        try {
          position = await requestDriverGpsPosition();
          setGpsStatus("ready");
        } catch (gpsError) {
          if (gpsError && typeof gpsError === "object" && "code" in gpsError) {
            const geolocationError = gpsError as GeolocationPositionError;
            setGpsStatus(geolocationError.code === geolocationError.PERMISSION_DENIED ? "permission-needed" : geolocationError.code === geolocationError.POSITION_UNAVAILABLE ? "disabled" : "unavailable");
            throw new Error(driverGpsErrorMessage(geolocationError));
          }
          setGpsStatus("unavailable");
          throw gpsError;
        }
        await setDriverAvailability(session, true, {
          latitude: position.coords.latitude, longitude: position.coords.longitude,
          headingDegrees: position.coords.heading, speedMps: position.coords.speed,
        });
        setNotice("Estás en servicio. Ober buscará solicitudes cercanas.");
      }
      await refreshDashboard();
    } catch (error) {
      if (!online) releaseDriverScreenWakeLock();
      setNotice(toSpanishMessage(error, "No se pudo cambiar tu disponibilidad."));
    } finally { setAvailabilityBusy(false); }
  }

  async function rideAction(ride: DriverRide, action: "accept" | "decline" | "arrive" | "start" | "complete" | "cancel") {
    if (!session || rideBusy) return;
    // Open a separate browsing context while the tap still has user activation.
    // Ober stays loaded in its original PWA tab when Android launches Maps.
    const shouldNavigate = action === "accept" || action === "start";
    const mapsWindow = shouldNavigate ? window.open("about:blank", "_blank") : null;
    setRideBusy(true);
    setNotice("");
    try {
      await transitionRide({
        session, rideId: ride.id, action,
        vehicleId: action === "accept" ? dashboard?.vehicles.find((vehicle) =>
          vehicle.service_code === ride.service_code && vehicle.is_active && vehicle.verification_status === "approved")?.id ?? null : null,
      });
      if (shouldNavigate) {
        const navigationRide = { ...ride, status: action === "start" ? "in_progress" : "accepted" };
        // Use Google's HTTPS universal directions link on every platform.
        // Android resolves it to the installed Maps app when available; the
        // custom google.navigation: scheme is unreliable when assigned to a
        // pre-opened blank window after the async ride confirmation.
        const mapsUrl = getGoogleMapsNavigationUrl(navigationRide);
        if (mapsWindow && !mapsWindow.closed) {
          mapsWindow.location.replace(mapsUrl);
        } else {
          setNotice("Ober conservó tu pantalla. Si Google Maps no se abrió, pulsa «Navegar» en el viaje activo.");
        }
        setDashboard(current => current ? {
          ...current,
          available_rides: current.available_rides.filter(item => item.id !== ride.id),
          active_ride: action === "accept" ? { ...ride, status: "accepted" } : current.active_ride?.id === ride.id
            ? { ...current.active_ride, status: "in_progress" }
            : current.active_ride,
        } : current);
        return;
      }
      // Reflect the confirmed transition immediately; refresh the full dashboard
      // in the background so the driver does not wait for a second round trip.
      setDashboard(current => {
        if (!current) return current;
        if (action === "decline") return { ...current, available_rides: current.available_rides.filter(item => item.id !== ride.id) };
        if (current.active_ride?.id !== ride.id) return current;
        if (action === "arrive") return { ...current, active_ride: { ...current.active_ride, status: "driver_arriving" } };
        if (action === "complete" || action === "cancel") return { ...current, active_ride: null };
        return current;
      });
      setNotice("Estado del servicio actualizado.");
      void refreshDashboard().catch(() => undefined);
    } catch (error) {
      if (mapsWindow && !mapsWindow.closed) mapsWindow.close();
      setNotice(toSpanishMessage(error, "No se pudo actualizar el viaje."));
    } finally { setRideBusy(false); }
  }

  function openExternalDeliveryNavigation(order: ExternalDelivery, leg: "pickup" | "dropoff", targetWindow: Window | null) {
    const latitude = Number(leg === "pickup" ? order.pickup_latitude : order.delivery_latitude);
    const longitude = Number(leg === "pickup" ? order.pickup_longitude : order.delivery_longitude);
    const address = leg === "pickup" ? order.pickup_address : order.delivery_address;
    const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude) &&
      latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
    const destination = hasCoordinates ? latitude + "," + longitude : address.trim();
    if (!destination) throw new Error("El pedido no contiene una dirección ni coordenadas GPS para navegar.");
    const mapsUrl = /Android/i.test(navigator.userAgent) && hasCoordinates
      ? "google.navigation:q=" + encodeURIComponent(destination) + "&mode=d"
      : "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(destination) + "&travelmode=driving&dir_action=navigate";
    if (targetWindow && !targetWindow.closed) targetWindow.location.replace(mapsUrl);
    else setNotice("Ober permanece abierto. Si Google Maps no se abrió, pulsa el botón de navegación de la entrega.");
  }

  async function externalDeliveryAction(order: ExternalDelivery, action: "accept" | "decline" | "arrive" | "picked_up" | "start_delivery" | "delivered" | "payment_received") {
    if (!session || rideBusy) return;
    const shouldNavigate = action === "accept" || action === "picked_up" || action === "start_delivery";
    const mapsWindow = shouldNavigate ? window.open("about:blank", "_blank") : null;
    setRideBusy(true);
    setNotice("");
    try {
      await actOnExternalDelivery({ session, orderId: order.id, action });
      if (action === "accept") {
        setNotice("Entrega aceptada. Abriendo Google Maps hacia el comercio…");
        openExternalDeliveryNavigation(order, "pickup", mapsWindow);
        setDashboard(current => current ? { ...current, available_deliveries: current.available_deliveries.filter(item => item.id !== order.id), active_delivery: { ...order, status: "accepted" } } : current);
        return;
      }
      if (action === "picked_up") {
        // Keep both server transitions authoritative, but preserve Ober in its
        // original tab while the separate Maps context opens the destination.
        await actOnExternalDelivery({ session, orderId: order.id, action: "start_delivery" });
        setNotice("Pedido recogido. Abriendo Google Maps hacia el cliente…");
        openExternalDeliveryNavigation(order, "dropoff", mapsWindow);
        setDashboard(current => current ? { ...current, active_delivery: { ...order, status: "in_transit" } } : current);
        return;
      }
      if (action === "start_delivery") {
        setNotice("Entrega iniciada. Abriendo Google Maps hacia el cliente…");
        openExternalDeliveryNavigation(order, "dropoff", mapsWindow);
        setDashboard(current => current ? { ...current, active_delivery: { ...order, status: "in_transit" } } : current);
        return;
      }
      if (action === "payment_received") {
        setDashboard(current => current ? { ...current, active_delivery: null } : current);
        setNotice("Pago recibido y confirmado. La entrega quedó cerrada; ya puedes continuar con tu jornada.");
        void refreshDashboard().catch(() => undefined);
        return;
      }
      setDashboard(current => {
        if (!current) return current;
        if (action === "decline") return { ...current, available_deliveries: current.available_deliveries.filter(item => item.id !== order.id) };
        if (action === "delivered") return { ...current, active_delivery: { ...order, status: "delivered", driver_payment_status: order.driver_payment_status || "due" }, available_deliveries: [] };
        if (action === "arrive" && current.active_delivery?.id === order.id) return { ...current, active_delivery: { ...current.active_delivery, status: "at_pickup" } };
        return current;
      });
      const messages: Record<string, string> = {
        decline: "Solicitud rechazada. Ober buscará al siguiente conductor disponible.",
        arrive: "Llegada al comercio registrada. Cuando tengas el pedido, marca «PEDIDO RECOGIDO».",
        delivered: "Entrega finalizada. La tarifa corresponde al pago directo del cliente al conductor.",
      };
      setNotice(messages[action] ?? "Estado de entrega actualizado.");
      void refreshDashboard().catch(() => undefined);
    } catch (error) {
      if (mapsWindow && !mapsWindow.closed) mapsWindow.close();
      setNotice(toSpanishMessage(error, "No se pudo actualizar la entrega."));
      void refreshDashboard().catch(() => undefined);
    } finally { setRideBusy(false); }
  }

  async function reviewPayment(ride: DriverRide, approve: boolean) {
    if (!session) return;
    setRideBusy(true);
    setNotice("");
    try {
      await reviewRidePayment({ session, rideId: ride.id, approve, ...(approve ? {} : { note: "Comprobante rechazado por el conductor" }) });
      await refreshDashboard();
      setNotice(approve ? "Comprobante aprobado. Pago registrado y viaje finalizado." : "Comprobante rechazado. El pasajero puede enviar uno nuevo.");
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudo revisar el comprobante."));
    } finally {
      setRideBusy(false);
    }
  }

  async function handleSignOut() {
    try { await signOut(); } finally {
      setSession(null); setDashboard(null); setApplicationSent(false); setMenuOpen(false);
      try { window.sessionStorage.removeItem("ober_driver_dashboard_cache"); } catch { /* Ignore unavailable session storage. */ }
      setNotice("Sesión cerrada correctamente.");
    }
  }

  const roleCheckPending = Boolean(session && (checkedCredential !== session.user.id + ":" + session.access_token || !corporateRoleResolved));
  if (session && adminStatus === "none" && corporateRoleResolved && corporateStatus === "corporate") {
    return <OberCorporateWorkspace session={session} />;
  }
  if (session && (roleCheckPending || adminStatus === "loading" || adminStatus === "error" || corporateStatus === "loading" || corporateStatus === "error")) {
    const failed = adminStatus === "error" || corporateStatus === "error";
    return <main className="ober-driver-app">
      <style>{driverStyles}</style>
      {!inspection && <OberChristmasExperience />}
      <section className="driver-refresh-splash" role={failed ? "alert" : "status"} aria-busy={!failed} aria-label={failed ? "No se pudo verificar la cuenta" : "Cargando Ober"}>
        <div className="driver-refresh-emblem">
          <span className="driver-refresh-glow"></span>
          <img src="/over-logo-dark.svg" alt="Ober" />
        </div>
        {failed && <div className="ober-permission-error">
          <p>No se pudieron verificar los permisos de esta cuenta. El acceso a la aplicación de chofer está bloqueado. Cierra sesión e inténtalo nuevamente.</p>
          <button type="button" onClick={() => void handleSignOut()}>Cerrar sesión</button>
        </div>}
      </section>
    </main>;
  }

  return (
    <main className="ober-driver-app">
      <style>{driverStyles}</style>
      {(sessionLoading && !dashboard) || (Boolean(session) && adminStatus !== "admin" && dashboardLoading && !dashboard && !dashboardLoadFailed) ? (
        <section className="driver-refresh-splash" aria-busy="true" aria-label="Cargando aplicación del conductor">
          <div className="driver-refresh-emblem"><span className="driver-refresh-glow"></span><img src="/over-logo-dark.svg" alt="Ober" /></div>
        </section>
      ) : <>
      <header className="driver-header">
        <a href="/" className="driver-brand" aria-label="Ober, inicio"><img className="OBER-brand-logo" src="/over-logo-dark.svg" alt="Ober" /><small>CHOFER</small></a>
        {session && <div className="driver-header-actions">
          {inspection ? <Link to="/" search={{ view: "rider" }} className="driver-user-app-link">APP DE USUARIO</Link> : <button type="button" className="driver-user-app-link" onClick={() => void switchToUserApp()} disabled={adminStatus !== "none" || availabilityBusy || rideBusy}>APP DE USUARIO</button>}
          <button className="driver-menu-trigger" type="button" aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>☰ Menú</button>
          <button className="driver-signout" type="button" onClick={() => void handleSignOut()}>Cerrar sesión</button>
        </div>}
      </header>


      {inspection ? <section className="driver-workspace">
        <AdminInspectionBanner application="chofer" />
        <h1>Aplicación de chofer</h1>
        <p>Revisas la interfaz existente con tu identidad administrativa, sin asumir una cuenta de conductor. No se consulta el despacho ni se reciben ofertas de viajes.</p>
        <DriverOperations mode="driver" session={session} readOnly />
      </section> : !session ? (
        <section className="driver-auth" id="registro">
          <div className="driver-auth-heading"><span className="driver-kicker">Ober Conductores</span>
            <h1>{authMode === "register" ? "Crea tu cuenta de conductor" : "Bienvenido de nuevo"}</h1>
            <p>{authMode === "register" ? "Regístrate para comenzar tu proceso de verificación." : "Inicia sesión para conectarte y recibir solicitudes."}</p>
          </div>
          {authMode === "register" && countryCode === "NI" && <aside className="driver-promo-banner"><strong>{signupPromotion?.banner_title || "¡Recibe C$300 de saldo promocional!"}</strong><p>{signupPromotion?.banner_body || "Cuando administración apruebe tu registro como chofer, recibirás C$300 una sola vez en tu back office para pagar comisiones. Al agotarse, deberás realizar una recarga para seguir operando."}</p></aside>}
          <form onSubmit={handleAuth} className="driver-form" onFocusCapture={(event) => { const label = (event.target as HTMLElement).closest("label")?.innerText?.trim(); publishDriverAssistantContext(label); }}>
            {authMode === "register" && <>
              <label>Nombre legal completo<input required minLength={2} maxLength={120} autoComplete="name" value={legalName} onChange={(event) => setLegalName(event.target.value)} /></label>
              <label>Número de teléfono<input required type="tel" inputMode="tel" autoComplete="tel" placeholder="+505 8888 8888" value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} /></label>
              <div className="driver-form-grid">
                <label>País<select required value={countryCode} onChange={(event) => { setCountryCode(event.target.value); setCityId(""); }} disabled={marketLoading || countries.length === 0}>{countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select></label>
                <label>Ciudad (opcional)<select value={cityId} onChange={(event) => setCityId(event.target.value)}><option value="">Selecciona tu ciudad</option>{availableCities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
              </div>
              <label>Servicio principal<select value={serviceCode} onChange={(event) => setServiceCode(event.target.value as OberServiceCode)}>{services.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              {serviceCode === "taxi" && <label>Categoría Taxi solicitada<select value={requestedTaxiCategory} onChange={(event) => setRequestedTaxiCategory(event.target.value as "economico" | "estandar" | "comfort" | "xl" | "premium")}><option value="economico">Económico</option><option value="estandar">Estándar</option><option value="comfort">Comfort</option><option value="xl">XL</option><option value="premium">Premium</option></select></label>}
              <label>Foto de licencia de conducir<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setDriverLicensePhoto(event.target.files?.[0] ?? null)} /></label>
              <label>Foto de perfil del chofer<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setDriverProfilePhoto(event.target.files?.[0] ?? null)} /></label>
              <div className="driver-form-grid">
                <label>Placa del vehículo<input required maxLength={32} value={vehiclePlate} onChange={(event) => setVehiclePlate(event.target.value)} /></label>
                <label>Marca<input required maxLength={80} value={vehicleMake} onChange={(event) => setVehicleMake(event.target.value)} /></label>
                <label>Modelo<input required maxLength={80} value={vehicleModel} onChange={(event) => setVehicleModel(event.target.value)} /></label>
                <label>Año<input required type="number" min="1900" max={new Date().getFullYear()+1} value={vehicleYear} onChange={(event) => setVehicleYear(event.target.value)} /></label>
                <label>Color<input required maxLength={40} value={vehicleColor} onChange={(event) => setVehicleColor(event.target.value)} /></label>
              </div>
              <label>Foto frontal del vehículo<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setVehicleFrontPhoto(event.target.files?.[0] ?? null)} /></label>
              <label>Foto lateral del vehículo<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setVehicleSidePhoto(event.target.files?.[0] ?? null)} /></label>
            </>}
            <label>Correo electrónico<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>Contraseña<input required type="password" minLength={6} autoComplete={authMode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            <button className="driver-primary" type="submit" disabled={busy || (authMode === "register" && (marketLoading || countries.length === 0))}>{busy ? "Procesando…" : authMode === "register" ? "Crear cuenta" : "Iniciar sesión"}</button>
          </form>
          <p className="driver-switch">{authMode === "register" ? "¿Ya tienes cuenta?" : "¿Aún no eres conductor?"} <button type="button" onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setNotice(""); }}>{authMode === "register" ? "Inicia sesión" : "Regístrate"}</button></p>
        </section>
      ) : (
        <section className="driver-workspace">

          {(!dashboard && (dashboardLoading || dashboardLoadFailed)) ? <div className="driver-quiet-loading" aria-busy="true" aria-label={dashboardLoadFailed ? "No se pudo sincronizar" : "Cargando"}>{dashboardLoadFailed && <button type="button" className="driver-primary" onClick={() => { setDashboardLoadFailed(false); setDashboardLoading(true); void refreshDashboard().catch((error) => { setDashboardLoadFailed(true); setNotice(toSpanishMessage(error, "No se pudo actualizar el estado del conductor.")); }).finally(() => setDashboardLoading(false)); }}>Reintentar</button>}</div> : <>
          <div className="driver-welcome"><div><span className="driver-kicker">CONDUCTOR Ober</span><h1>Hola, {driverDisplayName}</h1></div><span className="driver-sync">{dashboardLoading ? "Sincronizando…" : "Conectado"}</span></div>

          {dashboard && !dashboard.profile && !applicationSent && <div className="driver-approval">
            <h2>Completa tu solicitud</h2><p>Registra tus datos para que Ober pueda verificar tu cuenta.</p>
            {countryCode === "NI" && <aside className="driver-promo-banner"><strong>{signupPromotion?.banner_title || "¡Recibe C$300 de saldo promocional!"}</strong><p>{signupPromotion?.banner_body || "Cuando administración apruebe tu registro como chofer, recibirás C$300 una sola vez en tu back office para pagar comisiones. Al agotarse, deberás realizar una recarga para seguir operando."}</p></aside>}
            <form className="driver-form" onFocusCapture={(event) => { const label = (event.target as HTMLElement).closest("label")?.innerText?.trim(); publishDriverAssistantContext(label); }} onSubmit={async (event) => { event.preventDefault(); setBusy(true); try { await submitApplication(session); await refreshDashboard(); } catch (error) { setNotice(toSpanishMessage(error, "No se pudo enviar la solicitud.")); } finally { setBusy(false); } }}>
              <label>Nombre legal completo<input required minLength={2} value={legalName} onChange={(event) => setLegalName(event.target.value)} /></label>
              <label>Número de teléfono<input required type="tel" inputMode="tel" autoComplete="tel" placeholder="+505 8888 8888" value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} /></label>
              <label>País<select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>{countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select></label>
              <label>Ciudad<select value={cityId} onChange={(event) => setCityId(event.target.value)}><option value="">Selecciona tu ciudad</option>{availableCities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
              <label>Servicio principal<select value={serviceCode} onChange={(event) => setServiceCode(event.target.value as OberServiceCode)}>{services.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <div className="driver-form-grid">
                <label>Placa del vehículo<input required maxLength={32} value={vehiclePlate} onChange={(event) => setVehiclePlate(event.target.value)} /></label>
                <label>Marca<input required maxLength={80} value={vehicleMake} onChange={(event) => setVehicleMake(event.target.value)} /></label>
                <label>Modelo<input required maxLength={80} value={vehicleModel} onChange={(event) => setVehicleModel(event.target.value)} /></label>
                <label>Año<input required type="number" min="1900" max={new Date().getFullYear()+1} value={vehicleYear} onChange={(event) => setVehicleYear(event.target.value)} /></label>
                <label>Color<input required maxLength={40} value={vehicleColor} onChange={(event) => setVehicleColor(event.target.value)} /></label>
              </div>
              <label>Foto frontal del vehículo<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setVehicleFrontPhoto(event.target.files?.[0] ?? null)} /></label>
              <label>Foto lateral del vehículo<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setVehicleSidePhoto(event.target.files?.[0] ?? null)} /></label>
              <button className="driver-primary" disabled={busy || countries.length === 0}>{busy ? "Enviando…" : "Enviar solicitud"}</button>
            </form>
          </div>}

          {dashboard?.profile && !dashboard.approved && <div className="driver-approval">
            <span className="driver-kicker">VERIFICACIÓN</span><h2>{status === "rejected" ? "Solicitud rechazada" : status === "suspended" ? "Cuenta suspendida" : status === "approved" ? "Expediente en revisión" : "Cuenta en revisión"}</h2>
            <p>{status === "suspended" ? "Tu cuenta fue suspendida porque venció el plazo de 48 horas sin completar el expediente. Contacta a soporte de Ober para solicitar ayuda." : status === "approved" ? "La aprobación inicial está registrada. Estamos verificando el vehículo para habilitar tu panel." : "Tu solicitud está pendiente de aprobación administrativa."}</p>
            <span className="driver-pending-state">{statusLabel(status)}</span>
          </div>}

          {dashboard?.approved && <>
            {dashboard.profile?.completion_deadline_at && !dashboard.profile?.completion_completed_at && <div className="driver-notice" role="status">Completa los documentos restantes antes del {new Date(dashboard.profile.completion_deadline_at).toLocaleString("es-NI")}. El plazo de 48 horas comenzó cuando administración aprobó tu solicitud.</div>}
            <section className={online ? "driver-presence is-online" : "driver-presence is-offline"}>
              <div className="driver-presence-copy">
                <span className="driver-kicker">TU DISPONIBILIDAD</span>
                <h2>{online ? "ESTÁS EN SERVICIO" : "ESTÁS FUERA DE SERVICIO"}</h2>
                <p>{online ? "Estás disponible para recibir nuevas solicitudes de viaje." : "No recibirás solicitudes mientras estés fuera de línea."}</p>
              </div>
              <button type="button" className={online ? "driver-toggle active" : "driver-toggle inactive"}
                disabled={availabilityBusy || (!online && !canGoOnline)}
                onClick={() => void toggleAvailability()}>
                <span className="driver-toggle-dot"></span>
                {availabilityBusy ? "ACTUALIZANDO…" : online ? "DESACTIVAR" : "ACTIVAR"}
              </button>
              {!online && <small className="driver-block-reason" role="status">{gpsStatus === "ready" ? "GPS listo: Ober tiene acceso a tu ubicación." : gpsStatus === "checking" ? "Comprobando GPS y permisos de ubicación…" : gpsStatus === "permission-needed" ? "Permite la ubicación de Ober en los ajustes del teléfono para conectarte." : gpsStatus === "disabled" ? "Activa Ubicación/GPS en Android y vuelve a pulsar ACTIVAR." : "No se pudo comprobar el GPS. Revisa la ubicación del teléfono."}</small>}
              {((online && !dashboard.can_receive_rides) || (!online && !canGoOnline)) && <small className="driver-block-reason">{toSpanishMessage(dashboard.wallet_message, approvedVehicles.length ? "Necesitas saldo disponible y GPS actualizado para recibir solicitudes." : "Necesitas un vehículo aprobado para conectarte.")}</small>}
              {typeof Notification !== "undefined" && <button type="button" className="driver-secondary" style={{ marginTop: 10, width: "100%" }} disabled={pushBusy} onClick={() => void activatePushNotifications()}>{pushBusy ? "ACTIVANDO…" : "ACTIVAR NOTIFICACIONES Y SONIDO FUERTE"}</button>}
            </section>

            {dashboard.active_ride ? <article className="driver-ride-card active-trip">
              <span className="driver-kicker">SEGUIMIENTO DEL VIAJE</span>
              <div className={"driver-stage-banner ride-stage-"+dashboard.active_ride.status} role="status" aria-live="polite">
                <span className="driver-stage-eyebrow">ESTADO ACTUAL DEL VIAJE</span>
                <strong>{dashboard.active_ride.service_code === "package" ? (dashboard.active_ride.status === "accepted" ? "1. ENVÍO ACEPTADO" : dashboard.active_ride.status === "driver_arriving" ? "2. LLEGASTE AL PUNTO DE RECOGIDA" : "3. PAQUETE EN CAMINO AL DESTINATARIO") : dashboard.active_ride.status === "accepted" ? "1. VIAJE ACEPTADO" : dashboard.active_ride.status === "driver_arriving" ? "2. LLEGASTE AL PUNTO DE RECOGIDA" : "3. VIAJE EN CURSO"}</strong>
                <span>{dashboard.active_ride.service_code === "package" ? (dashboard.active_ride.status === "accepted" ? "Dirígete al punto donde el solicitante dejó el paquete." : dashboard.active_ride.status === "driver_arriving" ? "Confirma cuando tengas el paquete físicamente contigo." : "Lleva el paquete al destinatario y confirma la entrega.") : dashboard.active_ride.status === "accepted" ? "Dirígete al lugar donde espera el pasajero." : dashboard.active_ride.status === "driver_arriving" ? "Confirma cuando estés listo para iniciar el viaje." : "Lleva al pasajero hasta su destino. Al terminar, confirma el cierre."}</span>
              </div>
              <div className="driver-trip-steps" aria-label="Etapas del viaje">
                {(dashboard.active_ride.service_code === "package" ? ["Envío aceptado","Llegada a recogida","Paquete recogido","Entrega confirmada"] : ["Viaje aceptado","Llegada al pasajero","Viaje iniciado","Viaje finalizado"]).map((label,index)=>{
                  const current=dashboard.active_ride?.status==="accepted"?0:dashboard.active_ride?.status==="driver_arriving"?1:2;
                  return <div key={label} className={"driver-trip-step"+(index<current?" is-done":index===current?" is-current":"")}>
                    <span>{index<current?"✓":index+1}</span><b>{label}</b>
                  </div>;
                })}
              </div>
              {dashboard.active_ride.package_details?.destination_merchant && (dashboard.active_ride.package_details.destination_merchant.logo_url || dashboard.active_ride.package_details.destination_merchant.name) && <section className="driver-merchant-promo" aria-label="Publicidad del comercio afiliado" style={{ display: "flex", alignItems: "center", gap: 14, margin: "14px 0", padding: 14, borderRadius: 14, border: "2px solid rgba(183,245,44,.55)", background: "linear-gradient(135deg, rgba(183,245,44,.16), rgba(183,245,44,.04))", boxShadow: "0 6px 20px rgba(0,0,0,.14)" }}>
                {dashboard.active_ride.package_details.destination_merchant.logo_url && <img src={dashboard.active_ride.package_details.destination_merchant.logo_url} alt={"Logo de " + (dashboard.active_ride.package_details.destination_merchant.name || "comercio afiliado")} loading="eager" referrerPolicy="no-referrer" style={{ width: 76, height: 76, flex: "0 0 76px", objectFit: "contain", borderRadius: 12, background: "#fff", padding: 5 }} />}
                <div style={{ minWidth: 0 }}>
                  <span style={{ display: "block", marginBottom: 5, fontSize: 10, fontWeight: 950, letterSpacing: "1px", color: "var(--accent, #b7f52c)" }}>COMERCIO AFILIADO · PUBLICIDAD</span>
                  <strong style={{ display: "block", fontSize: 17, lineHeight: 1.25, overflowWrap: "anywhere" }}>{dashboard.active_ride.package_details.destination_merchant.name || "Comercio afiliado"}</strong>
                  <small style={{ display: "block", marginTop: 4, opacity: .82 }}>Este comercio acompaña tu servicio durante todo el viaje.</small>
                </div>
              </section>}
              <h2>{dashboard.active_ride.service_code === "moto_taxi" ? "Ober Moto" : dashboard.active_ride.service_code === "taxi" ? "Ober Taxi" : dashboard.active_ride.service_code === "delivery" ? "Ober Entregas" : "Ober Envíos"}</h2>
              <p><b>Recogida:</b> {dashboard.active_ride.pickup_label}</p><p><b>Destino:</b> {dashboard.active_ride.destination_label}</p>
               {dashboard.active_ride.service_code === "package" && dashboard.active_ride.package_details && <section className="driver-notice"><b>DETALLES DEL ENVÍO</b><p><b>Paquete:</b> {dashboard.active_ride.package_details.description}</p><p><b>Referencia de recogida:</b> {dashboard.active_ride.package_details.pickup_instructions || "Sin indicaciones adicionales"}</p><p><b>Referencia de entrega:</b> {dashboard.active_ride.package_details.delivery_instructions || "Sin indicaciones adicionales"}</p><p><b>Solicitó:</b> {dashboard.active_ride.package_details.caller_name || "No indicado"} · {dashboard.active_ride.package_details.caller_phone || "Sin teléfono"}</p><p><b>Recibe:</b> {dashboard.active_ride.package_details.recipient_name} · {dashboard.active_ride.package_details.recipient_phone}</p></section>}
              {dashboard.active_ride.payment_method !== "cash" && dashboard.active_ride.payment_method_details && <div className="driver-notice" style={{ margin: "12px 0" }}><b>Método elegido por el pasajero: {dashboard.active_ride.payment_method_details.name}</b>{dashboard.active_ride.payment_method_details.account_name && <p style={{ margin: "5px 0 0" }}>Titular: {dashboard.active_ride.payment_method_details.account_name}</p>}{dashboard.active_ride.payment_method_details.account_number && <p style={{ margin: "5px 0 0" }}>Cuenta: {dashboard.active_ride.payment_method_details.account_number}</p>}{dashboard.active_ride.payment_method_details.instructions && <p style={{ margin: "5px 0 0" }}>{dashboard.active_ride.payment_method_details.instructions}</p>}</div>}
              <div className="driver-actions">
                {["accepted", "driver_arriving", "in_progress"].includes(dashboard.active_ride.status) && <button className="driver-secondary" onClick={() => { try { const mapsUrl = getGoogleMapsNavigationUrl(dashboard.active_ride!); const destination = new URL(mapsUrl).searchParams.get("destination"); if (!destination) throw new Error("Destino no disponible"); const mapsWindow = window.open("about:blank", "_blank"); if (mapsWindow) mapsWindow.location.replace(mapsUrl); else setNotice("Ober sigue abierto. Permite las ventanas emergentes para abrir Google Maps sin cerrar la aplicación."); } catch { setNotice("No se pudo abrir Google Maps. Verifica que Google Maps esté instalado y vuelve a tocar Navegar."); } }}>{dashboard.active_ride.status === "in_progress" ? "Navegar al destino" : "Navegar a recogida"}</button>}
                {dashboard.active_ride.status === "accepted" && <button className="driver-action-arrive" onClick={() => void rideAction(dashboard.active_ride!, "arrive")} disabled={rideBusy}>{rideBusy ? "REGISTRANDO LLEGADA…" : dashboard.active_ride.service_code === "package" ? "2 · LLEGUÉ A RECOGER EL PAQUETE" : "2 · YA LLEGUÉ AL PUNTO DE RECOGIDA"}</button>}
                {dashboard.active_ride.status === "driver_arriving" && <button className="driver-action-start" onClick={() => void rideAction(dashboard.active_ride!, "start")} disabled={rideBusy}>{rideBusy ? "CONFIRMANDO RECOGIDA…" : dashboard.active_ride.service_code === "package" ? "3 · CONFIRMAR PAQUETE RECOGIDO" : "3 · INICIAR VIAJE CON EL PASAJERO"}</button>}
                {dashboard.active_ride.status === "in_progress" && dashboard.active_ride.payment_method === "cash" && <button className="driver-action-finish" onClick={() => void rideAction(dashboard.active_ride!, "complete")} disabled={rideBusy}>{rideBusy ? "CERRANDO SERVICIO…" : dashboard.active_ride.service_code === "package" ? "4 · CONFIRMAR PAQUETE ENTREGADO" : "4 · FINALIZAR VIAJE · CONFIRMAR EFECTIVO RECIBIDO"}</button>}
                {dashboard.active_ride.payment_method !== "cash" && <>
                  {dashboard.active_ride.payment_status === "pending_review" && dashboard.active_ride.payment_proof_path && <section className="driver-notice" aria-label="Comprobante de pago del pasajero" style={{ margin: "12px 0", padding: 14 }}>
                    <b style={{ display: "block", marginBottom: 10 }}>COMPROBANTE ENVIADO POR EL PASAJERO</b>
                    {dashboard.active_ride.payment_proof_url ? <>
                      {dashboard.active_ride.payment_proof_path.toLowerCase().endsWith(".pdf")
                        ? <iframe title="Comprobante de pago del pasajero" src={dashboard.active_ride.payment_proof_url} style={{ width: "100%", minHeight: 420, border: 0, borderRadius: 10, background: "#fff" }} />
                        : <a href={dashboard.active_ride.payment_proof_url} target="_blank" rel="noreferrer" style={{ display: "block" }}>
                            <img src={dashboard.active_ride.payment_proof_url} alt="Comprobante de pago enviado por el pasajero" loading="eager" style={{ display: "block", width: "100%", maxHeight: 420, objectFit: "contain", borderRadius: 10, background: "#fff" }} />
                          </a>}
                      <a href={dashboard.active_ride.payment_proof_url} target="_blank" rel="noreferrer" className="driver-secondary" style={{ display: "inline-flex", alignItems: "center", minHeight: 42, marginTop: 10, padding: "0 16px", borderRadius: 9, color: "#fff", textDecoration: "none", fontSize: 11, fontWeight: 850 }}>ABRIR COMPROBANTE COMPLETO</a>
                    </> : <p role="alert" style={{ margin: 0 }}>El comprobante fue recibido, pero no se pudo generar su enlace de visualización. {dashboard.active_ride.payment_proof_error || "Actualiza el panel o contacta soporte."}</p>}
                  </section>}
                  {dashboard.active_ride.payment_status === "pending_review" && <><button className="driver-action-finish" onClick={() => void reviewPayment(dashboard.active_ride!, true)} disabled={rideBusy}>{rideBusy ? "VALIDANDO PAGO…" : "APROBAR PAGO Y FINALIZAR VIAJE"}</button><button className="driver-action-danger" onClick={() => void reviewPayment(dashboard.active_ride!, false)} disabled={rideBusy}>RECHAZAR COMPROBANTE</button></>}
                  {dashboard.active_ride.payment_status === "rejected" && <p role="status">Comprobante rechazado. Esperando que el pasajero envíe uno nuevo.</p>}
                  {(!dashboard.active_ride.payment_status || dashboard.active_ride.payment_status === "unpaid") && <p role="status">Esperando el comprobante del pago bancario o financiero del pasajero. El viaje no se cerrará hasta que lo valides.</p>}
                </>}
                {canDriverCancelRide(dashboard.active_ride.status) && <button className="driver-action-danger driver-cancel-ride" onClick={() => void rideAction(dashboard.active_ride!, "cancel")} disabled={rideBusy}>{rideBusy ? "CANCELANDO VIAJE…" : "CANCELAR VIAJE"}</button>}
              </div>
            </article> : <section className="driver-rides">
              <div className="driver-rides-heading"><h2>Solicitudes de viaje</h2><span>{dashboard.available_rides.length} disponibles</span></div>
              {!dashboard.available_rides.length && <div className="driver-empty"><span>⌖</span><b>Esperando solicitudes</b><p>Cuando haya un viaje cercano, aparecerá aquí automáticamente.</p></div>}
              {dashboard.available_rides.map((ride) => <article className="driver-ride-card" key={ride.id}>
                <span className="driver-kicker">NUEVA SOLICITUD · {statusLabel(ride.service_code).toUpperCase()}</span>
                <div className="driver-passenger-identity" style={{ display: "flex", alignItems: "center", gap: 12, margin: "12px 0", padding: 12, borderRadius: 12, background: "var(--surface-secondary, rgba(128,128,128,.10))" }}>
                  {ride.customer_details?.profile_photo_url
                    ? <img src={ride.customer_details.profile_photo_url} alt={"Foto de " + (ride.customer_details.display_name || "usuario")} style={{ width: 52, height: 52, borderRadius: "50%", objectFit: "cover" }} />
                    : <div aria-label={ride.customer_details?.gender === "male" ? "Avatar masculino del pasajero" : ride.customer_details?.gender === "female" ? "Avatar femenino del pasajero" : "Avatar predeterminado del pasajero"} style={{ width: 52, height: 52, borderRadius: "50%", display: "grid", placeItems: "center", background: "rgba(128,128,128,.18)", fontSize: 25 }}>{ride.customer_details?.gender === "male" ? "👨" : ride.customer_details?.gender === "female" ? "👩" : "👤"}</div>}
                  <div><b>{ride.package_details?.corporate_dispatch ? (ride.package_details.caller_name || "Solicitante externo") : (ride.customer_details?.display_name || "Usuario de Ober")}</b><small style={{ display: "block", opacity: .72 }}>{ride.package_details?.corporate_dispatch ? "Solicitante externo · despacho corporativo" : "Pasajero"}</small></div>
                </div>
                {ride.estimated_fare_minor != null && <p><b>Tarifa:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: ride.currency_code || "NIO" }).format(ride.estimated_fare_minor / Math.pow(10, ride.currency_exponent ?? 2))}</p>}
                {ride.offer_distance_km != null && <p><b>A recogida:</b> {Number(ride.offer_distance_km).toFixed(1)} km</p>}
                {ride.offer_expires_at && <p><b>Responder antes de:</b> {new Date(ride.offer_expires_at).toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</p>}
                <p><b>Recogida:</b> {ride.pickup_label}</p>
                <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "10px 0", padding: 12, borderRadius: 12, border: ride.package_details?.destination_merchant?.logo_url ? "1px solid rgba(183,245,44,.35)" : "1px solid var(--border, rgba(128,128,128,.18))", background: ride.package_details?.destination_merchant?.logo_url ? "rgba(183,245,44,.08)" : "transparent" }}>
                  {ride.package_details?.destination_merchant?.logo_url && <img src={ride.package_details.destination_merchant.logo_url} alt={"Logo de " + (ride.package_details.destination_merchant.name || "comercio afiliado")} loading="lazy" referrerPolicy="no-referrer" style={{ width: 58, height: 58, flex: "0 0 58px", objectFit: "contain", borderRadius: 10, background: "#fff", padding: 4 }} />}
                  <div style={{ minWidth: 0 }}>
                    {ride.package_details?.destination_merchant?.logo_url && <small style={{ display: "block", fontSize: 10, fontWeight: 900, letterSpacing: ".7px", color: "var(--accent, #b7f52c)" }}>COMERCIO AFILIADO</small>}
                    <p style={{ margin: 0, overflowWrap: "anywhere" }}><b>Destino:</b> {ride.destination_label}</p>
                    {ride.package_details?.destination_merchant?.name && <small style={{ display: "block", marginTop: 3, opacity: .76 }}>{ride.package_details.destination_merchant.name}</small>}
                  </div>
                </div>
                 {ride.service_code === "package" && ride.package_details && <section className="driver-notice"><b>DETALLES DEL ENVÍO</b><p><b>Paquete:</b> {ride.package_details.description}</p><p><b>Referencia de recogida:</b> {ride.package_details.pickup_instructions || "Sin indicaciones adicionales"}</p><p><b>Referencia de entrega:</b> {ride.package_details.delivery_instructions || "Sin indicaciones adicionales"}</p><p><b>Solicitó:</b> {ride.package_details.caller_name || "No indicado"} · {ride.package_details.caller_phone || "Sin teléfono"}</p><p><b>Recibe:</b> {ride.package_details.recipient_name} · {ride.package_details.recipient_phone}</p></section>}
                <div className="driver-actions">
                  <button className="driver-action-accept" disabled={rideBusy || !approvedVehicles.some((vehicle) => vehicle.service_code === ride.service_code)} onClick={() => void rideAction(ride, "accept")}>{rideBusy ? "PROCESANDO SOLICITUD…" : ride.service_code === "package" ? "ACEPTAR ENVÍO" : "ACEPTAR NUEVO VIAJE"}</button>
                  <button className="driver-action-danger" disabled={rideBusy} onClick={() => void rideAction(ride, "decline")}>RECHAZAR</button>
                </div>
              </article>)}
            </section>}
            {dashboard.active_delivery && <article className="driver-ride-card active-trip">
              <span className="driver-kicker">SEGUIMIENTO DE LA ENTREGA</span>
              <div className={"driver-stage-banner delivery-stage-"+dashboard.active_delivery.status} role="status" aria-live="polite">
                <span className="driver-stage-eyebrow">ESTADO ACTUAL DEL PEDIDO</span>
                <strong>{dashboard.active_delivery.status==="accepted"?"1. ENTREGA ACEPTADA":dashboard.active_delivery.status==="at_pickup"?"2. LLEGASTE AL COMERCIO":dashboard.active_delivery.status==="picked_up"?"2. PEDIDO RECOGIDO":dashboard.active_delivery.status==="in_transit"?"3. PEDIDO EN CAMINO AL CLIENTE":dashboard.active_delivery.driver_payment_status==="disputed"?"4. ENTREGA REALIZADA · PAGO EN REVISIÓN":"4. ENTREGA REALIZADA · FALTA CERRAR EL PAGO"}</strong>
                <span>{dashboard.active_delivery.status==="accepted"?"Dirígete al comercio. La llegada se registra automáticamente por GPS.":dashboard.active_delivery.status==="at_pickup"?"Confirma únicamente cuando tengas el pedido contigo.":dashboard.active_delivery.status==="picked_up"?"Pedido recogido. La ruta al cliente se inicia automáticamente.":dashboard.active_delivery.status==="in_transit"?"Dirígete al cliente. Confirma la entrega cuando hayas entregado el pedido.":dashboard.active_delivery.driver_payment_status==="disputed"?"El pago está en revisión; contacta con soporte.": "Entrega realizada. Confirma el pago recibido para cerrar el servicio."}</span>
              </div>
              <div className="driver-trip-steps" aria-label="Etapas de la entrega">
                {["Aceptada","Llegada al comercio","Pedido recogido","Entregado","Cerrar entrega"].map((label,index)=>{
                  const current=dashboard.active_delivery?.status==="accepted"?0:dashboard.active_delivery?.status==="at_pickup"?1:["picked_up","in_transit"].includes(dashboard.active_delivery?.status||"")?2:4;
                  return <div key={label} className={"driver-trip-step"+(index<current?" is-done":index===current?" is-current":"")}><span>{index<current?"✓":index+1}</span><b>{label}</b></div>;
                })}
              </div>
              <h2>{dashboard.active_delivery.store_name}</h2>
              <p><b>Cliente:</b> {dashboard.active_delivery.customer_name}</p>
              <p><b>Recoger en:</b> {dashboard.active_delivery.pickup_address}</p>
              <p><b>Entregar en:</b> {dashboard.active_delivery.delivery_address}</p>
              <p><b>Tarifa total que paga el cliente:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: dashboard.active_delivery.currency_code || "NIO" }).format(dashboard.active_delivery.delivery_fee_minor / Math.pow(10, dashboard.active_delivery.currency_exponent ?? 2))}</p>{dashboard.active_delivery.driver_payout_minor != null && <p><b>Tu parte calculada:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: dashboard.active_delivery.currency_code || "NIO" }).format(dashboard.active_delivery.driver_payout_minor / Math.pow(10, dashboard.active_delivery.currency_exponent ?? 2))} · OBER: {new Intl.NumberFormat("es-NI", { style: "currency", currency: dashboard.active_delivery.currency_code || "NIO" }).format(Number(dashboard.active_delivery.platform_fee_minor || 0) / Math.pow(10, dashboard.active_delivery.currency_exponent ?? 2))}</p>}
              <p><b>El cliente te paga:</b> {dashboard.active_delivery.driver_payment_method === "cash" ? "En efectivo" : "Por transferencia bancaria"}. Este importe es únicamente la tarifa de entrega; los productos se pagan al comercio.</p>
              <div className="driver-actions">
                {dashboard.active_delivery.status !== "delivered" && <button className="driver-secondary" onClick={() => { const destination = ["picked_up", "in_transit"].includes(dashboard.active_delivery!.status || "") ? dashboard.active_delivery!.delivery_latitude + "," + dashboard.active_delivery!.delivery_longitude : dashboard.active_delivery!.pickup_latitude + "," + dashboard.active_delivery!.pickup_longitude; const mapsWindow = window.open("about:blank", "_blank"); if (mapsWindow) mapsWindow.location.replace("https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(destination) + "&travelmode=driving&dir_action=navigate"); else setNotice("Ober sigue abierto. Permite las ventanas emergentes para abrir Google Maps sin cerrar la aplicación."); }}>{["picked_up", "in_transit"].includes(dashboard.active_delivery.status || "") ? "Navegar al cliente" : "Navegar al comercio"}</button>}
                {dashboard.active_delivery.status === "accepted" && <p className="driver-notice" role="status">En ruta al comercio. Ober detectará tu llegada automáticamente por GPS.</p>}
                {dashboard.active_delivery.status === "at_pickup" && <button className="driver-action-picked" disabled={rideBusy} onClick={() => void externalDeliveryAction(dashboard.active_delivery!, "picked_up")}>{rideBusy ? "REGISTRANDO PEDIDO RECOGIDO…" : "2 · CONFIRMAR: YA TENGO EL PEDIDO"}</button>}
                {dashboard.active_delivery.status === "picked_up" && <p className="driver-notice" role="status">Ruta al cliente iniciada automáticamente. Google Maps está abriendo el destino.</p>}
                {dashboard.active_delivery.status === "in_transit" && <button className="driver-action-delivered" disabled={rideBusy} onClick={() => void externalDeliveryAction(dashboard.active_delivery!, "delivered")}>{rideBusy ? "REGISTRANDO ENTREGA…" : "3 · CONFIRMAR QUE ENTREGUÉ EL PEDIDO"}</button>}
                {dashboard.active_delivery.status === "delivered" && dashboard.active_delivery.driver_payment_status === "due" && <p className="driver-notice" role="status">Entrega realizada. Cuando recibas el pago del cliente, confirma aquí para cerrar la entrega.</p>}
                {dashboard.active_delivery.status === "delivered" && dashboard.active_delivery.driver_payment_status === "reported_paid" && <p className="driver-notice" role="status">El cliente reportó el pago. Verifica que recibiste el dinero antes de confirmar.</p>}
                {dashboard.active_delivery.status === "delivered" && ["due", "reported_paid"].includes(dashboard.active_delivery.driver_payment_status || "") && <button className="driver-action-finish" disabled={rideBusy} onClick={() => void externalDeliveryAction(dashboard.active_delivery!, "payment_received")}>{rideBusy ? "CERRANDO ENTREGA…" : "4 · CONFIRMAR PAGO Y FINALIZAR ENTREGA"}</button>}
                {dashboard.active_delivery.status === "delivered" && dashboard.active_delivery.driver_payment_status === "disputed" && <p className="driver-notice" role="status">El pago está en revisión. Contacta con soporte antes de cerrar la entrega.</p>}
              </div>
            </article>}
            {!!dashboard.available_deliveries.length && <section className="driver-rides">
              <div className="driver-rides-heading"><h2>Entregas de comercios</h2><span>{dashboard.available_deliveries.length} disponibles</span></div>
              {dashboard.available_deliveries.map((order) => <article className="driver-ride-card" key={order.id}>
                <span className="driver-kicker">NUEVA ENTREGA · WHATSShop / SOCIO</span>
                <h3>{order.store_name}</h3>
                <p><b>Recoger en:</b> {order.pickup_address}</p>
                <p><b>Entregar en:</b> {order.delivery_address}</p>
                <p><b>Distancia a recogida:</b> {Number(order.pickup_distance_km ?? 0).toFixed(1)} km</p>
                <p><b>Tarifa total al cliente:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: order.currency_code || "NIO" }).format(order.delivery_fee_minor / Math.pow(10, order.currency_exponent ?? 2))}</p>{order.driver_payout_minor != null && <p><b>Tu parte calculada:</b> {new Intl.NumberFormat("es-NI", { style: "currency", currency: order.currency_code || "NIO" }).format(order.driver_payout_minor / Math.pow(10, order.currency_exponent ?? 2))} · OBER: {new Intl.NumberFormat("es-NI", { style: "currency", currency: order.currency_code || "NIO" }).format(Number(order.platform_fee_minor || 0) / Math.pow(10, order.currency_exponent ?? 2))}</p>}
                <p><b>El cliente te paga:</b> {order.driver_payment_method === "cash" ? "En efectivo" : "Por transferencia bancaria"}. No cobres los productos: el cliente los paga directamente al comercio.</p>
                <div className="driver-actions">
                  <button type="button" className="driver-action-accept" disabled={rideBusy || Boolean(dashboard.active_ride) || Boolean(dashboard.active_delivery)} onClick={() => void externalDeliveryAction(order, "accept")}>{rideBusy ? "PROCESANDO SOLICITUD…" : "ACEPTAR NUEVA ENTREGA"}</button>
                  <button type="button" className="driver-action-danger" disabled={rideBusy} onClick={() => void externalDeliveryAction(order, "decline")} style={{ flex: "1 1 150px", minHeight: 54, padding: "14px 18px", borderRadius: 12, border: "2px solid #f87171", background: "linear-gradient(135deg,#dc2626,#ef4444)", color: "#fff", fontSize: 14, fontWeight: 950, letterSpacing: ".5px", boxShadow: "0 7px 20px #ef444433", cursor: "pointer" }}>✕ RECHAZAR</button>
                </div>
              </article>)}
            </section>}
          </>}

          {dashboard?.profile && !dashboard.approved && <DriverOperations mode="driver" session={session} />}
          {menuOpen && dashboard?.approved && <div className="driver-menu-panel">
            <div className="driver-menu-heading"><div><span className="driver-kicker">CUENTA Y CONFIGURACIÓN</span><h2>Menú del conductor</h2></div><button type="button" onClick={() => setMenuOpen(false)}>Cerrar ✕</button></div>
            <DriverOperations mode="driver" session={session}></DriverOperations>
          </div>}
          {notice && <p className="driver-notice" role="status">{notice}</p>}
          </>}
        </section>
      )}
      <footer className="driver-footer">© {new Date().getFullYear()} Ober · Conduce con seguridad.</footer>
      </>}
    </main>
  );
}

const driverStyles = `
.ober-driver-app{min-height:100vh;background:#0d1110;color:#f4f7f3;padding:0 clamp(14px,4vw,56px);font-family:Inter,"DM Sans",Arial,sans-serif}
.driver-user-app-link{display:inline-flex;align-items:center;justify-content:center;min-height:38px;padding:0 13px;border:1px solid #d9ff54;border-radius:9px;background:#d9ff54;color:#15180f;text-decoration:none;font-size:10px;font-weight:900;letter-spacing:.35px;white-space:nowrap}
.driver-header{height:70px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff18;gap:12px}
.driver-brand{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;font-weight:900;letter-spacing:-.5px;min-width:0}.driver-brand picture{display:block;width:112px;flex:0 1 112px}.driver-brand img{display:block;width:100%;height:auto;max-height:42px;object-fit:contain;object-position:center center;margin:0 auto}.driver-brand small{font-size:9px;letter-spacing:1.5px;color:#d9ff54;margin-left:3px;white-space:nowrap}
.driver-header-actions{display:flex;align-items:center;gap:8px}.driver-menu-trigger,.driver-signout{border:1px solid #ffffff24;background:#171e19;color:#edf2e9;border-radius:9px;padding:10px 13px;font-size:11px;font-weight:700}
.driver-workspace{width:min(100%,760px);margin:0 auto;padding:30px 0 50px}.driver-welcome{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:22px}.driver-welcome h1{font-size:clamp(21px,4vw,29px);margin:7px 0 0;letter-spacing:-.8px}.driver-kicker{font-size:9px;letter-spacing:1.7px;color:#d9ff54;font-weight:850}.driver-sync{font-size:10px;color:#a6b09f}
.driver-presence{position:relative;border-radius:20px;padding:clamp(20px,5vw,34px);margin:12px 0 24px;border:1px solid;display:grid;justify-items:center;text-align:center;gap:18px;transition:background .2s,border-color .2s}.driver-presence.is-online{background:linear-gradient(145deg,#12291c,#142019);border-color:#36c87980}.driver-presence.is-offline{background:linear-gradient(145deg,#2a1919,#1b1717);border-color:#e45b5b70}.driver-presence-copy h2{font-size:clamp(22px,5vw,32px);margin:9px 0 6px;letter-spacing:-1px}.is-online .driver-presence-copy h2{color:#69e69b}.is-offline .driver-presence-copy h2{color:#ff8585}.driver-presence-copy p{font-size:12px;color:#c0c9bd;margin:0;line-height:1.6}
.driver-toggle{width:min(100%,330px);min-height:70px;border:0;border-radius:16px;font-size:16px;font-weight:950;letter-spacing:1.1px;display:flex;align-items:center;justify-content:center;gap:12px;box-shadow:0 8px 26px #0005;transition:transform .15s,opacity .15s}.driver-toggle:active{transform:scale(.98)}.driver-toggle.active{background:#1dba69;color:#062413}.driver-toggle.inactive{background:#d84a4a;color:#fff}.driver-toggle:disabled{opacity:.5;cursor:not-allowed}.driver-toggle-dot{width:11px;height:11px;border-radius:50%;background:currentColor;box-shadow:0 0 0 5px #ffffff22}.driver-block-reason{color:#ffb6b6;font-size:11px}.driver-notification{border:0;background:transparent;color:#c8d7bd;text-decoration:underline;font-size:11px}
.driver-rides{margin:24px 0}.driver-rides-heading{display:flex;justify-content:space-between;align-items:center;gap:10px}.driver-rides-heading h2{font-size:18px;margin:0}.driver-rides-heading>span{font-size:10px;color:#d9ff54}.driver-empty{border:1px dashed #ffffff28;border-radius:16px;padding:30px 18px;text-align:center;margin-top:12px;color:#aab5a8}.driver-empty>span{font-size:30px;color:#d9ff54}.driver-empty b{display:block;color:#edf2e9;margin:8px 0}.driver-empty p{font-size:11px;margin:0}
.driver-ride-card{margin:12px 0;padding:18px;border-radius:14px;border:1px solid #ffffff1c;background:#171e19}.driver-ride-card h2{margin:8px 0}.driver-ride-card p{font-size:12px;color:#d1d9cd;line-height:1.55;margin:8px 0}.driver-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:15px}.driver-actions button{min-height:42px;padding:0 16px;border:0;border-radius:9px;background:#d9ff54;color:#15180f;font-size:11px;font-weight:850}.driver-actions button.driver-secondary{background:#303a32;color:#fff}.driver-actions button:disabled{opacity:.5}.driver-actions button.driver-action-primary{background:#d9ff54;color:#15180f;border:1px solid #b8e64a;box-shadow:0 4px 14px #0003}.driver-actions button.driver-action-danger{background:#d84a4a;color:#fff;border:1px solid #f07979;box-shadow:0 4px 14px #0003}.driver-actions button.driver-action-primary:active,.driver-actions button.driver-action-danger:active{transform:translateY(1px)}.driver-actions button:focus-visible{outline:3px solid #8dc9ff;outline-offset:3px}
.driver-approval{padding:20px;border:1px solid #ffffff20;background:#171e19;border-radius:15px;margin:20px 0}.driver-approval h2{margin:9px 0}.driver-approval p{color:#aeb9aa;font-size:12px;line-height:1.6}.driver-pending-state{display:inline-block;padding:7px 11px;border-radius:20px;background:#49371e;color:#ffd99b;font-size:10px}
.driver-promo-banner{padding:15px 16px;margin:16px 0;border:1px solid #d9ff5480;border-radius:13px;background:linear-gradient(135deg,#273719,#172218);color:#f3f8e9;box-shadow:0 8px 26px #0003}.driver-promo-banner strong{display:block;color:#e5ff83;font-size:15px;font-weight:900}.driver-promo-banner p{margin:7px 0 0;color:#e3ebd8;font-size:12px;line-height:1.6}.driver-auth{width:min(100%,560px);margin:48px auto;padding:clamp(18px,4vw,30px);border:1px solid #ffffff1c;background:#171e19;border-radius:18px}.driver-auth-heading h1{font-size:26px;margin:9px 0}.driver-auth-heading p{font-size:12px;color:#aeb9aa;line-height:1.6}.driver-form{display:grid;gap:13px;margin-top:18px}.driver-form label{display:grid;gap:7px;color:#dce4d7;font-size:11px}.driver-form input,.driver-form select{width:100%;box-sizing:border-box;min-height:44px;border:1px solid #46513b;border-radius:9px;background:#0c100b;color:#fff;padding:11px 12px;font:inherit;font-size:12px}.driver-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.driver-primary{min-height:46px;padding:0 17px;border:0;border-radius:10px;background:#d9ff54;color:#15180f;font-size:12px;font-weight:900}.driver-primary:disabled{opacity:.5}.driver-switch{font-size:11px;color:#aab0a3;margin:18px 0 0}.driver-switch button{border:0;background:none;color:#d9ff54;font-weight:800}.driver-loading{text-align:center;padding:100px 15px;color:#b9c4b4}.driver-quiet-loading{min-height:55vh;background:transparent;display:flex;align-items:center;justify-content:center}
.driver-refresh-splash{position:relative;isolation:isolate;display:grid;place-items:center;min-height:100svh;width:100%;margin:0 auto;background:radial-gradient(ellipse at 50% 48%,#1d281b 0%,#111711 42%,#0b100d 78%);overflow:hidden}
.driver-refresh-splash::before{content:"";position:absolute;width:min(72vw,360px);aspect-ratio:1;border:1px solid #d9ff5428;border-radius:50%;box-shadow:0 0 0 18px #d9ff5408,0 0 0 38px #d9ff5405,0 0 75px #d9ff5410}
.driver-refresh-emblem{position:relative;display:grid;place-items:center;justify-self:center;width:min(88vw,300px);min-height:0;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;backdrop-filter:none;margin:0 auto;overflow:visible}
.driver-refresh-emblem img{position:relative;z-index:1;display:block;width:100%;height:auto;max-height:220px;object-fit:contain;object-position:50% 50%;margin:0 auto;transform:translateX(11.5%);filter:drop-shadow(0 8px 22px #0008)}
.driver-refresh-glow{position:absolute;width:110px;height:110px;border-radius:50%;background:#d9ff5420;filter:blur(34px)}
html[data-theme="light"] .driver-refresh-splash{background:radial-gradient(ellipse at 50% 48%,#eef5e8 0%,#e4eddd 45%,#f7f9f5 82%)}
html[data-theme="light"] .driver-refresh-splash::before{border-color:#79a83b35;box-shadow:0 0 0 18px #79a83b0c,0 0 0 38px #79a83b08,0 0 75px #79a83b14}
html[data-theme="light"] .driver-refresh-emblem{background:linear-gradient(145deg,#ffffffed,#f3f7efed);border-color:#9bbd6b66;box-shadow:0 24px 80px #26391b18,0 0 42px #79a83b12}
html[data-theme="light"] .driver-refresh-emblem img{content:url("/over-logo-light.svg")}
.driver-notice{border:1px solid #d9ff5450;background:#d9ff540d;color:#e4edcf;padding:12px;border-radius:9px;font-size:11px;line-height:1.6}
.driver-menu-panel{margin:28px 0;padding:18px;border:1px solid #ffffff20;background:#141a16;border-radius:16px}.driver-menu-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.driver-menu-heading h2{font-size:19px;margin:6px 0 14px}.driver-menu-heading button{border:0;background:#29332b;color:#fff;padding:9px 12px;border-radius:8px;font-size:11px}
.driver-footer{border-top:1px solid #ffffff17;padding:20px 0 26px;text-align:center;color:#778174;font-size:10px}
@media(max-width:600px){.driver-header{height:auto;min-height:62px;padding:8px 0;flex-wrap:wrap}.driver-workspace{padding-top:22px}.driver-welcome{align-items:flex-start}.driver-form-grid{grid-template-columns:1fr}.driver-menu-panel{padding:13px}.driver-header-actions{gap:5px;flex-wrap:wrap;justify-content:flex-end}.driver-menu-trigger,.driver-signout,.driver-user-app-link{padding:9px 10px;font-size:10px}.driver-user-app-link{min-height:36px}}
.ober-driver-app{width:100%;max-width:100%;min-width:0;overflow-x:clip;overscroll-behavior-x:none}
.ober-driver-app *{box-sizing:border-box;min-width:0}
.driver-header,.driver-workspace,.driver-rides,.driver-ride-card,.driver-approval,.driver-menu-panel,.driver-auth{max-width:100%}
.driver-ride-card,.driver-approval,.driver-menu-panel{overflow-wrap:anywhere}
.driver-actions button,.driver-header-actions button{max-width:100%;white-space:normal}
@media(max-width:600px){
  .ober-driver-app{padding-left:max(12px,env(safe-area-inset-left));padding-right:max(12px,env(safe-area-inset-right))}
  .driver-header{gap:8px}
  .driver-brand{min-width:0}
  .driver-brand img{max-width:min(34vw,112px)}
  .driver-header-actions{min-width:0;flex-wrap:wrap;justify-content:flex-end}
  .driver-workspace{padding-bottom:28px}
  .driver-welcome{flex-wrap:wrap}
  .driver-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr))}
  .driver-actions button{width:100%;padding:10px}
}

/* Driver dashboard: explicit contrast fixes in dark and light themes. */
html[data-theme="dark"] .ober-driver-app :is(h1,h2,h3,h4,p,label,small,span,b,strong,em,li,dt,dd){color:#edf3e9!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-kicker,.driver-brand small,.driver-rides-heading>span,.driver-empty>span,.driver-switch button){color:#d9ff54!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-sync,.driver-footer,.driver-auth-heading p,.driver-approval p,.driver-ride-card p,.driver-presence-copy p,.driver-switch){color:#c5d0c0!important}
html[data-theme="dark"] .ober-driver-app .driver-presence.is-online .driver-presence-copy h2{color:#69e69b!important}
html[data-theme="dark"] .ober-driver-app .driver-presence.is-offline .driver-presence-copy h2{color:#ff9999!important}
html[data-theme="dark"] .ober-driver-app .driver-block-reason{color:#ffc0ba!important}
html[data-theme="dark"] .ober-driver-app .driver-pending-state{color:#ffe0a6!important}
html[data-theme="dark"] .ober-driver-app .driver-toggle.active{color:#062413!important}
html[data-theme="dark"] .ober-driver-app .driver-toggle.inactive{color:#fff!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-actions button:not(.driver-secondary),.driver-primary){color:#15180f!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-actions button.driver-secondary,.driver-menu-heading button,.driver-menu-panel button){color:#f3f7ef!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-user-app-link,.driver-menu-trigger,.driver-signout){color:#17200d!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-menu-trigger,.driver-signout){background:#d9ff54!important}
html[data-theme="dark"] .ober-driver-app .driver-notice{color:#f2f7e8!important}
html[data-theme="dark"] .ober-driver-app :is(.driver-ride-card,.driver-approval,.driver-auth,.driver-menu-panel){background:#171e19;border-color:#53634d}
html[data-theme="dark"] .ober-driver-app .driver-form :is(input,select){background:#0c100b!important;color:#f4f7f1!important;border-color:#66775d!important}
html[data-theme="dark"] .ober-driver-app .driver-form input::placeholder{color:#b7c2b1!important;opacity:1}
html[data-theme="light"] .ober-driver-app{background:#f7f9f5;color:#182016}
html[data-theme="light"] .ober-driver-app :is(h1,h2,h3,h4,p,label,small,span,b,strong,em,li,dt,dd){color:#202b1c!important}
html[data-theme="light"] .ober-driver-app :is(.driver-kicker,.driver-brand small,.driver-rides-heading>span,.driver-empty>span,.driver-switch button){color:#557b18!important}
html[data-theme="light"] .ober-driver-app :is(.driver-sync,.driver-footer,.driver-auth-heading p,.driver-approval p,.driver-ride-card p,.driver-presence-copy p,.driver-switch){color:#53604c!important}
html[data-theme="light"] .ober-driver-app .driver-presence.is-online{background:linear-gradient(145deg,#e4f5e9,#f4fbf5);border-color:#6fc58e}
html[data-theme="light"] .ober-driver-app .driver-presence.is-offline{background:linear-gradient(145deg,#fff0ef,#fff8f7);border-color:#e3a2a0}
html[data-theme="light"] .ober-driver-app .driver-presence.is-online .driver-presence-copy h2{color:#167542!important}
html[data-theme="light"] .ober-driver-app .driver-presence.is-offline .driver-presence-copy h2{color:#a52d2d!important}
html[data-theme="light"] .ober-driver-app .driver-block-reason{color:#9d332d!important}
html[data-theme="light"] .ober-driver-app .driver-pending-state{color:#704411!important}
html[data-theme="light"] .ober-driver-app .driver-toggle.active{color:#062413!important}
html[data-theme="light"] .ober-driver-app .driver-toggle.inactive{color:#fff!important}
html[data-theme="light"] .ober-driver-app :is(.driver-actions button:not(.driver-secondary),.driver-primary){color:#15180f!important}
html[data-theme="light"] .ober-driver-app :is(.driver-actions button.driver-secondary,.driver-menu-heading button,.driver-menu-panel button){color:#f3f7ef!important}
html[data-theme="light"] .ober-driver-app :is(.driver-user-app-link,.driver-menu-trigger,.driver-signout){color:#17200d!important}
html[data-theme="light"] .ober-driver-app :is(.driver-ride-card,.driver-approval,.driver-auth,.driver-menu-panel){background:#fff!important;border-color:#d5dfce!important}
html[data-theme="light"] .ober-driver-app .driver-form :is(input,select){background:#f8faf6!important;color:#172015!important;border-color:#b9c8ae!important}
html[data-theme="light"] .ober-driver-app .driver-form input::placeholder{color:#6c7865!important;opacity:1}
html[data-theme="light"] .ober-driver-app .driver-notice{background:#f1f8e7;color:#34451e!important;border-color:#a8c978}
.ober-permission-error{padding:10px 12px;border:1px solid #d47b71;border-radius:9px;background:#8b2f281f;color:#ffd7d1!important;font-size:12px;line-height:1.5}
html[data-theme="light"] .ober-permission-error{background:#fff0ed;color:#8a2922!important;border-color:#d88d84}
html[data-theme="dark"] .ober-driver-app .driver-actions button.driver-action-danger,
html[data-theme="light"] .ober-driver-app .driver-actions button.driver-action-danger{background:#c93636!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#f07878!important}
html[data-theme="dark"] .ober-driver-app .driver-actions button.driver-action-primary,
html[data-theme="light"] .ober-driver-app .driver-actions button.driver-action-primary{background:#d9ff54!important;color:#15180f!important;-webkit-text-fill-color:#15180f!important;border-color:#b8e64a!important}


/* Clear, touch-friendly conductor section navigation */
.driver-section-nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:12px 0 18px;margin:4px 0 18px;border-bottom:1px solid #ffffff18}
.driver-section-tab{position:relative;display:flex;min-width:0;min-height:94px;flex-direction:column;align-items:flex-start;justify-content:center;gap:7px;padding:13px 12px;border:1px solid #354638;border-radius:14px;background:linear-gradient(145deg,#19251c,#111a14);color:#edf5e8!important;text-align:left;white-space:normal;cursor:pointer;box-shadow:0 4px 12px #0002;transition:transform .15s,border-color .15s,background .15s}
.driver-section-tab:active{transform:scale(.98)}
.driver-section-tab:focus-visible{outline:3px solid #9bdcff;outline-offset:3px}
.driver-section-tab.is-active{border:2px solid #b7ed43;background:linear-gradient(145deg,#2a401b,#1c2d16);color:#f5ffd9!important;box-shadow:0 7px 18px #9bdc3420}
.driver-section-tab-icon{display:grid;place-items:center;width:31px;height:31px;border-radius:9px;background:#ffffff12;color:#d9ff54;font-size:22px;line-height:1;font-weight:900}
.driver-section-tab-label{font-size:14px;line-height:1.25;font-weight:850;overflow-wrap:anywhere}
.driver-section-tab-indicator{font-size:10px;line-height:1;color:#d9ff54;font-weight:800;letter-spacing:.2px}
@media(min-width:760px){.driver-section-nav{grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.driver-section-tab{min-height:100px;padding:14px}}
@media(max-width:600px){.driver-section-nav{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;padding:10px 0 16px}.driver-section-tab{min-height:88px;padding:12px 11px;border-radius:12px}.driver-section-tab-label{font-size:14px}}
html[data-theme="light"] .ober-driver-app .driver-section-tab{background:linear-gradient(145deg,#fff,#f2f7ed);border-color:#cbd8c3;color:#263522!important}
html[data-theme="light"] .ober-driver-app .driver-section-tab.is-active{background:linear-gradient(145deg,#eaffc5,#dff3b9);border-color:#78a82d;color:#233414!important}
html[data-theme="light"] .ober-driver-app .driver-section-tab-icon{background:#e7f2d8;color:#527b1e}
html[data-theme="light"] .ober-driver-app .driver-section-tab-indicator{color:#527b1e}

/* High-contrast, sequential driver trip actions */
.ober-driver-app .driver-stage-banner{display:grid;gap:7px;margin:12px 0;padding:16px;border:2px solid #4b83cf;border-left-width:8px;border-radius:13px;background:#122b49;color:#fff;box-shadow:0 5px 16px #0003}
.ober-driver-app .driver-stage-banner strong{font-size:19px;line-height:1.3;font-weight:950;color:#fff!important}
.ober-driver-app .driver-stage-banner>span:last-child{font-size:15px;line-height:1.5;color:#f0f6ff!important}
.ober-driver-app .driver-stage-eyebrow{font-size:11px;font-weight:900;letter-spacing:.9px;color:#b9d8ff!important}
.ober-driver-app .ride-stage-accepted{background:#173c2a;border-color:#35c779}
.ober-driver-app .ride-stage-driver_arriving{background:#17345b;border-color:#55a5ff}
.ober-driver-app .ride-stage-in_progress{background:#3a2862;border-color:#b18aff}
.ober-driver-app .delivery-stage-accepted{background:#173c2a;border-color:#35c779}
.ober-driver-app .delivery-stage-at_pickup{background:#17345b;border-color:#55a5ff}
.ober-driver-app .delivery-stage-picked_up,.ober-driver-app .delivery-stage-in_transit{background:#3a2862;border-color:#b18aff}
.ober-driver-app .delivery-stage-delivered{background:#174735;border-color:#42d69a}
.ober-driver-app .driver-trip-steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0 18px}
.ober-driver-app .driver-trip-step{display:flex;align-items:center;gap:9px;min-height:48px;padding:8px 10px;border:1px solid #687568;border-radius:10px;background:#222b25;color:#e7eee4}
.ober-driver-app .driver-trip-step>span{display:grid;place-items:center;flex:0 0 29px;width:29px;height:29px;border-radius:50%;background:#59645a;color:#fff;font-size:14px;font-weight:950}
.ober-driver-app .driver-trip-step b{font-size:12px;line-height:1.3;color:inherit}
.ober-driver-app .driver-trip-step.is-done{border-color:#36bd78;background:#123c29;color:#e7ffef}
.ober-driver-app .driver-trip-step.is-done>span{background:#20a45e;color:#fff}
.ober-driver-app .driver-trip-step.is-current{border:2px solid #ffcf55;background:#493713;color:#fff}
.ober-driver-app .driver-trip-step.is-current>span{background:#ffcf55;color:#241800}
.ober-driver-app .driver-actions button:is(.driver-action-accept,.driver-action-arrive,.driver-action-start,.driver-action-picked,.driver-action-delivered,.driver-action-finish){display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:68px;padding:14px 16px;border:2px solid transparent;border-radius:13px;font-size:16px;line-height:1.3;font-weight:950;letter-spacing:.25px;text-align:center;white-space:normal;box-shadow:0 5px 15px #0003;cursor:pointer}
.ober-driver-app .driver-actions button.driver-action-accept{background:#087b45!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#48df91!important}
.ober-driver-app .driver-actions button.driver-action-arrive{background:#1458a6!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#83bdff!important}
.ober-driver-app .driver-actions button.driver-action-start{background:#6532a8!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#c39aff!important}
.ober-driver-app .driver-actions button.driver-action-picked{background:#1458a6!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#83bdff!important}
.ober-driver-app .driver-actions button.driver-action-delivered{background:#9a4b08!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#ffd08a!important}
.ober-driver-app .driver-actions button.driver-action-finish{background:#087047!important;color:#fff!important;-webkit-text-fill-color:#fff!important;border-color:#55dfa0!important}
.ober-driver-app .driver-actions button.driver-action-danger{min-height:54px;font-size:14px;font-weight:900}
.ober-driver-app .driver-actions button:is(.driver-action-accept,.driver-action-arrive,.driver-action-start,.driver-action-picked,.driver-action-delivered,.driver-action-finish):disabled{opacity:.58;filter:saturate(.55);cursor:wait;box-shadow:none}
.ober-driver-app .driver-actions button:is(.driver-action-accept,.driver-action-arrive,.driver-action-start,.driver-action-picked,.driver-action-delivered,.driver-action-finish):focus-visible{outline:4px solid #fff;outline-offset:3px}
@media(max-width:600px){.ober-driver-app .driver-stage-banner{padding:14px}.ober-driver-app .driver-stage-banner strong{font-size:18px}.ober-driver-app .driver-stage-banner>span:last-child{font-size:14px}.ober-driver-app .driver-trip-step{min-height:54px;padding:8px}.ober-driver-app .driver-trip-step b{font-size:11px}.ober-driver-app .driver-actions button:is(.driver-action-accept,.driver-action-arrive,.driver-action-start,.driver-action-picked,.driver-action-delivered,.driver-action-finish){min-height:74px;font-size:16px}}
html[data-theme="light"] .ober-driver-app .driver-trip-step{background:#f0f3ed;border-color:#c5d0c0;color:#263326}
html[data-theme="light"] .ober-driver-app .driver-trip-step.is-done{background:#e2f8eb;border-color:#36a96a;color:#174a2c}
html[data-theme="light"] .ober-driver-app .driver-trip-step.is-current{background:#fff0c7;border-color:#c58b12;color:#382700}

`;
