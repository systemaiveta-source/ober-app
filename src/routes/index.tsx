import { OberChristmasExperience } from "../components/OberChristmasExperience";
import { AdminInspectionBanner } from "../components/AdminApplicationAccess";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { fetchIsSuperAdmin, fetchCountryAdminScopes, fetchIsCorporateAdmin, resolveView, currentAdminStatus, isAdminInspection, type AdminStatus } from "../lib/roles";
import { OberCorporateWorkspace } from "../components/OberCorporateWorkspace";
import { getCurrentSession, signInWithPassword, signOut, signUpWithPassword, supabaseConfig, type OberSession } from "../lib/auth";
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { LiveMap, type MapLocation } from "../components/LiveMap";
import { PassengerPermissionOnboarding } from "../components/PassengerPermissionOnboarding";
import { PassengerProfileEditor } from "../components/PassengerProfileEditor";
import { getPreferredLocale, statusLabel, toSpanishMessage } from "../lib/locale";
import { sendWelcomeEmail } from "../lib/email-templates/email.functions";
import { useDriverOfferEmails, useRideStatusEmails } from "../lib/email-events";
import { canCustomerCancelRide, canDriverCancelRide, withoutCancelledRide } from "../lib/ride-cancel";
import { OberAdminDashboard } from "../components/OberAdminDashboard";
import { DriverOperations } from "../components/DriverOperations";
import { AddressSearch, type SelectedLocation } from "../components/AddressSearch";
import { normalizePlaceName, resolveCityId } from "../lib/fare-scope";
import { fareChangeAffectsQuote, subscribeFareRateChanges } from "../lib/fare-rate-events";
import { createRideFromQuote, changeRidePaymentMethod, retryRideWithCash, uploadRidePaymentProof, submitRidePaymentProof, loadMarketCatalog, loadMarketContext, loadDriverDashboard, loadCustomerActiveRide, loadPendingDriverRating, submitDriverRating, type PendingDriverRating, loadAdminFareRates, saveAdminFareRate, requestFareQuote, transitionRide, getGoogleMapsNavigationUrl, getGoogleMapsNavigationUri, loadAdminMarketSettings, saveAdminMarketSettings, createAdminFareRate, setDriverCurrency, setDriverAvailability, updateDriverLocation, loadOnlineDrivers, type AdminFareRate, type DriverDashboard, type FareQuote, type MarketCatalog, type MarketContext, type AdminMarketSettings, type OberServiceCode, type TaxiVehicleCategory } from "../lib/ride";

type Service = "taxi" | "moto" | "delivery" | "parcel";
type View = "rider" | "driver" | "admin";

const fareFieldLabels: { key: "base_fare_minor" | "booking_fee_minor" | "per_kilometer_minor" | "per_minute_minor" | "minimum_fare_minor" | "rounding_increment_minor"; label: string }[] = [
  { key: "base_fare_minor", label: "Base" },
  { key: "booking_fee_minor", label: "Cargo por reserva" },
  { key: "per_kilometer_minor", label: "Por kilómetro" },
  { key: "per_minute_minor", label: "Por minuto" },
  { key: "minimum_fare_minor", label: "Mínimo del viaje" },
  { key: "rounding_increment_minor", label: "Redondeo" },
];

const serviceItems: { id: Service; name: string; subtitle: string; icon: string; badge: string }[] = [
  { id: "taxi", name: "Ober Taxi", subtitle: "Viajes en automóvil", icon: "car", badge: "Todos los días" },
  { id: "moto", name: "Ober Moto", subtitle: "Viajes en motocicleta", icon: "bike", badge: "Trayectos rápidos" },
  { id: "delivery", name: "Ober Eats", subtitle: "Tiendas registradas en WhatsShop", icon: "store", badge: "Compra en WhatsShop" },
  { id: "parcel", name: "Ober Envíos", subtitle: "Paquetes y documentos", icon: "truck", badge: "Envía lo que necesites" },
];

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { view?: "rider" | "admin"; mode?: "usuario"; service?: "parcel"; pickup?: string; pickup_lat?: number; pickup_lon?: number } => ({
    ...(search["view"] === "rider" || search["view"] === "admin" ? { view: search["view"] } : {}),
    ...(search["mode"] === "usuario" ? { mode: "usuario" as const } : {}),
    ...(search["service"] === "parcel" ? { service: "parcel" as const } : {}),
    ...(typeof search["pickup"] === "string" ? { pickup: search["pickup"].slice(0, 240) } : {}),
    ...(Number.isFinite(Number(search["pickup_lat"])) ? { pickup_lat: Number(search["pickup_lat"]) } : {}),
    ...(Number.isFinite(Number(search["pickup_lon"])) ? { pickup_lon: Number(search["pickup_lon"]) } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Ober tu mundo en movimiento" },
      { name: "description", content: "Viajes, entregas y envíos en una sola experiencia de movilidad." },
      { property: "og:title", content: "Ober tu mundo en movimiento" },
      { property: "og:description", content: "Una plataforma para viajar, entregar y enviar." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { property: "og:image", content: "https://oberr.app/ober-social-preview.svg" },
      { name: "twitter:image", content: "https://oberr.app/ober-social-preview.svg" },
    ],
  }),
  component: OberHome,
});

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<string, ReactNode> = {
    car: <><path d="m5 11 1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11"></path><path d="M3 11h18l1 3v5h-2v-2H4v2H2v-5l1-3Z"></path><path d="M6 14h.01M18 14h.01"></path></>,
    truck: <><path d="M2.5 6.5h12v11h-12z"></path><path d="M14.5 10h4l3 3v4.5h-7z"></path><circle cx="7" cy="18" r="2"></circle><circle cx="18" cy="18" r="2"></circle><path d="M16 10v4h5"></path></>,
    suv: <><path d="M3 13.5 5.2 8a2.5 2.5 0 0 1 2.3-1.5h8.9a2.5 2.5 0 0 1 2.3 1.5l2.3 5.5"></path><path d="M2.5 13.5h19v5h-2v-2H4.5v2h-2z"></path><path d="M6.5 10h11M8 6.5l1 7M16 6.5l-1 7"></path><circle cx="6.5" cy="17" r="1.8"></circle><circle cx="17.5" cy="17" r="1.8"></circle></>,
    bike: <><circle cx="5.5" cy="17.5" r="3.5"></circle><circle cx="18.5" cy="17.5" r="3.5"></circle><path d="m8.5 17.5 4-8h3l3 8M10 9h4M7 14l5 0"></path></>,
    bag: <><path d="M5 8h14l1 13H4L5 8Z"></path><path d="M9 9V6a3 3 0 0 1 6 0v3"></path></>,
    box: <><path d="m12 3 9 5-9 5-9-5 9-5Z"></path><path d="M3 8v9l9 5 9-5V8M12 13v9"></path></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"></path><circle cx="12" cy="10" r="2.5"></circle></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"></path><path d="m9 12 2 2 4-4"></path></>,
    globe: <><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"></path></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"></path></>,
    user: <><circle cx="12" cy="8" r="4"></circle><path d="M4 21a8 8 0 0 1 16 0"></path></>,
    check: <path d="m5 12 4 4L19 6"></path>,
    clock: <><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></>,
  };
  return <svg {...common} aria-hidden="true">{paths[name] ?? <circle cx="12" cy="12" r="8"></circle>}</svg>;
}

function OberHome() {
  const seenDriverOfferIds = useRef<Set<string>>(new Set());
  const welcomeEmailAttemptedForUser = useRef<Set<string>>(new Set());
  const autoLocationRequestedForUser = useRef("");
  const marketResolutionRef = useRef(0);
  const [view, setView] = useState<View>("rider");
  const search = getRouteApi("/").useSearch();
  const [roleStatus, setAdminStatus] = useState<AdminStatus>("none");
  const [checkedCredential, setCheckedCredential] = useState("");
  const [corporateAdmin, setCorporateAdmin] = useState<boolean | null>(null);
  const [adminPreview, setAdminPreview] = useState(false);

  const [service, setService] = useState<Service>(search.service === "parcel" ? "parcel" : "taxi");
  const [pickup, setPickup] = useState(search.pickup || "");
  const [destination, setDestination] = useState("");
  const [pickupCoordinates, setPickupCoordinates] = useState<SelectedLocation | null>(() => search.pickup && Number.isFinite(search.pickup_lat) && Number.isFinite(search.pickup_lon) ? { label: search.pickup, latitude: search.pickup_lat as number, longitude: search.pickup_lon as number } : null);
  const [destinationCoordinates, setDestinationCoordinates] = useState<SelectedLocation | null>(null);
  // Separate search biases keep pickup and destination inputs independent.
  const [pickupSearchBias, setPickupSearchBias] = useState<{ latitude: number; longitude: number } | null>(null);
  const [destinationSearchBias, setDestinationSearchBias] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locatingPickup, setLocatingPickup] = useState(false);
  const [packageDescription, setPackageDescription] = useState("");
  const [pickupInstructions, setPickupInstructions] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [notice, setNotice] = useState("");
  const [session, setSession] = useState<OberSession | null>(null);
  const adminStatus = currentAdminStatus(session, checkedCredential, roleStatus);
  const activeView = resolveView(view, adminStatus);
  const inspection = isAdminInspection(adminStatus, activeView);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [accountDisplayName, setAccountDisplayName] = useState("");
  const [marketCatalog, setMarketCatalog] = useState<MarketCatalog>({ countries: [], cities: [], currencies: [] });
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketContext, setMarketContext] = useState<MarketContext | null>(null);
  const [countryCode, setCountryCode] = useState("");
  const [cityId, setCityId] = useState("");
  // True while the pickup city is being resolved, so no quote is shown with the wrong (country) card.
  const [cityResolving, setCityResolving] = useState(false);
  const [currencyCode, setCurrencyCode] = useState("");
  const [locale, setLocale] = useState("es");
  const [adminMarketSettings, setAdminMarketSettings] = useState<AdminMarketSettings | null>(null);
  const [adminPlatformCurrency, setAdminPlatformCurrency] = useState("NIO");
  const [adminMarketCountry, setAdminMarketCountry] = useState("NI");
  const [adminMarketCurrency, setAdminMarketCurrency] = useState("NIO");
  const [adminMarketSettlement, setAdminMarketSettlement] = useState("NIO");
  const [adminDriverCurrencies, setAdminDriverCurrencies] = useState<string[]>(["NIO"]);
  const [adminDriverDispatchRadius, setAdminDriverDispatchRadius] = useState("25");
  const [adminMarketEnabled, setAdminMarketEnabled] = useState(true);
  const [adminSettingsBusy, setAdminSettingsBusy] = useState(false);
  const [newRateCountry, setNewRateCountry] = useState("NI");
  const [newRateService, setNewRateService] = useState<OberServiceCode>("taxi");
  const [newRateCurrency, setNewRateCurrency] = useState("NIO");
  const [newRateBase, setNewRateBase] = useState("70");
  const [newRatePerKm, setNewRatePerKm] = useState("15");
  const [newRatePerMinute, setNewRatePerMinute] = useState("1");
  const [newRateMinimum, setNewRateMinimum] = useState("100");
  const [fareQuote, setFareQuote] = useState<FareQuote | null>(null);
  const [taxiCategory, setTaxiCategory] = useState<TaxiVehicleCategory>("economico");
  const [categoryFareQuotes, setCategoryFareQuotes] = useState<Partial<Record<TaxiVehicleCategory, FareQuote>>>({});
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [rateVersion, setRateVersion] = useState(0);
  const quoteScopeRef = useRef<{ countryCode: string; cityId: string | null; serviceCode: string; currencyCode: string; open: boolean }>({ countryCode: "", cityId: null, serviceCode: "", currencyCode: "", open: false });
  const lastRateRefreshRef = useRef(0);
  // Rides the server confirmed as cancelled; a refresh already in flight must not show them again.
  const cancelledRideIdsRef = useRef<Set<string>>(new Set());
  const [bookingBusy, setBookingBusy] = useState(false);
  const [driverLegalName, setDriverLegalName] = useState("");
  const [driverService, setDriverService] = useState<OberServiceCode>("taxi");
  const [driverApplicationBusy, setDriverApplicationBusy] = useState(false);
  const [driverDashboard, setDriverDashboard] = useState<DriverDashboard | null>(null);
  const [hasDriverAccess, setHasDriverAccess] = useState(false);
  const [driverDashboardBusy, setDriverDashboardBusy] = useState(false);
  const [driverActionBusy, setDriverActionBusy] = useState(false);
  const [driverAvailabilityBusy, setDriverAvailabilityBusy] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [customerRide, setCustomerRide] = useState<import("../lib/ride").DriverRide | null>(null);
  useRideStatusEmails(session, customerRide);
  useEffect(() => {
    if (!session) {
      setAccountDisplayName("");
      return;
    }
    let active = true;
    const metadataName = String(
      session.user.user_metadata?.display_name ||
      session.user.user_metadata?.full_name ||
      session.user.user_metadata?.name ||
      "",
    ).trim();
    setAccountDisplayName(metadataName || "usuario");
    const { url, key } = supabaseConfig();
    void fetch(
      url + "/rest/v1/profiles?select=display_name&id=eq." + encodeURIComponent(session.user.id) + "&limit=1",
      { headers: { apikey: key, Authorization: "Bearer " + session.access_token } },
    ).then(async (response) => {
      if (!response.ok) return;
      const rows = await response.json() as Array<{ display_name?: string | null }>;
      const profileName = String(rows[0]?.display_name || "").trim();
      if (active && profileName) setAccountDisplayName(profileName);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [session?.user.id, session?.access_token]);

  useDriverOfferEmails(session, driverDashboard?.available_rides.map((ride) => ride.id) ?? []);
  const [pendingDriverRating, setPendingDriverRating] = useState<PendingDriverRating | null>(null);
  const [ratingStars, setRatingStars] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [ratingBusy, setRatingBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank_transfer" | "millas">("cash");
  const [millasAccount, setMillasAccount] = useState<{ enabled:boolean; redemption_enabled:boolean; balance:number; miles_per_currency_value:number; currency_code:string|null } | null>(null);
  useEffect(() => {
    let active = true;
    if (!session) { setMillasAccount(null); return () => { active = false; }; }
    const { url, key } = supabaseConfig();
    fetch(url + "/rest/v1/rpc/ober_millas_get_account", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: "{}",
    }).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error("No se pudo consultar el saldo de millas.");
      if (active) setMillasAccount(data);
    }).catch(() => { if (active) setMillasAccount(null); });
    return () => { active = false; };
  }, [session?.access_token]);
  const quoteMilesCost = fareQuote && millasAccount
    ? (fareQuote.amount_minor / (10 ** fareQuote.currency_exponent)) * millasAccount.miles_per_currency_value
    : 0;
  const canPayWithMiles = Boolean(millasAccount?.enabled && millasAccount.redemption_enabled
    && millasAccount.currency_code?.toUpperCase() === fareQuote?.currency_code.toUpperCase()
    && millasAccount.balance >= quoteMilesCost && quoteMilesCost > 0);
  const [paymentProofBusy, setPaymentProofBusy] = useState(false);
  const [paymentMethodSwitchBusy, setPaymentMethodSwitchBusy] = useState(false);
  const [showAlternativePaymentMethods, setShowAlternativePaymentMethods] = useState(false);
  const [paymentProofPath, setPaymentProofPath] = useState("");
  const [paymentProofSent, setPaymentProofSent] = useState(false);
  const [customerDriverLocation, setCustomerDriverLocation] = useState<{ latitude: number; longitude: number; recorded_at: string } | null>(null);
  const [onlineDrivers, setOnlineDrivers] = useState<MapLocation[]>([]);
  const [adminRates, setAdminRates] = useState<AdminFareRate[]>([]);
  const [adminRatesLoading, setAdminRatesLoading] = useState(false);
  const [adminRatesError, setAdminRatesError] = useState("");
  const [adminSavingId, setAdminSavingId] = useState("");

  // Approved drivers use the dedicated, simplified driver application.
  // Keep the legacy partner panel out of the normal driver experience.
  useEffect(() => {
    if (activeView !== "driver" || !session || adminStatus === "admin" || adminStatus === "country_admin") return;
    window.location.replace("/chofer");
  }, [activeView, session?.user.id, adminStatus]);

  async function detectMarketFromCoordinates(latitude: number, longitude: number) {
    const resolutionId = ++marketResolutionRef.current;
    // Never reuse a previous pickup city while the new pickup is being resolved.
    // If reverse geocoding fails, the quote safely falls back to the country fare card.
    setCityId("");
    setCityResolving(true);
    try {
      const url = new URL("https://photon.komoot.io/reverse");
      url.searchParams.set("lat", String(latitude));
      url.searchParams.set("lon", String(longitude));
      // Photon only accepts default/de/en/fr; "es" returns HTTP 400 and no place data.
      const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const data = await response.json();
      if (resolutionId !== marketResolutionRef.current) return;
      const properties = data.features?.[0]?.properties as Record<string, string> | undefined;
      if (!properties) return;
      const countryName = normalizePlaceName(properties["country"]);
      const countryIso = (properties["countrycode"] || "").trim().toUpperCase();
      const detectedCountry = marketCatalog.countries.find((country) => (countryIso && country.code === countryIso) || (countryName && (normalizePlaceName(country.name) === countryName || country.code.toLocaleLowerCase() === countryName)));
      const nextCountryCode = detectedCountry?.code || countryCode;
      if (detectedCountry) {
        setCountryCode(detectedCountry.code);
        if (detectedCountry.default_currency_code) setCurrencyCode(detectedCountry.default_currency_code);
      }
      setCityId(resolveCityId(marketCatalog.cities, nextCountryCode, properties) || "");
      // Keep the last quote visible while market metadata settles; the quote
      // effect will refresh it if country/city pricing context actually changed.
    } catch {
      // GPS and address selection remain usable even if reverse geocoding is unavailable.
    } finally {
      if (resolutionId === marketResolutionRef.current) setCityResolving(false);
    }
  }

  async function locateCurrentPickup() {
    if (!("geolocation" in navigator)) {
      setNotice("Este navegador no permite acceder al GPS. Activa los permisos de ubicación o escribe la dirección.");
      return;
    }
    setLocatingPickup(true);
    setNotice("Detectando tu ubicación GPS…");
    try {
      // Prefer a fresh, precise GPS fix. If indoor GPS is unavailable, retry
      // with the device's network-assisted location instead of failing outright.
      const getPosition = (options: PositionOptions) => new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, options);
      });
      let position: GeolocationPosition;
      try {
        position = await getPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
      } catch (firstError) {
        const gpsError = firstError as GeolocationPositionError;
        if (gpsError.code === gpsError.PERMISSION_DENIED) throw firstError;
        position = await getPosition({ enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
      }
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        throw new Error("El dispositivo devolvió coordenadas GPS no válidas.");
      }
      setPickupSearchBias({ latitude, longitude });
      let label = "Mi ubicación actual";
      try {
        const url = new URL("https://photon.komoot.io/reverse");
        url.searchParams.set("lat", String(latitude));
        url.searchParams.set("lon", String(longitude));
        // Photon only accepts default/de/en/fr; "es" returns HTTP 400 and no place data.
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 7000);
        try {
          const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal });
          if (response.ok) {
            const data = await response.json();
            const feature = data.features?.[0] as { properties?: Record<string, string> } | undefined;
            const p = feature?.properties ?? {};
            const street = [p["housenumber"], p["street"]].filter(Boolean).join(" ");
            label = [p["name"], street, p["district"], p["city"], p["county"], p["state"], p["country"]]
              .filter((part, index, all) => Boolean(part) && all.indexOf(part) === index)
              .join(", ") || label;
          }
        } finally {
          window.clearTimeout(timeout);
        }
      } catch {
        // GPS coordinates are still a valid pickup even if reverse geocoding fails.
      }
      setPickup(label);
      setPickupCoordinates({ label, latitude, longitude });
      void detectMarketFromCoordinates(latitude, longitude);
      setFareQuote(null);
      setNotice("Tu ubicación actual fue detectada y establecida como punto de recogida.");
    } catch (error) {
      const gpsError = error as GeolocationPositionError;
      const message = gpsError?.code === 1
        ? "El permiso de ubicación está bloqueado. Activa la ubicación para Ober en los permisos del navegador o del teléfono."
        : gpsError?.code === 2
          ? "El dispositivo no pudo determinar tu ubicación. Activa el GPS y comprueba que tengas señal."
          : gpsError?.code === 3
            ? "La ubicación tardó demasiado. Activa el GPS y vuelve a intentarlo."
            : error instanceof Error ? error.message : "No se pudo detectar tu ubicación.";
      setNotice(message);
    } finally {
      setLocatingPickup(false);
    }
  }

  // Detect the passenger's pickup point automatically on app entry, including
  // guests. Never overwrite a pickup or ride location the passenger already chose.
  useEffect(() => {
    const locationRequestKey = session?.user.id ?? "guest";
    if (activeView !== "rider" || customerRide ||
        pickupCoordinates || pickup.trim() || locatingPickup ||
        autoLocationRequestedForUser.current === locationRequestKey) return;
    autoLocationRequestedForUser.current = locationRequestKey;
    void locateCurrentPickup();
  }, [session?.user.id, activeView, customerRide?.id, pickupCoordinates?.latitude, pickupCoordinates?.longitude, pickup, locatingPickup]);

  const sessionUserId = session?.user.id ?? "";
  useEffect(() => {
    if (!session) {
      setAdminStatus("none");
      setCorporateAdmin(false);
      setAdminPreview(false);
      setView((current) => current === "admin" ? "rider" : current);
      return;
    }
    let active = true;
    setAdminStatus("loading");
    setCorporateAdmin(null);
    setCheckedCredential("");
    const verifyAccess = async () => {
      try {
        const isAdmin = await fetchIsSuperAdmin(session);
        if (!active) return;
        if (isAdmin) {
          setCorporateAdmin(false);
          setCheckedCredential(session.user.id + ":" + session.access_token);
          setAdminStatus("admin");
          setView(search.view === "rider" ? "rider" : "admin");
          setAdminPreview(search.view === "rider");
          return;
        }
        const countryScopes = await fetchCountryAdminScopes(session);
        if (!active) return;
        if (countryScopes.length > 0) {
          setCorporateAdmin(false);
          setCheckedCredential(session.user.id + ":" + session.access_token);
          setAdminStatus("country_admin");
          setView(search.view === "rider" ? "rider" : "admin");
          setAdminPreview(search.view === "rider");
          return;
        }
        const isCorporateAdmin = await fetchIsCorporateAdmin(session);
        if (!active) return;
        if (isCorporateAdmin) {
          // Mark this exact credential as checked so the route can render the
          // corporate workspace instead of remaining on the passenger fallback.
          // Keep the regular app role gate closed while the dedicated workspace
          // is rendered; this prevents passenger/driver effects from running.
          setCheckedCredential(session.user.id + ":" + session.access_token);
          setCorporateAdmin(true);
          setView("admin");
          return;
        }
        setCorporateAdmin(false);
        setCheckedCredential(session.user.id + ":" + session.access_token);
        setAdminStatus("none");
        setView((current) => current === "admin" ? "rider" : current);
      } catch {
        if (active) {
          setCorporateAdmin(false);
          setCheckedCredential(session.user.id + ":" + session.access_token);
          setAdminStatus("error");
          setView((current) => current === "admin" ? "rider" : current);
        }
      }
    };
    void verifyAccess();
    return () => { active = false; };
  }, [sessionUserId, session?.access_token, search.view]);

  // Detect approved driver accounts on every sign-in/session restore.
  // Once approved, open the driver workspace automatically; the user can switch back.
  useEffect(() => {
    if (!session || adminStatus !== "none") {
      setHasDriverAccess(false);
      return;
    }
    let active = true;
    const requestedUserMode = typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("mode") === "usuario";
    if (requestedUserMode) {
      setView("rider");
    }
    loadDriverDashboard(session).then((dashboard) => {
      if (!active) return;
      const approved = Boolean(dashboard.approved);
      setHasDriverAccess(approved);
      if (approved && !requestedUserMode) setView("driver");
    }).catch(() => {
      if (active) setHasDriverAccess(false);
    });
    return () => { active = false; };
  }, [session?.user.id, session?.access_token, adminStatus]);

  // Keep an open passenger session synchronized with admin approval.
  // The moment the account becomes approved, switch into the driver workspace.
  useEffect(() => {
    if (!session || adminStatus !== "none" || hasDriverAccess || activeView === "admin") return;
    let active = true;
    let checking = false;
    const checkApproval = async () => {
      if (checking) return;
      checking = true;
      try {
        const dashboard = await loadDriverDashboard(session);
        if (!active) return;
        if (dashboard.approved) {
          setHasDriverAccess(true);
          setDriverDashboard(dashboard);
          const userModeRequested = new URLSearchParams(window.location.search).get("mode") === "usuario";
          if (!userModeRequested) {
            setView("driver");
            setNotice("¡Tu solicitud de chofer fue aprobada! Ya puedes usar la aplicación de chofer.");
          }
        }
      } catch {
        // Accounts without a driver application remain in passenger mode.
      } finally {
        checking = false;
      }
    };
    void checkApproval();
    const timer = window.setInterval(() => void checkApproval(), 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session?.user.id, session?.access_token, hasDriverAccess, activeView, adminStatus]);

  useEffect(() => {
    let active = true;
    let restoring = false;
    const restoreSession = async () => {
      if (restoring) return;
      restoring = true;
      try {
        const value = await getCurrentSession();
        if (!active) return;
        setSession(value);
        if (value) {
          void loadMarketContext(value).then(setMarketContext).catch(() => undefined);
          // Recover welcome emails for existing accounts when their original
          // signup send failed or happened before this hook was deployed.
          if (!welcomeEmailAttemptedForUser.current.has(value.user.id)) {
            welcomeEmailAttemptedForUser.current.add(value.user.id);
            void sendWelcomeEmail({
              data: {
                accessToken: value.access_token,
                firstName: String(value.user.user_metadata?.display_name || value.user.user_metadata?.full_name || value.user.user_metadata?.name || ""),
              },
            }).catch((emailError) => console.error("Ober welcome email retry failed:", emailError));
          }
        }
      } catch {
        // Keep the last known UI state during temporary network failures.
      } finally {
        restoring = false;
      }
    };
    void restoreSession();
    const onStorage = (event: StorageEvent) => {
      if (event.key === "ober.auth.session") void restoreSession();
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void restoreSession();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const detected = await loadMarketContext();
        if (!active) return;
        setMarketContext(detected);
        if (detected.detected && !detected.market_enabled) {
          setNotice(`Ober detectó ${detected.country?.name || detected.country_code}, pero ese mercado aún no tiene tarifas aprobadas por el administrador.`);
        }
        const savedLocale = typeof window !== "undefined" ? window.localStorage.getItem("ober.locale") : null;
        const initialLocale = savedLocale || getPreferredLocale(detected.country_code);
        setLocale(initialLocale);
        if (detected.country_code) setCountryCode(detected.country_code);
        if (detected.currency_code) setCurrencyCode(detected.currency_code);
        const catalog = await loadMarketCatalog();
        if (!active) return;
        setMarketCatalog(catalog);
        const detectedCountry = catalog.countries.find((country) => country.code === detected.country_code);
        const defaultCountry = detectedCountry ?? catalog.countries.find((country) => country.code === "NI") ?? catalog.countries[0];
        if (!detected.country_code && defaultCountry) setCountryCode(defaultCountry.code);
        if (!detected.currency_code && defaultCountry?.default_currency_code) setCurrencyCode(defaultCountry.default_currency_code);
      } catch (error) {
        if (active) setNotice(toSpanishMessage(error, "No se pudo detectar el mercado."));
      } finally {
        if (active) setMarketLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!pickupCoordinates || marketCatalog.countries.length === 0) return;
    void detectMarketFromCoordinates(pickupCoordinates.latitude, pickupCoordinates.longitude);
  }, [marketCatalog.countries.length, marketCatalog.cities.length, pickupCoordinates?.latitude, pickupCoordinates?.longitude]);

  useEffect(() => {
    document.documentElement.lang = "es";
    window.localStorage.setItem("ober.locale", "es");
  }, []);

  useEffect(() => {
    if (activeView !== "admin" || !session) {
      setAdminRates([]);
      setAdminRatesError("");
      return;
    }
    let active = true;
    setAdminRatesLoading(true);
    setAdminRatesError("");
    Promise.all([loadAdminFareRates(session), loadAdminMarketSettings(session)]).then(([rates, settings]) => {
      if (!active) return;
      setAdminRates(rates);
      setAdminMarketSettings(settings);
      setAdminPlatformCurrency(settings.platform?.settlement_currency_code || "NIO");
      const initialCountry = settings.markets[0]?.country_code || settings.countries[0]?.code || "NI";
      const initialMarket = settings.markets.find((item) => item.country_code === initialCountry);
      const initialCountryRow = settings.countries.find((item) => item.code === initialCountry);
      setAdminMarketCountry(initialCountry);
      setAdminMarketCurrency(initialMarket?.default_currency_code || initialCountryRow?.default_currency_code || "NIO");
      setAdminMarketSettlement(initialMarket?.settlement_currency_code || settings.platform?.settlement_currency_code || "NIO");
      setAdminDriverCurrencies(initialMarket?.accepted_driver_currency_codes || [initialMarket?.default_currency_code || initialCountryRow?.default_currency_code || "NIO"]);
      setAdminMarketEnabled(Boolean(initialMarket?.is_enabled));
      setAdminDriverDispatchRadius(String(initialMarket?.driver_dispatch_radius_km ?? 25));
      setNewRateCountry(initialCountry);
      setNewRateCurrency(initialMarket?.default_currency_code || initialCountryRow?.default_currency_code || "NIO");
    }).catch((error) => {
      if (active) setAdminRatesError(toSpanishMessage(error, "No se pudo cargar la configuración de mercados."));
    }).finally(() => { if (active) setAdminRatesLoading(false); });
    return () => { active = false; };
  }, [activeView, session]);

  async function saveFareChanges(rate: AdminFareRate) {
    if (!session) return;
    setAdminSavingId(rate.id);
    setAdminRatesError("");
    try {
      const saved = await saveAdminFareRate(session, rate);
      setAdminRates((current) => current.map((item) => item.id === saved.id ? { ...item, ...saved } : item));
      setNotice("Tarifa guardada. Los próximos cálculos usarán los nuevos montos.");
    } catch (error) {
      setAdminRatesError(toSpanishMessage(error, "No se pudo guardar la tarifa."));
    } finally {
      setAdminSavingId("");
    }
  }

  const quoteServiceCode: OberServiceCode = service === "moto" ? "moto_taxi" : service === "parcel" ? "package" : service;
  const availableServiceItems = !marketContext?.detected
    ? serviceItems
    : marketContext.market_enabled
      ? serviceItems.filter((item) => (marketContext.enabled_service_codes ?? ["taxi"]).includes(item.id === "moto" ? "moto_taxi" : item.id === "parcel" ? "package" : item.id as OberServiceCode))
      : [];
  useEffect(() => {
    if (!availableServiceItems.length) { setFareQuote(null); return; }
    const firstAvailable = availableServiceItems[0];
    if (firstAvailable && !availableServiceItems.some((item) => item.id === service)) {
      setService(firstAvailable.id);
      setFareQuote(null);
    }
  }, [marketContext?.country_code, marketContext?.market_enabled, marketContext?.enabled_service_codes?.join(","), service]);

  useEffect(() => {
    if (adminStatus !== "none" || !session || !pickupCoordinates || !destinationCoordinates || !countryCode || !currencyCode || marketLoading) {
      setQuoteLoading(false);
      setCategoryFareQuotes({});
      return;
    }
    const samePoint =
      Math.abs(pickupCoordinates.latitude - destinationCoordinates.latitude) < 0.00001 &&
      Math.abs(pickupCoordinates.longitude - destinationCoordinates.longitude) < 0.00001;
    if (samePoint) {
      setQuoteLoading(false);
      setFareQuote(null);
      setCategoryFareQuotes({});
      setNotice("La recogida y el destino no pueden ser el mismo lugar. Selecciona dos ubicaciones diferentes.");
      return;
    }
    if (cityResolving) { setFareQuote(null); setCategoryFareQuotes({}); setQuoteLoading(true); return; }
    let active = true;
    setQuoteLoading(true);
    setFareQuote(null);
    setCategoryFareQuotes({});
    const timer = window.setTimeout(async () => {
      setNotice("");
      try {
        if (service === "taxi") {
          const categories: TaxiVehicleCategory[] = ["economico", "estandar", "comfort", "xl", "premium"];
          const results = await Promise.allSettled(categories.map(async (category) => ({
            category,
            quote: await requestFareQuote({
              session, countryCode, cityId: cityId || null, serviceCode: quoteServiceCode, currencyCode,
              pickup: pickupCoordinates, destination: destinationCoordinates, vehicleCategory: category,
            }),
          })));
          if (active) {
            const quotes: Partial<Record<TaxiVehicleCategory, FareQuote>> = {};
            results.forEach((result) => {
              if (result.status === "fulfilled") quotes[result.value.category] = result.value.quote;
            });
            setCategoryFareQuotes(quotes);
            setFareQuote(quotes[taxiCategory] ?? null);
            if (Object.keys(quotes).length === 0) setNotice("No hay tarifas configuradas para estas categorías en esta zona.");
          }
        } else {
          const quote = await requestFareQuote({
            session, countryCode, cityId: cityId || null, serviceCode: quoteServiceCode, currencyCode,
            pickup: pickupCoordinates, destination: destinationCoordinates,
          });
          if (active) setFareQuote(quote);
        }
      } catch (error) {
        if (active) {
          setFareQuote(null);
          setCategoryFareQuotes({});
          setNotice(toSpanishMessage(error, "No se pudo calcular el precio de este recorrido."));
        }
      } finally {
        if (active) setQuoteLoading(false);
      }
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [session?.user.id, pickupCoordinates?.latitude, pickupCoordinates?.longitude, destinationCoordinates?.latitude, destinationCoordinates?.longitude, countryCode, currencyCode, cityId, cityResolving, quoteServiceCode, service, marketLoading, adminStatus, rateVersion]);

  useEffect(() => {
    if (service === "taxi" && categoryFareQuotes[taxiCategory]) {
      setFareQuote(categoryFareQuotes[taxiCategory] ?? null);
    }
  }, [service, taxiCategory, categoryFareQuotes]);

  // Keep the open-quote scope in a ref so the fare-rate subscription is opened once, not per render.
  quoteScopeRef.current = { countryCode, cityId: cityId || null, serviceCode: quoteServiceCode, currencyCode, open: Boolean(fareQuote) && !customerRide && !bookingBusy };

  useEffect(() => {
    if (adminStatus !== "none" || !session) return;
    let pending: number | undefined;
    const stop = subscribeFareRateChanges((change) => {
      const scope = quoteScopeRef.current;
      // Only an open, unconsumed quote is refreshed; created rides keep their stored fare.
      if (!scope.open || !fareChangeAffectsQuote(change, scope)) return;
      const wait = Math.max(0, lastRateRefreshRef.current + 5000 - Date.now());
      if (pending !== undefined) return;
      pending = window.setTimeout(() => {
        pending = undefined;
        if (!quoteScopeRef.current.open) return;
        lastRateRefreshRef.current = Date.now();
        setRateVersion((v) => v + 1);
      }, wait);
    });
    return () => { if (pending !== undefined) window.clearTimeout(pending); stop(); };
  }, [session?.user.id, adminStatus]);

  useEffect(() => {
    if (activeView !== "driver" || !session) {
      setDriverDashboard(null);
      return;
    }
    let active = true;
    const refresh = async () => {
      try {
        const dashboard = await loadDriverDashboard(session);
        if (active) {
          const newOffers = dashboard.available_rides.filter((ride) => !seenDriverOfferIds.current.has(ride.id));
          dashboard.available_rides.forEach((ride) => seenDriverOfferIds.current.add(ride.id));
          if (newOffers.length) {
            setNotice(newOffers.length === 1
              ? "Nueva solicitud prioritaria de Ober: eres el conductor más cercano. Responde antes de que venza la oferta."
              : `Tienes ${newOffers.length} nuevas solicitudes prioritarias de Ober.`);
          }
          setDriverDashboard(dashboard);
          if (!selectedVehicleId) {
            const usable = dashboard.vehicles.find((vehicle) => vehicle.is_active && vehicle.verification_status === "approved");
            if (usable) setSelectedVehicleId(usable.id);
          }
        }
      } catch (error) {
        if (active) setNotice(toSpanishMessage(error, "No se pudo actualizar el panel del conductor."));
      }
    };
    setDriverDashboardBusy(true);
    refresh().finally(() => { if (active) setDriverDashboardBusy(false); });
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeView, session, selectedVehicleId]);

  useEffect(() => {
    if (activeView !== "driver" || !session || !driverDashboard?.approved) return;
    const rideId = driverDashboard.active_ride?.id ?? null;
    const online = driverDashboard.profile?.availability_status === "available";
    if (!online && !rideId) return;
    if (!navigator.geolocation) {
      if (online) setNotice("Este dispositivo no permite compartir la ubicación GPS.");
      return;
    }
    let active = true;
    let latestPosition: GeolocationPosition | null = null;
    let sending = false;
    const watchId = navigator.geolocation.watchPosition((position) => {
      latestPosition = position;
    }, () => {
      if (active && online) setNotice("Permite el acceso a la ubicación para seguir recibiendo solicitudes cercanas.");
    }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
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
        }, rideId);
      } catch (error) {
        if (active && online) setNotice(toSpanishMessage(error, "No se pudo actualizar tu ubicación."));
      } finally {
        sending = false;
      }
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(locationTimer);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [activeView, session?.user.id, driverDashboard?.approved, driverDashboard?.profile?.availability_status, driverDashboard?.active_ride?.id]);

  useEffect(() => {
    if (activeView !== "rider") {
      setOnlineDrivers([]);
      return;
    }
    let active = true;
    let timer: number | undefined;
    let delay = 10000;
    const refreshOnlineDrivers = async () => {
      if (!active) return;
      if (document.visibilityState === "visible") {
        try {
          const drivers = await loadOnlineDrivers();
          if (active) setOnlineDrivers(drivers);
          delay = 10000;
        } catch (error) {
          delay = Math.min(delay * 2, 120000);
          console.warn("Ober: no se pudo actualizar la flota conectada", error);
        }
      }
      if (active) timer = window.setTimeout(() => void refreshOnlineDrivers(), delay);
    };
    void refreshOnlineDrivers();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [activeView]);

  useEffect(() => {
    if (activeView !== "rider" || !session) {
      setCustomerRide(null);
      setPendingDriverRating(null);
      setCustomerDriverLocation(null);
      return;
    }
    let active = true;
    let stopped = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let heartbeatTimer: number | undefined;
    let ref = 1;
    let delay = 1000;
    const refresh = async () => {
      try {
        const ride = withoutCancelledRide(await loadCustomerActiveRide(session), cancelledRideIdsRef.current);
        // Always check for an unrated completed trip, even if an older no-driver
        // request is still returned by the active-ride query.
        const pendingRating = await loadPendingDriverRating(session);
        if (active) {
          if (pendingRating && (!ride || ride.status === "no_driver")) {
            setPickup("");
            setDestination("");
            setPickupCoordinates(null);
            setDestinationCoordinates(null);
            setPickupSearchBias(null);
            setDestinationSearchBias(null);
            setFareQuote(null);
            setPaymentProofPath("");
            setPaymentProofSent(false);
            setCustomerDriverLocation(null);
            setCustomerRide(null);
            if (pendingDriverRating?.ride_id !== pendingRating.ride_id) {
              setRatingStars(0);
              setRatingComment("");
              setNotice("Viaje completado. Califica al conductor para ayudarnos a mejorar el servicio.");
            }
            setPendingDriverRating(pendingRating);
          } else if (!ride && customerRide?.status === "in_progress") {
            setPickup("");
            setDestination("");
            setPickupCoordinates(null);
            setDestinationCoordinates(null);
            setPickupSearchBias(null);
            setDestinationSearchBias(null);
            setFareQuote(null);
            setPaymentProofPath("");
            setPaymentProofSent(false);
            setCustomerDriverLocation(null);
            setCustomerRide(null);
            setPendingDriverRating(null);
            setRatingStars(0);
            setRatingComment("");
          } else {
            setCustomerRide(ride);
            setPendingDriverRating(pendingRating);
          }
        }
      } catch (error) {
        if (active) setNotice(toSpanishMessage(error, "No se pudo actualizar el estado de tu viaje."));
      }
    };
    const connect = () => {
      if (stopped) return;
      try {
        const { url, key } = supabaseConfig();
        const wsUrl = url.replace(/^https:/, "wss:").replace(/^http:/, "ws:") +
          "/realtime/v1/websocket?apikey=" + encodeURIComponent(key) + "&vsn=1.0.0";
        socket = new WebSocket(wsUrl);
        socket.onopen = () => {
          if (stopped || !socket) return;
          socket.send(JSON.stringify({
            topic: "realtime:customer:" + session.user.id,
            event: "phx_join",
            join_ref: String(ref),
            payload: {
              access_token: session.access_token,
              config: {
                broadcast: { ack: false, self: false },
                presence: { key: session.user.id },
                postgres_changes: [
                  { event: "*", schema: "public", table: "ride_requests", filter: "customer_user_id=eq." + session.user.id },
                  ...(customerRide?.driver_user_id ? [{ event: "*", schema: "public", table: "driver_live_locations", filter: "driver_user_id=eq." + customerRide.driver_user_id }] : [])
                ]
              }
            },
            ref: String(ref++)
          }));
          heartbeatTimer = window.setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(ref++) }));
            }
          }, 25000);
          delay = 1000;
        };
        socket.onmessage = (message) => {
          try {
            const event = JSON.parse(String(message.data));
            if (event.event === "postgres_changes" || event.event === "system") {
              const payload = event.payload?.data;
              const record = payload?.record ?? payload?.new;
              if (payload?.table === "driver_live_locations" && record &&
                  Number.isFinite(Number(record.latitude)) && Number.isFinite(Number(record.longitude))) {
                setCustomerDriverLocation({
                  latitude: Number(record.latitude),
                  longitude: Number(record.longitude),
                  recorded_at: String(record.recorded_at ?? new Date().toISOString())
                });
              } else {
                void refresh();
              }
            }
            if (event.event === "phx_reply" && event.payload?.status === "error") socket?.close(4000, "Realtime subscription failed");
            if (event.event === "phx_error" || event.event === "phx_close") socket?.close(4000, "Realtime channel closed");
          } catch { /* The polling fallback keeps ride status current. */ }
        };
        socket.onclose = () => {
          if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer);
          heartbeatTimer = undefined;
          if (stopped) return;
          reconnectTimer = window.setTimeout(connect, delay);
          delay = Math.min(delay * 2, 15000);
        };
        socket.onerror = () => socket?.close();
      } catch {
        reconnectTimer = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      }
    };
    void refresh();
    if (customerRide?.driver_user_id) {
      const { url, key } = supabaseConfig();
      const query = new URLSearchParams({
        select: "latitude,longitude,recorded_at",
        driver_user_id: "eq." + customerRide.driver_user_id,
        limit: "1"
      });
      void fetch(url + "/rest/v1/driver_live_locations?" + query.toString(), {
        headers: { apikey: key, Authorization: "Bearer " + session.access_token }
      }).then(async (response) => {
        if (!response.ok) return;
        const rows = await response.json() as { latitude: number; longitude: number; recorded_at: string }[];
        if (active && rows[0]) setCustomerDriverLocation(rows[0]);
      }).catch(() => undefined);
    }
    connect();
    // Fallback for browsers with suspended or unavailable Realtime sockets.
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => {
      active = false;
      stopped = true;
      window.clearInterval(timer);
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer);
      socket?.close(1000, "Customer page closed");
    };
  }, [activeView, session?.user.id, session?.access_token, customerRide?.driver_user_id, customerRide?.status]);

  async function runDriverAction(rideId: string, action: "accept" | "decline" | "arrive" | "start" | "complete" | "cancel") {
    if (!session) { setAuthMode("signin"); setAuthOpen(true); return; }
    // Open synchronously from the driver's tap so Chrome does not block the
    // navigation window while the server confirms the state transition.
    const shouldNavigate = action === "accept" || action === "start";
    const previousRide = driverDashboard?.active_ride?.id === rideId
      ? driverDashboard.active_ride
      : driverDashboard?.available_rides.find((ride) => ride.id === rideId) ?? null;
    setDriverActionBusy(true);
    setNotice("");
    try {
      await transitionRide({ session, rideId, action, vehicleId: action === "accept" ? selectedVehicleId : null });
      const refreshed = await loadDriverDashboard(session);
      setDriverDashboard(refreshed);
      const updatedRide = refreshed.active_ride?.id === rideId ? refreshed.active_ride : previousRide;
      let navigationNotice = "";
      if (updatedRide && shouldNavigate) {
        const navigationRide = { ...updatedRide, status: action === "start" ? "in_progress" : updatedRide.status };
        const mapsUrl = getGoogleMapsNavigationUrl(navigationRide);
        const destination = new URL(mapsUrl).searchParams.get("destination");
        if (!destination) throw new Error("No se encontraron las coordenadas para Google Maps.");
        // Launch Android Maps directly from the current Chrome tab. A temporary
        // about:blank popup can be closed by Android when switching applications.
        if (/Android/i.test(navigator.userAgent)) {
          // Google Navigation URI starts turn-by-turn guidance immediately,
          // without showing the route preview or requiring the driver to tap Start.
          window.location.assign(
            getGoogleMapsNavigationUri(navigationRide)
          );
          return;
        }
        window.location.assign(mapsUrl);
        return;
      }
      setNotice(action === "decline"
        ? "Oferta rechazada. Ober continuará con el siguiente conductor disponible."
        : navigationNotice || "Viaje actualizado: " + (refreshed.active_ride?.status ?? "solicitud actualizada"));
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudo actualizar el viaje."));
    } finally {
      setDriverActionBusy(false);
    }
  }

  async function toggleDriverAvailability() {
    if (!session || !driverDashboard?.approved) return;
    const currentlyAvailable = driverDashboard.profile?.availability_status === "available";
    setDriverAvailabilityBusy(true);
    setNotice("");
    try {
      if (currentlyAvailable) {
        await setDriverAvailability(session, false);
      } else {
        if (!navigator.geolocation) throw new Error("Este dispositivo no permite compartir la ubicación GPS.");
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 5000,
          });
        });
        await setDriverAvailability(session, true, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          headingDegrees: position.coords.heading,
          speedMps: position.coords.speed,
        });
      }
      const refreshed = await loadDriverDashboard(session);
      setDriverDashboard(refreshed);
      setNotice(currentlyAvailable ? "Te has desconectado. Ya no recibirás nuevas solicitudes." : "Estás en línea. Ober buscará solicitudes dentro del radio configurado.");
    } catch (error) {
      const geoCode = error && typeof error === "object" && "code" in error ? Number((error as { code?: number }).code) : 0;
      const message = geoCode === 1 ? "Debes permitir el acceso al GPS para conectarte."
        : geoCode === 2 || geoCode === 3 ? "No se pudo obtener tu ubicación. Inténtalo de nuevo."
        : toSpanishMessage(error, "No se pudo cambiar tu disponibilidad.");
      setNotice(message);
    } finally {
      setDriverAvailabilityBusy(false);
    }
  }

  async function switchToUserMode() {
    if (adminStatus !== "none") { setView("rider"); setAdminPreview(adminStatus === "admin" || adminStatus === "country_admin"); return; }
    if (!session || !hasDriverAccess) { setView("rider"); return; }
    if (driverDashboard?.active_ride) {
      setNotice("Completa o resuelve tu viaje activo antes de cambiar al modo usuario.");
      return;
    }
    setDriverAvailabilityBusy(true);
    try {
      if (driverDashboard?.profile?.availability_status === "available") {
        await setDriverAvailability(session, false);
        const refreshed = await loadDriverDashboard(session);
        setDriverDashboard(refreshed);
      }
      setView("rider");
     
      setNotice("Modo usuario activado. Tu cuenta de chofer quedó desconectada y no aparecerás en el mapa.");
    } catch (error) {
      setNotice(toSpanishMessage(error, "No se pudo cambiar al modo de usuario."));
    } finally {
      setDriverAvailabilityBusy(false);
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthMessage("");
    try {
      if (authMode === "signin") {
        const next = await signInWithPassword(authEmail, authPassword);
        setSession(next);
        void loadMarketContext(next).then(setMarketContext).catch(() => undefined);
        // Retry the one-time welcome on an explicit sign-in. The stable
        // idempotency key prevents sending a duplicate if signup already sent it.
        void sendWelcomeEmail({
          data: {
            accessToken: next.access_token,
            firstName: String(next.user.user_metadata?.display_name || next.user.user_metadata?.full_name || next.user.user_metadata?.name || authEmail.split("@")[0]),
          },
        }).catch((emailError) => console.error("Ober welcome email sign-in retry failed:", emailError));
        setAuthOpen(false);
        setAuthPassword("");
      } else {
        const result = await signUpWithPassword(authEmail, authPassword, { country_code: countryCode, preferred_currency_code: currencyCode, locale, display_name: authName.trim(), username: authName.trim() });
        // If signup did not return a session, try password sign-in immediately.
        // This supports projects where email confirmation is disabled but the
        // signup response does not include the session for a transient reason.
        const nextSession = result.session ?? await signInWithPassword(authEmail, authPassword).catch(() => null);
        if (nextSession) {
          setSession(nextSession);
          void loadMarketContext(nextSession).then(setMarketContext).catch(() => undefined);
          setAuthOpen(false);
          setAuthPassword("");
          setAuthMessage("");
          setNotice("¡Registro completado! Conservamos tu recogida y destino. Espera a que Ober calcule el precio para continuar con tu viaje.");
          try {
            const emailResult = await sendWelcomeEmail({
              data: {
                accessToken: nextSession.access_token,
                firstName: authName.trim(),
              },
            });
            if (emailResult.sent === false) {
              setNotice("Tu cuenta fue creada, pero el correo de bienvenida no se pudo enviar porque el destinatario está suprimido o el envío quedó programado.");
            }
          } catch (emailError) {
            console.error("Ober welcome email failed:", emailError);
            setNotice("Tu cuenta fue creada correctamente. No pudimos enviar el correo de bienvenida en este momento; puedes continuar usando Ober.");
          }
          window.setTimeout(() => document.getElementById("services")?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
        } else {
          setAuthMessage("Tu cuenta fue registrada, pero no se pudo iniciar sesión. Inténtalo nuevamente o contacta al soporte.");
        }
      }
    } catch (error) {
      setAuthMessage(toSpanishMessage(error, "No se pudo completar el acceso."));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    try {
      await signOut();
      setSession(null);
      setAdminStatus("none");
      setAdminPreview(false);
      setView("rider");
      setNotice("Sesión cerrada.");
    } catch {
      setNotice("No se pudo cerrar la sesión. Vuelve a intentarlo.");
    }
  }

  const selected = serviceItems.find((item) => item.id === service)!;
  const selectedCurrency = marketCatalog.currencies.find((currency) => currency.code === currencyCode);
  const isParcelService = service === "parcel";
  const serviceCode: OberServiceCode = service === "moto" ? "moto_taxi" : service === "parcel" ? "package" : service;

  // Render the passenger app immediately. Session restoration and role checks
  // continue in the background; only an explicitly requested admin view waits.
  if (search.view === "admin" && session && (corporateAdmin === null || checkedCredential !== session.user.id + ":" + session.access_token)) {
    return <main role="status" aria-busy="true" aria-label="Cargando panel Ober" style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#10120f" }}>
      <img src="/over-logo-dark.svg" alt="Ober" style={{ width: 136, height: 72, objectFit: "contain" }} />
    </main>;
  }

  if (session && corporateAdmin === true) return <OberCorporateWorkspace session={session} />;

  return (
    <main className={activeView === "admin" ? "ober-app ober-app-admin" : "ober-app"}>
      {activeView === "rider" && <OberChristmasExperience />}
      <header className="site-header">
        <a className="wordmark" href="/" aria-label="Ober, inicio"><img className="OBER-brand-logo" src="/over-logo-dark.svg" alt="Ober" /></a>
        <nav className="desktop-nav"><a href="#services">Servicios</a><a href="#promise">Por qué Ober</a><a href="#partner" onClick={(event) => { if (adminStatus !== "none") { event.preventDefault(); window.location.assign("/chofer"); } else setView("driver"); }}>Conviértete en socio</a></nav>
        <div className="header-actions"><span className="market-button"><Icon name="globe" size={16}></Icon> {marketContext?.country?.name || marketContext?.country_code || "Detectando…"}</span>{session ? <>{adminStatus === "none" && activeView === "rider" && <PassengerProfileEditor session={session} />}<span className="account-label" title={session.user.email || "Cuenta activa"}><Icon name="user" size={16}></Icon><span>{session.user.email?.split("@")[0] ?? "Cuenta"}</span></span>{(adminStatus === "admin" || adminStatus === "country_admin") && <button type="button" className="sign-in" onClick={() => { setView("admin"); setAdminPreview(false); setNotice(""); }}><Icon name="shield" size={16}></Icon><span>Panel admin</span></button>}<button type="button" className="auth-action auth-logout" onClick={() => void handleSignOut()}><Icon name="log-out" size={16}></Icon><span>Cerrar sesión</span></button></> : <><button type="button" className="auth-action auth-login" onClick={() => { setAuthMode("signin"); setAuthMessage(""); setAuthOpen(true); }}><Icon name="log-in" size={16}></Icon><span>Iniciar sesión</span></button><button type="button" className="auth-action auth-register" onClick={() => { setAuthMode("signup"); setAuthMessage(""); setAuthOpen(true); }}><Icon name="user-plus" size={16}></Icon><span>Registrarse</span></button></>}</div>
      </header>

      {authOpen && <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(5,12,20,.72)", display: "grid", placeItems: "center", padding: 20 }}>
        <section role="dialog" aria-modal="true" aria-labelledby="ober-auth-title" style={{ width: "min(100%, 430px)", background: "#101b27", color: "#f5f7fa", border: "1px solid rgba(255,255,255,.14)", borderRadius: 20, padding: 26, boxShadow: "0 24px 80px rgba(0,0,0,.4)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
            <div><span className="panel-eyebrow">CUENTA Ober</span><h2 id="ober-auth-title" style={{ margin: "8px 0 4px" }}>{authMode === "signin" ? "Te damos la bienvenida" : "Regístrate para continuar"}</h2></div>
            <button type="button" aria-label="Cerrar" onClick={() => setAuthOpen(false)} style={{ background: "transparent", color: "inherit", border: 0, fontSize: 25, cursor: "pointer" }}>×</button>
          </div>
          <form onSubmit={submitAuth} style={{ display: "grid", gap: 12, marginTop: 18 }}>
            {authMode === "signup" && <label style={{ display: "grid", gap: 6, fontSize: 14, fontWeight: 650 }}>Nombre de usuario<input type="text" autoComplete="username" minLength={3} maxLength={32} pattern="[A-Za-z0-9_.-]+" required value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="Elige tu nombre de usuario" style={{ padding: 14, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white", fontSize: 16 }} /></label>}
            <label style={{ display: "grid", gap: 6, fontSize: 14, fontWeight: 650 }}>Correo electrónico<input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} style={{ padding: 13, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white" }}></input></label>
            <label style={{ display: "grid", gap: 6, fontSize: 14, fontWeight: 650 }}>Contraseña<input type="password" autoComplete={authMode === "signin" ? "current-password" : "new-password"} minLength={6} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder="Mínimo 6 caracteres" style={{ padding: 14, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white", fontSize: 16 }}></input></label>
            <button className="main-cta" type="submit" disabled={authBusy}>{authBusy ? "Espera un momento…" : authMode === "signin" ? "Iniciar sesión" : "Crear cuenta"}<Icon name="arrow" size={18}></Icon></button>
          </form>
          {authMessage && <p role="status" style={{ color: "#f5c66b", fontSize: 13, lineHeight: 1.5 }}>{authMessage}</p>}
          <p style={{ fontSize: 13, color: "#b9c4d0", marginTop: 18 }}>{authMode === "signin" ? "¿Nuevo en Ober?" : "¿Ya tienes una cuenta?"} <button type="button" onClick={() => { setAuthMode(authMode === "signin" ? "signup" : "signin"); setAuthMessage(""); }} style={{ color: "#8bd3ff", background: "none", border: 0, padding: 0, cursor: "pointer" }}>{authMode === "signin" ? "Crear cuenta" : "Iniciar sesión"}</button></p>
        </section>
      </div>}
      {session && <PassengerPermissionOnboarding session={session} enabled={adminStatus === "none" && activeView === "rider" && !customerRide} onComplete={(message) => setNotice(message)} />}
      <section className={activeView === "admin" ? "hero-section admin-mode" : "hero-section"}>
        <div className="hero-content">
          {session && activeView === "rider" && accountDisplayName && <p aria-live="polite" style={{ margin: "0 0 12px", color: "#d5dfce", fontSize: 16, fontWeight: 750 }}>Hola, {accountDisplayName}</p>}
          <div className="overline"><span className="overline-line"></span> MOVILIDAD SIN LÍMITES</div>
          <h1>Tu mundo.<br></br><em>En movimiento.</em></h1>
          <p className="hero-lede">Llega a tu destino, envía lo que necesites o acércalo a quien quieras. Una experiencia para cada viaje y cada entrega.</p>
          <div className="view-tabs" role="tablist" aria-label="Experiencias de Ober">
            <button className={activeView === "rider" ? "view-tab active" : "view-tab"} onClick={() => { void switchToUserMode(); setNotice(""); }}><Icon name="user" size={16}></Icon> Usuario</button>
            {hasDriverAccess && <button type="button" className={activeView === "driver" ? "view-tab driver-app-tab active" : "view-tab driver-app-tab"} onClick={() => { setView("driver"); setNotice(""); }} aria-label="Abrir aplicación de chofer"><Icon name="bike" size={21}></Icon><span className="driver-app-copy"><strong>APLICACIÓN DE CHOFER</strong><small>Recibe viajes y gestiona tu actividad</small></span><span className="driver-app-arrow">↗</span></button>}
            {!hasDriverAccess && <Link className="view-tab driver-app-tab" to="/chofer" style={{ textDecoration: "none" }} aria-label="Abrir aplicación de chofer"><Icon name="bike" size={21}></Icon><span className="driver-app-copy"><strong>APLICACIÓN DE CHOFER</strong><small>Regístrate para conducir con ober</small></span><span className="driver-app-arrow">↗</span></Link>}
            {(adminStatus === "admin" || adminStatus === "country_admin") && <button className={activeView === "admin" ? "view-tab active" : "view-tab"} onClick={() => { setView("admin"); setAdminPreview(false); setNotice(""); }}><Icon name="shield" size={16}></Icon> Admin</button>}
          </div>
          {inspection && <AdminInspectionBanner application="usuario" />}
          {session && adminStatus === "loading" && <p role="status">Verificando permisos de la cuenta…</p>}
          {session && adminStatus === "error" && <p role="alert">No se pudieron verificar los permisos. Vuelve a iniciar sesión para reintentar; los accesos administrativos permanecen bloqueados.</p>}

          {activeView === "rider" && <div className="action-panel" id="services">
            <div className="panel-top"><div><span className="panel-eyebrow">COMIENZA CON Ober</span><h2>¿A dónde vamos hoy?</h2></div><span className="availability"><i></i> Listo para tu ciudad</span></div>
            <div className="service-options">
              {availableServiceItems.map((item) => <button key={item.id} onClick={() => { if (item.id === "delivery") { window.location.assign("/delivery"); return; } setService(item.id); setFareQuote(null); setNotice(""); }} className={service === item.id ? "service-card chosen" : "service-card"}>
                <span className="service-symbol"><Icon name={item.icon} size={21}></Icon></span><span className="service-copy"><strong>{item.name}</strong><small>{item.subtitle}</small></span>{service === item.id && <span className="selected-check"><Icon name="check" size={13}></Icon></span>}
              </button>)}
              {!availableServiceItems.length && <p className="inline-notice">{marketContext?.detected ? "Ober todavía no tiene servicios habilitados en este país." : "Detectando los servicios disponibles…"}</p>}
            </div>
            <div className="market-detected" role="status" aria-live="polite">
              <Icon name="globe" size={14}></Icon> {marketLoading ? "Detectando tu mercado…" : [marketCatalog.cities.find((city) => city.id === cityId)?.name, marketContext?.country?.name || marketCatalog.countries.find((country) => country.code === countryCode)?.name, selectedCurrency ? selectedCurrency.code : currencyCode].filter(Boolean).join(" · ") || "Mercado automático"}
            </div>
            <div className="location-fields">
              <AddressSearch
                key="ober-pickup-address"
                label="Lugar de recogida"
                placeholder="Escribe dónde te recogemos"
                value={pickup}
                marker="start"
                onChange={(value) => { setPickup(value); setPickupCoordinates(null); setFareQuote(null); }}
                onSelect={(location) => {
                  setPickup(location.label);
                  setPickupCoordinates(location);
                  setPickupSearchBias({ latitude: location.latitude, longitude: location.longitude });
                  void detectMarketFromCoordinates(location.latitude, location.longitude);
                }}
                locationBias={pickupSearchBias}
                countryName={marketCatalog.countries.find((country) => country.code === countryCode)?.name || "Nicaragua"}
                countryCode={countryCode || "NI"}
                municipalityOptions={marketCatalog.cities.filter((city) => city.country_code === (countryCode || "NI")).map((city) => city.name)}
                onUseCurrentLocation={locateCurrentPickup}
                locating={locatingPickup}></AddressSearch>
              <span className="location-connector"></span>
              <AddressSearch
                key="ober-destination-address"
                label="Destino"
                placeholder="Escribe el nombre del lugar o destino"
                value={destination}
                marker="end"
                onChange={(value) => { setDestination(value); setDestinationCoordinates(null); setFareQuote(null); }}
                onSelect={(location) => {
                  setDestination(location.label);
                  setDestinationCoordinates(location);
                  setDestinationSearchBias({ latitude: location.latitude, longitude: location.longitude });
                }}
                locationBias={destinationSearchBias || (pickupCoordinates ? { latitude: pickupCoordinates.latitude, longitude: pickupCoordinates.longitude } : null)}
                countryName={marketCatalog.countries.find((country) => country.code === countryCode)?.name || "Nicaragua"}
                countryCode={countryCode || "NI"}
                municipalityOptions={marketCatalog.cities.filter((city) => city.country_code === (countryCode || "NI")).map((city) => city.name)}></AddressSearch>
            </div>
            {destinationCoordinates?.logoUrl && <div role="status" aria-label="Comercio seleccionado" style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, padding: 12, borderRadius: 12, border: "1px solid rgba(183,245,44,.32)", background: "rgba(183,245,44,.07)" }}>
              <img src={destinationCoordinates.logoUrl} alt={`Logo de ${destinationCoordinates.label}`} loading="lazy" referrerPolicy="no-referrer" style={{ width: 52, height: 52, flex: "0 0 52px", objectFit: "contain", borderRadius: 10, background: "#fff", padding: 3 }} />
              <div style={{ minWidth: 0 }}><strong style={{ display: "block", fontSize: 14 }}>{destinationCoordinates.merchantName || "Comercio seleccionado"}</strong><small style={{ display: "block", marginTop: 3, color: "#b9c4d0", overflowWrap: "anywhere" }}>Destino registrado en WhatsShop</small></div>
            </div>}
            {service === "parcel" && <section className="taxi-category-picker taxi-booking-options parcel-shipment-card" aria-label="Detalles del envío"><div className="taxi-booking-heading"><strong>Detalles de tu envío</strong><small>Completa los datos del paquete y de la persona que lo recibirá.</small></div><div className="parcel-shipment-grid">
              <label className="parcel-field parcel-field-wide"><span>¿Qué vas a enviar?</span><textarea value={packageDescription} onChange={e=>setPackageDescription(e.target.value)} maxLength={1000} rows={3} placeholder="Ej. documentos, caja pequeña, repuesto…"/></label>
              <label className="parcel-field"><span>Referencia para recoger</span><textarea value={pickupInstructions} onChange={e=>setPickupInstructions(e.target.value)} maxLength={500} rows={3} placeholder="Casa, portón, edificio, color de fachada…"/></label>
              <label className="parcel-field"><span>Referencia para entregar</span><textarea value={deliveryInstructions} onChange={e=>setDeliveryInstructions(e.target.value)} maxLength={500} rows={3} placeholder="Piso, oficina, punto de encuentro…"/></label>
              <label className="parcel-field"><span>Nombre de quien recibe</span><input value={recipientName} onChange={e=>setRecipientName(e.target.value)} maxLength={120} placeholder="Nombre del destinatario"/></label>
              <label className="parcel-field"><span>Teléfono de quien recibe</span><input type="tel" value={recipientPhone} onChange={e=>setRecipientPhone(e.target.value)} maxLength={40} placeholder="Número de contacto"/></label>
            </div></section>}
            {service === "taxi" && pickupCoordinates && destinationCoordinates && !customerRide?.driver_user_id && !["accepted", "driver_arriving", "in_progress"].includes(customerRide?.status ?? "") && <section aria-label="Categorías de automóvil" className="taxi-category-picker taxi-booking-options">
              <div className="taxi-booking-heading">
                <strong>Elige tu viaje</strong>
                <small>Compara las categorías y selecciona la que prefieras.</small>
              </div>
              {quoteLoading && <div className="taxi-quotes-loading" role="status">Calculando precios y distancia para tu recorrido…</div>}
              <div role="group" aria-label="Seleccionar categoría de automóvil" className="taxi-category-options">
                {([{id:"economico",name:"Económico",detail:"Viajes accesibles",icon:"car"},{id:"estandar",name:"Estándar",detail:"Comodidad diaria",icon:"car"},{id:"comfort",name:"Comfort",detail:"Más comodidad",icon:"car"},{id:"xl",name:"XL",detail:"Más espacio",icon:"suv"},{id:"premium",name:"Premium",detail:"SUV 4×4 · Confort ejecutivo",icon:"suv"}] as const).map((category)=>{
                  const quote = categoryFareQuotes[category.id];
                  const price = quote ? new Intl.NumberFormat(locale, { style:"currency", currency:quote.currency_code, maximumFractionDigits:quote.currency_exponent }).format(quote.amount_minor / (10 ** quote.currency_exponent)) : null;
                  const distance = quote ? (quote.distance_meters / 1000).toFixed(1) : null;
                  return <button key={category.id} type="button" aria-pressed={taxiCategory===category.id} disabled={!quote} onClick={()=>{setTaxiCategory(category.id);setFareQuote(quote ?? null);setNotice("");}} className={"taxi-category-option"+(category.id === "premium" ? " premium-category-option" : "")+(taxiCategory===category.id ? " selected" : "")}>
                    <span className={"taxi-category-vehicle"+(category.id === "premium" ? " premium-vehicle" : "")} aria-hidden="true"><Icon name={category.icon} size={35}/>{category.id === "premium" && <span>PREMIUM</span>}</span>
                    <span className="taxi-category-copy">
                      <span className="taxi-category-name">{category.name}{taxiCategory===category.id&&<span aria-hidden="true">✓</span>}</span>
                      <small>{category.detail}</small>
                      <span className="taxi-category-distance">{distance ? distance + " km de recorrido" : (quoteLoading ? "Calculando…" : "No disponible")}</span>
                    </span>
                    <strong className="taxi-category-price">{price ?? "—"}</strong>
                  </button>;
                })}
              </div>
              <div className="taxi-payment-picker">
                <strong>¿Cómo deseas pagar?</strong>
                <div role="group" aria-label="Forma de pago" className="taxi-payment-options">
                  <button type="button" aria-pressed={paymentMethod==="cash"} className={paymentMethod==="cash" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("cash")}>
                    <Icon name="user" size={18}/> Efectivo
                  </button>
                  <button type="button" aria-pressed={paymentMethod==="bank_transfer"} className={paymentMethod==="bank_transfer" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("bank_transfer")}>
                    <Icon name="check" size={18}/> Transferencia
                  </button>
                  {millasAccount?.enabled && millasAccount.redemption_enabled && millasAccount.currency_code?.toUpperCase() === fareQuote?.currency_code.toUpperCase() && <button type="button" disabled={!canPayWithMiles} aria-pressed={paymentMethod==="millas"} className={paymentMethod==="millas" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("millas")}>
                    <Icon name="check" size={18}/> Ober Millas
                  </button>}
                </div>
                {millasAccount?.enabled && millasAccount.redemption_enabled && <small style={{display:"block",marginTop:8,color:"#b9c4d0"}}>Saldo: {Number(millasAccount.balance).toLocaleString("es-NI",{maximumFractionDigits:4})} millas{fareQuote ? " · Este viaje requiere " + Number(quoteMilesCost).toLocaleString("es-NI",{maximumFractionDigits:4}) + " millas" : ""}{!canPayWithMiles && fareQuote ? " · Saldo insuficiente o moneda no compatible" : ""}</small>}
              </div>
              {fareQuote && <div className="taxi-booking-submit">
                <button className="main-cta fare-confirmation-cta" disabled={bookingBusy || quoteLoading || !pickupCoordinates || !destinationCoordinates || (paymentMethod === "millas" && !canPayWithMiles)} onClick={async () => {
                  if (!session) { setAuthMode("signup"); setAuthMessage(""); setAuthOpen(true); setNotice("Crea tu cuenta para continuar. Tus direcciones permanecerán guardadas."); return; }
                  if (!fareQuote || new Date(fareQuote.expires_at).getTime() <= Date.now()) {
                    setFareQuote(null);
                    setNotice("La cotización venció. Espera a que Ober calcule el precio actualizado.");
                    return;
                  }
                  if (isParcelService && (!packageDescription.trim() || !recipientName.trim() || !recipientPhone.trim())) { setNotice("Completa qué vas a enviar y el nombre y teléfono de quien recibe."); return; }
                  setBookingBusy(true); setNotice("");
                  try {
                    await createRideFromQuote({ session, quoteId: fareQuote.id, pickup: pickupCoordinates, destination: destinationCoordinates, paymentMethod, ...(isParcelService ? { packageDetails: { description: packageDescription.trim(), pickup_instructions: pickupInstructions.trim(), delivery_instructions: deliveryInstructions.trim(), recipient_name: recipientName.trim(), recipient_phone: recipientPhone.trim() } } : {}) });
                    setNotice("Estamos buscando al conductor disponible más cercano. Te avisaremos cuando acepte.");
                    setCustomerRide(await loadCustomerActiveRide(session));
                    setFareQuote(null);
                    if (isParcelService) { setPackageDescription(""); setPickupInstructions(""); setDeliveryInstructions(""); setRecipientName(""); setRecipientPhone(""); }
                  } catch (error) { setNotice(toSpanishMessage(error, "No se pudo solicitar este viaje.")); }
                  finally { setBookingBusy(false); }
                }}>{bookingBusy ? "Buscando conductor…" : "Confirmar y solicitar"}<Icon name="arrow" size={18}></Icon></button>
              </div>}
            </section>}
            {service !== "taxi" && pickupCoordinates && destinationCoordinates && !customerRide?.driver_user_id && !["accepted", "driver_arriving", "in_progress"].includes(customerRide?.status ?? "") && <section aria-label="Precio del servicio" className="taxi-category-picker taxi-booking-options">
              <div className="taxi-booking-heading">
                <strong>{selected.name}</strong>
                <small>Precio calculado para el recorrido seleccionado.</small>
              </div>
              {quoteLoading && <div className="taxi-quotes-loading" role="status">Calculando precio y distancia para tu recorrido…</div>}
              <article className="taxi-category-option selected" aria-live="polite">
                <span className="taxi-category-name">{selected.name}</span>
                <small>{selected.subtitle}</small>
                <span className="taxi-category-distance">{fareQuote ? (fareQuote.distance_meters / 1000).toFixed(1) + " km de recorrido" : (quoteLoading ? "Calculando…" : "Precio no disponible")}</span>
                <strong className="taxi-category-price">{fareQuote ? new Intl.NumberFormat(locale, { style: "currency", currency: fareQuote.currency_code, maximumFractionDigits: fareQuote.currency_exponent }).format(fareQuote.amount_minor / (10 ** fareQuote.currency_exponent)) : "—"}</strong>
              </article>
              <div className="taxi-payment-picker">
                <strong>¿Cómo deseas pagar?</strong>
                <div role="group" aria-label="Forma de pago" className="taxi-payment-options">
                  <button type="button" aria-pressed={paymentMethod==="cash"} className={paymentMethod==="cash" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("cash")}>
                    <Icon name="user" size={18}/> Efectivo
                  </button>
                  <button type="button" aria-pressed={paymentMethod==="bank_transfer"} className={paymentMethod==="bank_transfer" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("bank_transfer")}>
                    <Icon name="check" size={18}/> Transferencia
                  </button>
                  {millasAccount?.enabled && millasAccount.redemption_enabled && millasAccount.currency_code?.toUpperCase() === fareQuote?.currency_code.toUpperCase() && <button type="button" disabled={!canPayWithMiles} aria-pressed={paymentMethod==="millas"} className={paymentMethod==="millas" ? "taxi-payment-option selected" : "taxi-payment-option"} onClick={()=>setPaymentMethod("millas")}>
                    <Icon name="check" size={18}/> Ober Millas
                  </button>}
                </div>
                {millasAccount?.enabled && millasAccount.redemption_enabled && <small style={{display:"block",marginTop:8,color:"#b9c4d0"}}>Saldo: {Number(millasAccount.balance).toLocaleString("es-NI",{maximumFractionDigits:4})} millas{fareQuote ? " · Este viaje requiere " + Number(quoteMilesCost).toLocaleString("es-NI",{maximumFractionDigits:4}) + " millas" : ""}{!canPayWithMiles && fareQuote ? " · Saldo insuficiente o moneda no compatible" : ""}</small>}
              </div>
              {fareQuote && <div className="taxi-booking-submit">
                <button className="main-cta fare-confirmation-cta" disabled={bookingBusy || quoteLoading || !pickupCoordinates || !destinationCoordinates} onClick={async () => {
                  if (!session) { setAuthMode("signup"); setAuthMessage(""); setAuthOpen(true); setNotice("Crea tu cuenta para continuar. Tus direcciones permanecerán guardadas."); return; }
                  if (!fareQuote || new Date(fareQuote.expires_at).getTime() <= Date.now()) {
                    setFareQuote(null);
                    setNotice("La cotización venció. Espera a que Ober calcule el precio actualizado.");
                    return;
                  }
                  setBookingBusy(true); setNotice("");
                  try {
                    await createRideFromQuote({ session, quoteId: fareQuote.id, pickup: pickupCoordinates, destination: destinationCoordinates, paymentMethod });
                    setNotice("Estamos buscando al conductor disponible más cercano. Te avisaremos cuando acepte.");
                    setCustomerRide(await loadCustomerActiveRide(session));
                    setFareQuote(null);
                  } catch (error) { setNotice(toSpanishMessage(error, "No se pudo solicitar este servicio.")); }
                  finally { setBookingBusy(false); }
                }}>{bookingBusy ? "Buscando conductor…" : "Confirmar y solicitar"}<Icon name="arrow" size={18}></Icon></button>
              </div>}
            </section>}
            <fieldset disabled={Boolean(session) && adminStatus !== "none"} className="ober-inspection-controls">
            {!session && pickupCoordinates && destinationCoordinates && <div role="status" aria-live="polite" style={{ margin: "14px 0", padding: "15px 16px", borderRadius: 13, border: "1px solid rgba(183,245,44,.5)", background: "rgba(183,245,44,.09)", color: "#f2f8e9" }}><strong style={{ display: "block", fontSize: 16, lineHeight: 1.35 }}>¡Ya casi tienes tu viaje!</strong><p style={{ margin: "6px 0 0", fontSize: 15, lineHeight: 1.55, color: "#d5dfce" }}>Para solicitar tu conductor, crea tu cuenta gratuita. Al terminar volverás a esta pantalla con tus direcciones guardadas.</p></div>}
                        {session && customerRide && <article style={{ marginTop: 16, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(139,211,255,.25)" }}>
              <span className="panel-eyebrow">TU VIAJE ACTUAL</span>
              <h3 style={{ margin: "6px 0 10px" }}>{statusLabel(customerRide.status)}</h3>
              <p style={{ fontSize: 13, margin: "4px 0" }}>Recogida: {customerRide.pickup_label}</p>
              <p style={{ fontSize: 13, margin: "4px 0 8px" }}>Destino: {customerRide.destination_label}</p>
              {customerRide.estimated_fare_minor != null && <p style={{ fontSize: 14, fontWeight: 750, margin: "4px 0 12px" }}>Precio aceptado: {new Intl.NumberFormat(locale, { style: "currency", currency: customerRide.currency_code || currencyCode, maximumFractionDigits: customerRide.currency_exponent ?? 2 }).format(customerRide.estimated_fare_minor / (10 ** (customerRide.currency_exponent ?? 2)))}</p>}
              {["requested", "searching"].includes(customerRide.status) && <p role="status" style={{ margin: "10px 0", color: "#b9c4d0", fontSize: 13 }}>Buscando al conductor disponible más cercano. La solicitud se ofrece a un conductor a la vez; si no responde, Ober pasa al siguiente.</p>}
              {customerRide.status === "no_driver" && <section style={{ margin: "12px 0", padding: 14, borderRadius: 12, border: "1px solid rgba(245,198,107,.45)", background: "rgba(120,83,20,.16)" }}>
                <p role="alert" style={{ margin: "0 0 12px", color: "#f5c66b", fontSize: 13, lineHeight: 1.55 }}>{customerRide.payment_method === "bank_transfer" ? "No hay choferes disponibles que acepten pagos por transferencia en este momento. Puedes cambiar el método de pago a efectivo y conservar este mismo viaje, con su destino y tarifa, o intentarlo más tarde." : "No encontramos un chofer disponible en este momento. Puedes intentarlo más tarde."}</p>
                {customerRide.payment_method === "bank_transfer" && <button type="button" className="main-cta" disabled={paymentMethodSwitchBusy || driverActionBusy} onClick={async () => {
                  if (!session) return;
                  setPaymentMethodSwitchBusy(true);
                  setNotice("");
                  try {
                    await retryRideWithCash({ session, rideId: customerRide.id });
                    setPaymentMethod("cash");
                    const updatedRide = await loadCustomerActiveRide(session);
                    setCustomerRide(updatedRide);
                    setNotice(updatedRide?.status === "no_driver"
                      ? "Cambiamos el método a efectivo y conservamos tu destino y tarifa, pero todavía no hay chofer disponible. Puedes intentarlo más tarde."
                      : "Método cambiado a efectivo. Conservamos tu viaje, destino y tarifa; estamos buscando un chofer.");
                  } catch (error) {
                    setNotice(toSpanishMessage(error, "No se pudo cambiar el método de pago. Inténtalo nuevamente."));
                  } finally { setPaymentMethodSwitchBusy(false); }
                }}>{paymentMethodSwitchBusy ? "Cambiando método…" : "Cambiar a efectivo y conservar mi viaje"}</button>}
                <button type="button" className="sign-in cancel-trip-button ride-cancel-action" disabled={driverActionBusy || paymentMethodSwitchBusy} onClick={async () => {
                  if (!session) return;
                  setDriverActionBusy(true);
                  setNotice("");
                  try {
                    await transitionRide({ session, rideId: customerRide.id, action: "cancel" });
                    cancelledRideIdsRef.current.add(customerRide.id);
                    setCustomerRide(null);
                    setFareQuote(null);
                    setDestination("");
                    setDestinationCoordinates(null);
                    setDestinationSearchBias(null);
                    setNotice("Solicitud cerrada. Eliminamos el destino; cuando quieras volver a intentarlo, selecciona uno nuevo.");
                  } catch (error) {
                    setNotice(toSpanishMessage(error, "No se pudo cerrar la solicitud. Inténtalo nuevamente."));
                  } finally { setDriverActionBusy(false); }
                }}>{driverActionBusy ? "CERRANDO SOLICITUD…" : "CERRAR SOLICITUD"}</button>
              </section>}
              {customerRide.status === "driver_arriving" && <div role="alert" aria-live="assertive" style={{ margin: "12px 0", padding: 15, borderRadius: 12, border: "1px solid rgba(134,239,172,.55)", background: "rgba(20,83,45,.28)", color: "#dcfce7" }}>
                <strong style={{ display: "block", fontSize: 16 }}>¡Tu conductor ya llegó!</strong>
                <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.5 }}>Está afuera, en el punto de recogida, esperándote. Revisa los datos y el vehículo del conductor para identificarlo.</p>
              </div>}
              {customerRide.status === "accepted" && <p role="status" style={{ margin: "10px 0", color: "#bfdbfe", fontSize: 13 }}>Tu conductor aceptó el viaje y se dirige al punto de recogida.</p>}
              {customerRide.driver_details && <div style={{ margin: "14px 0", padding: 14, borderRadius: 12, background: "#101b27", border: "1px solid rgba(139,211,255,.25)" }}>
                {customerRide.driver_details.vehicle_side_photo_url && <img src={customerRide.driver_details.vehicle_side_photo_url} alt="Vista lateral del vehículo asignado" style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 9, marginBottom: 10 }}></img>}
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  {customerRide.driver_details.profile_photo_url && <img src={customerRide.driver_details.profile_photo_url} alt="Foto del chofer" style={{ width: 58, height: 58, borderRadius: "50%", objectFit: "cover" }}></img>}
                  <div><strong>{customerRide.driver_details.display_name}</strong><small style={{ display: "block", color: "#b9c4d0" }}>Chofer Ober · ★ {customerRide.driver_details.rating ?? "Nuevo"} · {customerRide.driver_details.completed_trips} viajes</small></div>
                </div>
                {customerRide.driver_details.vehicle && <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center" }}>
                  {customerRide.driver_details.vehicle_photo_url && <img src={customerRide.driver_details.vehicle_photo_url} alt="Vehículo asignado" style={{ width: 84, height: 62, borderRadius: 8, objectFit: "cover" }}></img>}
                  <div><b>{[customerRide.driver_details.vehicle.make, customerRide.driver_details.vehicle.model, customerRide.driver_details.vehicle.model_year].filter(Boolean).join(" ")}</b><small style={{ display: "block", color: "#b9c4d0" }}>{customerRide.driver_details.vehicle.color} · {customerRide.driver_details.vehicle.registration_number}</small></div>
                </div>}
                {customerRide.eta_minutes != null && <p style={{ margin: "12px 0 4px", fontWeight: 700 }}>Llegada estimada al punto de recogida: {customerRide.eta_minutes} min</p>}
                {(customerRide.driver_details.payment_methods ?? []).length > 0 && <div style={{ marginTop: 10 }}><b>Métodos de pago del chofer</b>{customerRide.driver_details.payment_methods!.map(method=><small key={method.id} style={{ display: "block", color: "#cbd5e1", marginTop: 4 }}>{method.name}{method.account_number ? ` · ${method.account_number}` : ""}</small>)}</div>}
              </div>}
              {customerRide.payment_method === "cash" && (customerRide.driver_details?.payment_methods ?? []).length > 0 && ["accepted", "driver_arriving", "in_progress"].includes(customerRide.status) && (customerRide.payment_status ?? "unpaid") === "unpaid" && <section style={{ marginTop: 14, padding: 13, borderRadius: 11, border: "1px solid #64748b", background: "#111d2b", color: "#e2e8f0" }}>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, lineHeight: 1.5, cursor: paymentMethodSwitchBusy ? "wait" : "pointer" }}>
                  <input type="checkbox" checked={showAlternativePaymentMethods} disabled={paymentMethodSwitchBusy} onChange={(event) => setShowAlternativePaymentMethods(event.target.checked)} style={{ width: 18, height: 18, marginTop: 1, accentColor: "#d9ff54" }} />
                  <span><strong>¿Deseas pagar por transferencia, billetera digital, cripto u otro método en lugar de efectivo?</strong><small style={{ display: "block", color: "#b9c4d0", marginTop: 3 }}>Puedes cambiar el método de pago durante el viaje y enviar el comprobante al conductor.</small></span>
                </label>
                {showAlternativePaymentMethods && <label style={{ display: "grid", gap: 7, marginTop: 12, fontSize: 12, fontWeight: 700 }}>
                  Selecciona el método de pago del conductor
                  <select disabled={paymentMethodSwitchBusy} defaultValue="" onChange={async (event) => {
                    const methodId = event.currentTarget.value;
                    if (!methodId || !session) return;
                    setPaymentMethodSwitchBusy(true);
                    setNotice("");
                    try {
                      await changeRidePaymentMethod({ session, rideId: customerRide.id, paymentMethodId: methodId });
                      setCustomerRide(await loadCustomerActiveRide(session));
                      setShowAlternativePaymentMethods(false);
                      setPaymentProofPath("");
                      setPaymentProofSent(false);
                      setNotice("Método de pago cambiado correctamente. Cuando el viaje esté en curso podrás adjuntar y enviar el comprobante al conductor.");
                    } catch (error) { setNotice(toSpanishMessage(error, "No se pudo cambiar el método de pago.")); }
                    finally { setPaymentMethodSwitchBusy(false); }
                  }} style={{ width: "100%", padding: 11, borderRadius: 9, border: "1px solid #64748b", background: "#0b1420", color: "white" }}>
                    <option value="">Elige una cuenta o billetera…</option>
                    {(customerRide.driver_details?.payment_methods ?? []).map((method) => <option key={method.id} value={method.id}>{method.name}{method.account_number ? " · " + method.account_number : ""}</option>)}
                  </select>
                  {paymentMethodSwitchBusy && <small role="status">Actualizando método de pago…</small>}
                </label>}
              </section>}
              {customerRide.payment_method === "bank_transfer" && <section style={{ marginTop: 14, padding: 13, borderRadius: 11, border: "1px solid #64748b", background: "#111d2b" }}>
                <b>Pago bancario o financiero</b>
                {(customerRide.driver_details?.payment_methods ?? []).map((method) => <p key={method.id} style={{ margin: "8px 0", fontSize: 12, color: "#dbeafe" }}><strong>{method.name}</strong>{customerRide.payment_method_id === method.id ? " · MÉTODO SELECCIONADO" : ""}{method.account_name ? ` · ${method.account_name}` : ""}{method.account_number ? ` · Cuenta: ${method.account_number}` : ""}{method.instructions ? ` · ${method.instructions}` : ""}</p>)}
                {customerRide.payment_status === "pending_review" && <p role="status" style={{ color: "#fbbf24", fontSize: 12 }}>Comprobante enviado correctamente. El viaje seguirá activo hasta que el conductor valide el pago.</p>}
                {customerRide.payment_status === "rejected" && <p role="alert" style={{ color: "#fca5a5", fontSize: 12 }}>El conductor rechazó el comprobante. Puedes enviar uno nuevo.</p>}
                {customerRide.payment_status === "paid" && <p role="status" style={{ color: "#86efac", fontSize: 12 }}>Pago bancario o financiero validado por el conductor. Viaje completado.</p>}
                {customerRide.status === "in_progress" && ["unpaid", "rejected"].includes(customerRide.payment_status ?? "unpaid") && <div style={{ display: "grid", gap: 9, marginTop: 10, fontSize: 12, color: "#e2e8f0" }}>
                  <label className="payment-proof-upload"><span>Subir archivo del comprobante (imagen o PDF)</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={paymentProofBusy} onChange={async (event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      if (!file || !session) return;
                      if (file.size > 12 * 1024 * 1024) { setNotice("El comprobante no puede superar 12 MB."); input.value = ""; return; }
                      setPaymentProofBusy(true); setNotice(""); setPaymentProofSent(false); setPaymentProofPath("");
                      try {
                        const path = await uploadRidePaymentProof({ session, rideId: customerRide.id, file });
                        setPaymentProofPath(path);
                        setNotice("Comprobante cargado correctamente. Presiona ENVIAR COMPROBANTE para remitirlo al conductor.");
                      } catch (error) { setNotice(toSpanishMessage(error, "No se pudo cargar el comprobante.")); }
                      finally { setPaymentProofBusy(false); input.value = ""; }
                    }} />
                  </label>
                  {paymentProofBusy && <small>Subiendo comprobante…</small>}
                  {paymentProofPath && <p role="status" style={{ margin: 0, color: "#86efac", fontWeight: 750 }}>✓ Comprobante cargado correctamente y listo para enviar.</p>}
                  <button type="button" className="main-cta" disabled={paymentProofBusy || !paymentProofPath || paymentProofSent} onClick={async () => {
                    if (!session || !paymentProofPath) return;
                    setPaymentProofBusy(true); setNotice("");
                    try {
                      await submitRidePaymentProof({ session, rideId: customerRide.id, proofPath: paymentProofPath });
                      setPaymentProofSent(true);
                      setCustomerRide(await loadCustomerActiveRide(session));
                      setNotice("✓ Comprobante enviado correctamente. El viaje seguirá activo hasta que el conductor valide el pago.");
                    } catch (error) { setNotice(toSpanishMessage(error, "No se pudo enviar el comprobante.")); }
                    finally { setPaymentProofBusy(false); }
                  }}>{paymentProofSent || customerRide.payment_status === "pending_review" ? "✓ COMPROBANTE ENVIADO" : paymentProofBusy ? "ENVIANDO…" : "ENVIAR COMPROBANTE"}</button>
                </div>}
                {customerRide.status === "in_progress" && customerRide.payment_status === "pending_review" && <button type="button" className="main-cta" disabled>✓ COMPROBANTE ENVIADO · EN REVISIÓN</button>}
                {customerRide.status !== "in_progress" && customerRide.payment_status !== "paid" && <small style={{ color: "#cbd5e1" }}>Podrás adjuntar el comprobante cuando el viaje esté en curso.</small>}
              </section>}
              <small style={{ color: "#b9c4d0" }}>El estado y la ubicación del conductor se sincronizan en vivo. Si la conexión se interrumpe, Ober vuelve a consultar automáticamente.</small>
              {canCustomerCancelRide(customerRide.status) && customerRide.status !== "no_driver" && <div style={{ marginTop: 14, padding: 12, borderRadius: 10, border: "1px solid rgba(248,113,113,.35)", background: "rgba(127,29,29,.12)" }}>
                <button type="button" className="sign-in cancel-trip-button ride-cancel-action" disabled={driverActionBusy} aria-label="Cancelar viaje" onClick={async () => {
                  if (!session || !window.confirm("¿Deseas cancelar este viaje? Se notificará al conductor y el viaje dejará de estar activo.")) return;
                  setDriverActionBusy(true);
                  setNotice("");
                  try {
                    await transitionRide({ session, rideId: customerRide.id, action: "cancel" });
                    if (customerRide.status === "no_driver" && customerRide.payment_method === "bank_transfer") {
                      setPaymentMethod("cash");
                      setNotice("No había choferes disponibles para transferencia en tu zona. Seleccionamos efectivo; confirma el método y vuelve a solicitar tu viaje.");
                    } else {
                      setNotice("Tu viaje fue cancelado correctamente. Puedes solicitar otro cuando quieras.");
                    }
                    cancelledRideIdsRef.current.add(customerRide.id);
                    setCustomerRide(null);
                  } catch (error) {
                    // Keep the ride on screen and show its real state (for example, already started).
                    setNotice(toSpanishMessage(error, "No se pudo cancelar el viaje. Inténtalo nuevamente."));
                    void loadCustomerActiveRide(session).then((ride) => setCustomerRide(withoutCancelledRide(ride, cancelledRideIdsRef.current))).catch(() => undefined);
                  }
                  finally { setDriverActionBusy(false); }
                }}>{driverActionBusy ? "Cancelando viaje…" : "Cancelar viaje"}</button>
                <small style={{ display: "block", marginTop: 7, color: "#fecaca", fontSize: 12, lineHeight: 1.45 }}>
                  {customerRide.driver_user_id
                    ? "Si ya no deseas realizar este viaje, puedes cancelarlo antes de que el conductor lo inicie. El conductor será notificado."
                    : "Si ya no necesitas el servicio, puedes cancelar esta solicitud mientras buscamos un conductor."}
                </small>
              </div>}
            </article>}

            {session && pendingDriverRating && (!customerRide || customerRide.status === "no_driver") && <section aria-label="Calificar conductor" style={{ marginTop: 16, padding: 18, borderRadius: 14, background: "linear-gradient(145deg,#14251a,#0b1420)", border: "1px solid rgba(217,255,84,.45)", color: "#f4f7f1" }}>
              <span className="panel-eyebrow">SERVICIO COMPLETADO</span>
              <h3 style={{ margin: "7px 0 5px", fontSize: 20 }}>¿Cómo estuvo tu servicio?</h3>
              <p style={{ margin: "0 0 14px", fontSize: 13, color: "#cbd5c1" }}>Califica a {pendingDriverRating.driver_name}. Tu opinión ayuda a otros usuarios a elegir con confianza.</p>
              <div role="group" aria-label="Calificación de 1 a 5 estrellas" style={{ display: "flex", justifyContent: "center", gap: 8, margin: "12px 0 16px" }}>
                {[1,2,3,4,5].map((star) => <button key={star} type="button" aria-label={star + " estrellas"} aria-pressed={ratingStars === star} onClick={() => setRatingStars(star)} style={{ border: 0, background: "transparent", color: star <= ratingStars ? "#facc15" : "#64748b", fontSize: 38, lineHeight: 1, padding: 3, cursor: "pointer" }}>★</button>)}
              </div>
              <label style={{ display: "grid", gap: 7, fontSize: 12, fontWeight: 700 }}>
                Comentario (opcional)
                <textarea value={ratingComment} onChange={(event) => setRatingComment(event.target.value.slice(0,500))} maxLength={500} rows={3} placeholder="Cuéntanos brevemente cómo fue la atención…" style={{ width: "100%", boxSizing: "border-box", resize: "vertical", padding: 11, borderRadius: 9, border: "1px solid #52634b", background: "#0b1420", color: "#fff", font: "inherit" }} />
              </label>
              <small style={{ display: "block", textAlign: "right", color: "#aeb9aa", marginTop: 4 }}>{ratingComment.length}/500</small>
              <button type="button" disabled={ratingBusy || ratingStars === 0} onClick={async () => {
                if (!session || !pendingDriverRating || ratingStars < 1) return;
                setRatingBusy(true);
                setNotice("");
                try {
                  await submitDriverRating({ session, rideId: pendingDriverRating.ride_id, rating: ratingStars, comment: ratingComment });
                  setPendingDriverRating(null);
                  setRatingStars(0);
                  setRatingComment("");
                  setNotice("¡Gracias! Tu calificación fue guardada y ya forma parte de la reputación del conductor.");
                } catch (error) {
                  setNotice(toSpanishMessage(error, "No se pudo guardar tu calificación. Inténtalo nuevamente."));
                } finally { setRatingBusy(false); }
              }} style={{ width: "100%", minHeight: 48, marginTop: 12, border: 0, borderRadius: 10, background: ratingStars > 0 ? "#d9ff54" : "#536047", color: "#17200d", fontWeight: 900, cursor: ratingStars > 0 ? "pointer" : "not-allowed" }}>{ratingBusy ? "GUARDANDO CALIFICACIÓN…" : "ENVIAR CALIFICACIÓN"}</button>
            </section>}
            </fieldset>
            {!session && <p className="inline-notice">Iniciar sesión is required to request a quote and book.</p>}
            {marketCatalog.countries.length === 0 && !marketLoading && <p className="inline-notice">Todavía no hay mercados habilitados. Ober no calculará ni cobrará tarifas hasta que se configure un país, una ciudad y sus tarifas.</p>}
            <div className="panel-foot"><Icon name="shield" size={14}></Icon> Precios claros desde el inicio. Socios verificados. Atención que te acompaña.</div>
            {(pickupCoordinates || destinationCoordinates) && <p className="inline-notice">{pickupCoordinates ? "Recogida seleccionada" : "Selecciona la recogida"} · {destinationCoordinates ? "Destino seleccionado" : "Selecciona el destino"}</p> }
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}

          {activeView === "driver" && <div className="action-panel partner-panel" id="partner">
            {hasDriverAccess && <div style={{display:"flex",justifyContent:"flex-end",marginBottom:12}}>
              <button className="sign-in" type="button" disabled={driverAvailabilityBusy} onClick={() => void switchToUserMode()}>
                <Icon name="user" size={16}></Icon> Cambiar a modo usuario
              </button>
            </div>}
            <DriverOperations mode="driver" session={session}></DriverOperations>
            <span className="panel-eyebrow">TU CAMINO. TUS REGLAS.</span><h2>Haz que cada kilómetro cuente.</h2>
            <p>Únete a una plataforma que permite a los conductores independientes trabajar con flexibilidad, consultar sus ganancias con claridad y crecer ofreciendo distintos servicios.</p>
            <div className="benefit-rows"><span><Icon name="check" size={16}></Icon> Elige los servicios que ofreces</span><span><Icon name="check" size={16}></Icon> Controla tus viajes y ganancias con transparencia</span><span><Icon name="check" size={16}></Icon> Un perfil para distintos tipos de vehículos</span></div>
            <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
              <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Legal name
                <input value={driverLegalName} onChange={(event) => setDriverLegalName(event.target.value)} maxLength={120} placeholder="Tu nombre legal completo" style={{ padding: 12, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}></input>
              </label>
              <div className="market-detected" role="status"><Icon name="globe" size={14}></Icon> Mercado detectado: {marketCatalog.cities.find((city) => city.id === cityId)?.name ? `${marketCatalog.cities.find((city) => city.id === cityId)?.name}, ` : ""}{marketContext?.country?.name || countryCode} · {currencyCode}</div>
              <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Servicio
                <select value={driverService} onChange={(event) => setDriverService(event.target.value as OberServiceCode)} style={{ padding: 12, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                  <option value="taxi">Ober Taxi</option><option value="moto_taxi">Ober Moto</option><option value="delivery">Ober Entregas</option><option value="package">Ober Envíos</option>
                </select>
              </label>
            </div>
            <button className="main-cta" disabled={driverApplicationBusy || !countryCode || !driverLegalName.trim()} onClick={async () => {
              if (!session) { setAuthMode("signin"); setAuthOpen(true); setNotice("Inicia sesión para enviar una solicitud de conductor."); return; }
              setDriverApplicationBusy(true); setNotice("");
              try {
                const { url: baseUrl, key: publicKey } = supabaseConfig();
                const response = await fetch(baseUrl + "/functions/v1/submit-driver-application", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", apikey: publicKey, Authorization: "Bearer " + session.access_token },
                  body: JSON.stringify({ legal_name: driverLegalName, country_code: countryCode, city_id: cityId || null, service_code: driverService }),
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || "No se pudo enviar la solicitud de conductor.");
                setNotice("Solicitud enviada. Tu perfil permanecerá inactivo hasta que Ober revise y apruebe tus datos.");
              } catch (error) { setNotice(toSpanishMessage(error, "No se pudo enviar la solicitud de conductor.")); }
              finally { setDriverApplicationBusy(false); }
            }}>{driverApplicationBusy ? "Enviando solicitud…" : "Solicitar registro como conductor"}<Icon name="arrow" size={18}></Icon></button>
            {!session && <p className="inline-notice">Inicia sesión para enviar tu solicitud de conductor.</p>}
            {!session && <p className="inline-notice">Inicia sesión para acceder a tu panel de conductor.</p>}
            {session && <section style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid rgba(255,255,255,.12)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <div><span className="panel-eyebrow">PANEL DEL CONDUCTOR</span><h3 style={{ margin: "6px 0 12px" }}>Tus viajes</h3></div>
                <span className="inline-notice">{driverDashboardBusy ? "Cargando…" : "Actualización automática · 10 s"}</span>
              </div>
              {!driverDashboard?.approved && <p className="inline-notice">Tu perfil de conductor aún no está aprobado. Ober debe revisar tu solicitud y verificar tu vehículo antes de que puedas recibir viajes.</p>}
              {driverDashboard?.approved && <>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "10px 0" }}>
                  <p className="inline-notice" style={{ margin: 0 }}>Estado: {statusLabel(driverDashboard.profile?.availability_status)} · Viajes completados: {driverDashboard.profile?.completed_trips ?? 0}</p>
                  {!driverDashboard.active_ride && <button className="main-cta" type="button" disabled={driverAvailabilityBusy} onClick={() => void toggleDriverAvailability()}>
                    {driverAvailabilityBusy ? "Actualizando…" : driverDashboard.profile?.availability_status === "available" ? "Desconectarse" : "Conectarse y recibir viajes"}
                  </button>}
                </div>
                <p className="inline-notice">Radio de asignación cercano: {driverDashboard.driver_dispatch_radius_km ?? 25} km · GPS en tiempo real</p>
                {!driverDashboard.can_receive_rides && <p className="inline-notice" role="alert">{toSpanishMessage(driverDashboard.wallet_message, "Tu saldo Ober está agotado. Recarga para volver a recibir viajes.")}</p>}
                {marketContext?.accepted_driver_currency_codes && marketContext.accepted_driver_currency_codes.length > 0 && <label style={{ display: "grid", gap: 6, color: "#b9c4d0", fontSize: 12, margin: "12px 0" }}>Moneda en la que puedes cobrar
                  <select value={driverDashboard.profile?.payout_currency_code || marketContext.accepted_driver_currency_codes[0]} onChange={async (event) => {
                    try {
                      await setDriverCurrency(session!, event.target.value);
                      setDriverDashboard((current) => current?.profile ? { ...current, profile: { ...current.profile, payout_currency_code: event.target.value, accepted_currency_codes: [event.target.value] } } : current);
                      setNotice("Moneda de cobro actualizada.");
                    } catch (error) { setNotice(toSpanishMessage(error, "No se pudo guardar la moneda.")); }
                  }} style={{ padding: 11, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                    {marketContext.accepted_driver_currency_codes.map((code) => <option key={code} value={code}>{code}</option>)}
                  </select>
                </label>}
                {driverDashboard.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved").length > 0 && <label style={{ display: "grid", gap: 6, color: "#b9c4d0", fontSize: 12, margin: "12px 0" }}>Vehículo para aceptar viajes
                  <select value={selectedVehicleId} onChange={(event) => setSelectedVehicleId(event.target.value)} style={{ padding: 11, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                    {driverDashboard.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved").map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{[vehicle.make, vehicle.model, vehicle.vehicle_type].filter(Boolean).join(" · ")}</option>)}
                  </select>
                </label>}
                {driverDashboard.active_ride ? <article style={{ padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(139,211,255,.25)", margin: "12px 0" }}>
                  <strong>Viaje activo · {statusLabel(driverDashboard.active_ride.status)}</strong>
                  <p style={{ margin: "10px 0 4px", fontSize: 13 }}>Recogida: {driverDashboard.active_ride.pickup_label}</p>
                  <p style={{ margin: "4px 0 12px", fontSize: 13 }}>Destino: {driverDashboard.active_ride.destination_label}</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {["accepted", "driver_arriving", "in_progress"].includes(driverDashboard.active_ride.status) && <button className="main-cta" onClick={() => {
                      try {
                        window.open(getGoogleMapsNavigationUrl(driverDashboard.active_ride!), "_blank", "noopener,noreferrer");
                      } catch (error) {
                        setNotice(toSpanishMessage(error, "No se pudo abrir Google Maps."));
                      }
                    }}>↗ {driverDashboard.active_ride.status === "in_progress" ? "Navegar al destino" : "Navegar al punto de recogida"}</button>}
                    {driverDashboard.active_ride.status === "accepted" && <button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "arrive")}>{driverActionBusy ? "Actualizando…" : "Ya llegué, estoy afuera"}</button>}
                    {driverDashboard.active_ride.status === "driver_arriving" && <><p role="status" style={{ flexBasis: "100%", margin: "4px 0", color: "#86efac", fontSize: 13 }}>✓ Avisamos al pasajero que ya estás afuera. Cuando esté listo, inicia el viaje.</p><button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "start")}>Iniciar viaje</button></>}
                    {driverDashboard.active_ride.status === "in_progress" && <button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "complete")}>Completar viaje</button>}
                    {canDriverCancelRide(driverDashboard.active_ride.status) && <button className="sign-in" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "cancel")}>Cancelar</button>}
                  </div>
                </article> : <div>
                  <strong>Viajes disponibles ({driverDashboard.available_rides.length})</strong>
                  {driverDashboard.available_rides.length === 0 && <p className="inline-notice">No hay viajes disponibles en tus mercados y servicios aprobados en este momento.</p>}
                  {driverDashboard.available_rides.map((ride) => <article key={ride.id} style={{ padding: 14, borderRadius: 12, background: "#0b1420", border: "1px solid rgba(139,211,255,.28)", marginTop: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><strong>{statusLabel(ride.service_code)}</strong><small>{new Date(ride.requested_at).toLocaleTimeString("es-NI")}</small></div>
                    <p style={{ fontSize: 13, margin: "8px 0 4px" }}>Recogida: {ride.pickup_label}</p>
                    <p style={{ fontSize: 13, margin: "4px 0 8px" }}>Destino: {ride.destination_label}</p>
                    <p className="inline-notice" style={{ margin: "4px 0 12px" }}>Solicitud prioritaria · {Number(ride.offer_distance_km ?? 0).toFixed(1)} km de distancia · Responde antes de {ride.offer_expires_at ? new Date(ride.offer_expires_at).toLocaleTimeString("es-NI") : "que venza la oferta"}</p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <button className="main-cta" disabled={driverActionBusy || !selectedVehicleId} onClick={() => runDriverAction(ride.id, "accept")}>Aceptar viaje<Icon name="arrow" size={16}></Icon></button>
                      <button className="sign-in" disabled={driverActionBusy} onClick={() => runDriverAction(ride.id, "decline")}>Rechazar oferta</button>
                    </div>
                  </article>)}
                </div>}
              </>}
            </section>}
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}

          {activeView === "admin" && <div className="ober-admin-workspace">
            <OberAdminDashboard session={session}></OberAdminDashboard>
          </div>}
        </div>

        {activeView === "rider" && <div className="hero-map-column">
          <LiveMap
            // Keep the rider GPS camera active while searching; once a driver is
            // assigned, let the existing map follow the live vehicle instead.
            autoTrack={adminStatus === "none" && !customerRide?.driver_user_id}
            onlineDrivers={onlineDrivers}
            // Before pickup, route from the driver's latest GPS position to the
            // passenger pickup. Once the trip starts, show pickup-to-destination.
            origin={customerRide?.driver_user_id
              ? customerRide.status === "in_progress"
                ? { label: customerRide.pickup_label, latitude: Number(customerRide.pickup_latitude), longitude: Number(customerRide.pickup_longitude) }
                : customerDriverLocation
                  ? { label: "Ubicación actual del chofer", latitude: customerDriverLocation.latitude, longitude: customerDriverLocation.longitude }
                  : { label: customerRide.pickup_label, latitude: Number(customerRide.pickup_latitude), longitude: Number(customerRide.pickup_longitude) }
              : null}
            destination={customerRide?.driver_user_id
              ? customerRide.status === "in_progress"
                ? { label: customerRide.destination_label, latitude: Number(customerRide.destination_latitude), longitude: Number(customerRide.destination_longitude) }
                : { label: customerRide.pickup_label, latitude: Number(customerRide.pickup_latitude), longitude: Number(customerRide.pickup_longitude) }
              : null}
            driver={customerDriverLocation && customerRide?.driver_user_id ? { id: customerRide.driver_user_id, label: "Conductor Ober", latitude: customerDriverLocation.latitude, longitude: customerDriverLocation.longitude, vehicleType: customerRide.service_code } : null}
          ></LiveMap>
        </div>}
      </section>

      <section className="promise-strip" id="promise">
        <div><Icon name="shield" size={21}></Icon><span><b>La seguridad es lo primero</b><small>Confianza en cada paso</small></span></div>
        <div><Icon name="globe" size={21}></Icon><span><b>Diseñado para todo el mundo</b><small>Moneda, idioma y horario locales</small></span></div>
        <div><Icon name="clock" size={21}></Icon><span><b>Tu tiempo importa</b><small>Viajes claros, menos obstáculos</small></span></div>
      </section>
      <footer className="site-footer"><span>© {new Date().getFullYear()} Ober Mobility</span><span>Mucho más que movilidad.</span><span className="preview-label"><i></i> Vista previa de la aplicación</span></footer>
    </main>
  );
}
