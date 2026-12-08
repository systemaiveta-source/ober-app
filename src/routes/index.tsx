import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { fetchIsSuperAdmin, resolveView, type AdminStatus } from "../lib/roles";
import { getCurrentSession, signInWithPassword, signOut, signUpWithPassword, supabaseConfig, type OberSession } from "../lib/auth";
import { createFileRoute } from "@tanstack/react-router";
import { LiveMap } from "../components/LiveMap";
import { LanguageSelector } from "../components/LanguageSelector";
import { getPreferredLocale } from "../lib/locale";
import { OberAdminDashboard } from "../components/OberAdminDashboard";
import { DriverOperations } from "../components/DriverOperations";
import { AddressSearch, type SelectedLocation } from "../components/AddressSearch";
import { createRideFromQuote, loadMarketCatalog, loadMarketContext, loadDriverDashboard, loadCustomerActiveRide, loadAdminFareRates, saveAdminFareRate, requestFareQuote, transitionRide, getGoogleMapsNavigationUrl, loadAdminMarketSettings, saveAdminMarketSettings, createAdminFareRate, saveProfileLocale, setDriverCurrency, setDriverAvailability, updateDriverLocation, type AdminFareRate, type DriverDashboard, type FareQuote, type MarketCatalog, type MarketContext, type AdminMarketSettings, type OberServiceCode } from "../lib/ride";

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
  { id: "taxi", name: "OBER Taxi", subtitle: "Car rides", icon: "car", badge: "Everyday" },
  { id: "moto", name: "OBER Moto", subtitle: "Motorcycle rides", icon: "bike", badge: "Quick trips" },
  { id: "delivery", name: "OBER Delivery", subtitle: "Food & shopping", icon: "bag", badge: "At your door" },
  { id: "parcel", name: "OBER Envíos", subtitle: "Packages & documents", icon: "box", badge: "Send anything" },
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "OBER — Tu mundo en movimiento" },
      { name: "description", content: "Viajes, entregas y envíos en una sola experiencia de movilidad." },
      { property: "og:title", content: "OBER — Tu mundo en movimiento" },
      { property: "og:description", content: "Una plataforma para viajar, entregar y enviar." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OberHome,
});

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<string, ReactNode> = {
    car: <><path d="m5 11 1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11"></path><path d="M3 11h18l1 3v5h-2v-2H4v2H2v-5l1-3Z"></path><path d="M6 14h.01M18 14h.01"></path></>,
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
  const [view, setView] = useState<View>("rider");
  const [adminStatus, setAdminStatus] = useState<AdminStatus>("none");
  const [adminPreview, setAdminPreview] = useState(false);
  const activeView = resolveView(view, adminStatus);
  const [service, setService] = useState<Service>("taxi");
  const [pickup, setPickup] = useState("");
  const [destination, setDestination] = useState("");
  const [pickupCoordinates, setPickupCoordinates] = useState<SelectedLocation | null>(null);
  const [destinationCoordinates, setDestinationCoordinates] = useState<SelectedLocation | null>(null);
  // Separate search biases keep pickup and destination inputs independent.
  const [pickupSearchBias, setPickupSearchBias] = useState<{ latitude: number; longitude: number } | null>(null);
  const [destinationSearchBias, setDestinationSearchBias] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locatingPickup, setLocatingPickup] = useState(false);
  const [notice, setNotice] = useState("");
  const [session, setSession] = useState<OberSession | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [marketCatalog, setMarketCatalog] = useState<MarketCatalog>({ countries: [], cities: [], currencies: [] });
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketContext, setMarketContext] = useState<MarketContext | null>(null);
  const [countryCode, setCountryCode] = useState("");
  const [cityId, setCityId] = useState("");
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
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [driverLegalName, setDriverLegalName] = useState("");
  const [driverService, setDriverService] = useState<OberServiceCode>("taxi");
  const [driverApplicationBusy, setDriverApplicationBusy] = useState(false);
  const [driverDashboard, setDriverDashboard] = useState<DriverDashboard | null>(null);
  const [driverDashboardBusy, setDriverDashboardBusy] = useState(false);
  const [driverActionBusy, setDriverActionBusy] = useState(false);
  const [driverAvailabilityBusy, setDriverAvailabilityBusy] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [customerRide, setCustomerRide] = useState<import("../lib/ride").DriverRide | null>(null);
  const [customerDriverLocation, setCustomerDriverLocation] = useState<{ latitude: number; longitude: number; recorded_at: string } | null>(null);
  const [adminRates, setAdminRates] = useState<AdminFareRate[]>([]);
  const [adminRatesLoading, setAdminRatesLoading] = useState(false);
  const [adminRatesError, setAdminRatesError] = useState("");
  const [adminSavingId, setAdminSavingId] = useState("");

  async function detectMarketFromCoordinates(latitude: number, longitude: number) {
    try {
      const url = new URL("https://photon.komoot.io/reverse");
      url.searchParams.set("lat", String(latitude));
      url.searchParams.set("lon", String(longitude));
      url.searchParams.set("lang", locale.split("-")[0] || "es");
      const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const data = await response.json();
      const properties = data.features?.[0]?.properties as Record<string, string> | undefined;
      if (!properties) return;
      const countryName = properties["country"]?.trim().toLocaleLowerCase();
      const detectedCountry = countryName
        ? marketCatalog.countries.find((country) => country.name.toLocaleLowerCase() === countryName || country.code.toLocaleLowerCase() === countryName)
        : undefined;
      const nextCountryCode = detectedCountry?.code || countryCode;
      if (detectedCountry) {
        setCountryCode(detectedCountry.code);
        if (detectedCountry.default_currency_code) setCurrencyCode(detectedCountry.default_currency_code);
      }
      const cityName = (properties["city"] || properties["county"] || properties["district"] || "").trim().toLocaleLowerCase();
      const detectedCity = cityName
        ? marketCatalog.cities.find((city) => city.country_code === nextCountryCode && city.name.toLocaleLowerCase() === cityName)
        : undefined;
      setCityId(detectedCity?.id || "");
      setFareQuote(null);
    } catch {
      // GPS and address selection remain usable even if reverse geocoding is unavailable.
    }
  }

  async function locateCurrentPickup() {
    if (!("geolocation" in navigator)) {
      setNotice("Este navegador no permite acceder al GPS. Escribe tu dirección manualmente.");
      return;
    }
    setLocatingPickup(true);
    setNotice("Solicitando permiso para acceder a tu ubicación…");
    navigator.geolocation.getCurrentPosition(async (position) => {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      setPickupSearchBias({ latitude, longitude });
      try {
        const url = new URL("https://photon.komoot.io/reverse");
        url.searchParams.set("lat", String(latitude));
        url.searchParams.set("lon", String(longitude));
        url.searchParams.set("lang", locale.split("-")[0] || "es");
        const response = await fetch(url, { headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("No se pudo convertir la ubicación en una dirección.");
        const data = await response.json();
        const feature = data.features?.[0] as { properties?: Record<string, string>; geometry?: { coordinates?: [number, number] } } | undefined;
        const p = feature?.properties ?? {};
        const street = [p["housenumber"], p["street"]].filter(Boolean).join(" ");
        const label = [p["name"], street, p["district"], p["city"], p["county"], p["state"], p["country"]]
          .filter((part, index, all) => Boolean(part) && all.indexOf(part) === index)
          .join(", ") || "Mi ubicación actual";
        setPickup(label);
        setPickupCoordinates({ label, latitude, longitude });
        await detectMarketFromCoordinates(latitude, longitude);
        setFareQuote(null);
        setNotice("Punto de recogida establecido con tu ubicación actual.");
      } catch {
        const label = "Mi ubicación actual";
        setPickup(label);
        setPickupCoordinates({ label, latitude, longitude });
        void detectMarketFromCoordinates(latitude, longitude);
        setNotice("Usaremos tu ubicación GPS como punto de recogida. Puedes completar la dirección si lo necesitas.");
      } finally {
        setLocatingPickup(false);
      }
    }, (error) => {
      setLocatingPickup(false);
      const message = error.code === error.PERMISSION_DENIED
        ? "No autorizaste el GPS. Activa el permiso de ubicación para OBER en tu navegador o dispositivo y vuelve a intentarlo."
        : error.code === error.POSITION_UNAVAILABLE
          ? "No pudimos detectar tu ubicación. Comprueba que el GPS esté activado e inténtalo de nuevo."
          : "La ubicación tardó demasiado. Inténtalo otra vez o escribe la dirección manualmente.";
      setNotice(message);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  const sessionUserId = session?.user.id ?? "";
  useEffect(() => {
    if (!session) { setAdminStatus("none"); setAdminPreview(false); setView((current) => current === "admin" ? "rider" : current); return; }
    let active = true;
    setAdminStatus("loading");
    fetchIsSuperAdmin(session).then((isAdmin) => {
      if (!active) return;
      setAdminStatus(isAdmin ? "admin" : "none");
      if (isAdmin) { setView("admin"); setAdminPreview(false); }
      else setView((current) => current === "admin" ? "rider" : current);
    }).catch(() => {
      if (active) { setAdminStatus("error"); setView((current) => current === "admin" ? "rider" : current); }
    });
    return () => { active = false; };
  }, [sessionUserId]);

  useEffect(() => {
    let active = true;
    getCurrentSession().then((value) => {
      if (!active) return;
      setSession(value);
      if (value) void loadMarketContext(value).then(setMarketContext).catch(() => undefined);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const detected = await loadMarketContext();
        if (!active) return;
        setMarketContext(detected);
        if (detected.detected && !detected.market_enabled) {
          setNotice(`OBER detectó ${detected.country?.name || detected.country_code}, pero ese mercado aún no tiene tarifas aprobadas por el administrador.`);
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
        if (active) setNotice(error instanceof Error ? error.message : "No se pudo detectar el mercado.");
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
    if (typeof document !== "undefined") document.documentElement.lang = locale.split("-")[0] || "es";
    if (typeof window !== "undefined") window.localStorage.setItem("ober.locale", locale);
  }, [locale]);

  async function changeLocale(nextLocale: string) {
    setLocale(nextLocale);
    if (session) {
      try { await saveProfileLocale(session, nextLocale); }
      catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo guardar el idioma."); }
    }
  }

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
      if (active) setAdminRatesError(error instanceof Error ? error.message : "No se pudo cargar la configuración de mercados.");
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
      setAdminRatesError(error instanceof Error ? error.message : "No se pudo guardar la tarifa.");
    } finally {
      setAdminSavingId("");
    }
  }

  const quoteServiceCode: OberServiceCode = service === "moto" ? "moto_taxi" : service === "parcel" ? "package" : service;

  useEffect(() => {
    if (!session || !pickupCoordinates || !destinationCoordinates || !countryCode || !currencyCode || marketLoading) {
      setQuoteLoading(false);
      return;
    }
    const samePoint =
      Math.abs(pickupCoordinates.latitude - destinationCoordinates.latitude) < 0.00001 &&
      Math.abs(pickupCoordinates.longitude - destinationCoordinates.longitude) < 0.00001;
    if (samePoint) {
      setQuoteLoading(false);
      setFareQuote(null);
      setNotice("La recogida y el destino no pueden ser el mismo lugar. Selecciona dos ubicaciones diferentes.");
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      setNotice("");
      try {
        const quote = await requestFareQuote({
          session, countryCode, cityId: cityId || null, serviceCode: quoteServiceCode, currencyCode,
          pickup: pickupCoordinates, destination: destinationCoordinates,
        });
        if (active) setFareQuote(quote);
      } catch (error) {
        if (active) {
          setFareQuote(null);
          setNotice(error instanceof Error ? error.message : "No se pudo calcular el precio de este recorrido.");
        }
      } finally {
        if (active) setQuoteLoading(false);
      }
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [session?.user.id, pickupCoordinates?.latitude, pickupCoordinates?.longitude, destinationCoordinates?.latitude, destinationCoordinates?.longitude, countryCode, currencyCode, cityId, quoteServiceCode, marketLoading]);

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
              ? "Nueva solicitud prioritaria de OBER: eres el conductor más cercano. Responde antes de que venza la oferta."
              : `Tienes ${newOffers.length} nuevas solicitudes prioritarias de OBER.`);
          }
          setDriverDashboard(dashboard);
          if (!selectedVehicleId) {
            const usable = dashboard.vehicles.find((vehicle) => vehicle.is_active && vehicle.verification_status === "approved");
            if (usable) setSelectedVehicleId(usable.id);
          }
        }
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : "Unable to refresh driver dashboard.");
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
        if (active && online) setNotice(error instanceof Error ? error.message : "No se pudo actualizar tu ubicación.");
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
    if (activeView !== "rider" || !session) {
      setCustomerRide(null);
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
        const ride = await loadCustomerActiveRide(session);
        if (active) setCustomerRide(ride);
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : "No se pudo actualizar el estado de tu viaje.");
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
  }, [activeView, session?.user.id, session?.access_token, customerRide?.driver_user_id]);

  async function runDriverAction(rideId: string, action: "accept" | "decline" | "arrive" | "start" | "complete" | "cancel") {
    if (!session) { setAuthMode("signin"); setAuthOpen(true); return; }
    setDriverActionBusy(true);
    setNotice("");
    try {
      await transitionRide({ session, rideId, action, vehicleId: action === "accept" ? selectedVehicleId : null });
      const refreshed = await loadDriverDashboard(session);
      setDriverDashboard(refreshed);
      setNotice(action === "decline"
        ? "Oferta rechazada. OBER continuará con el siguiente conductor disponible."
        : "Viaje actualizado: " + (refreshed.active_ride?.status ?? "solicitud actualizada"));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update this ride.");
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
      setNotice(currentlyAvailable ? "Has quedado desconectado. Ya no recibirás nuevas solicitudes." : "Estás en línea. OBER buscará solicitudes dentro del radio configurado.");
    } catch (error) {
      const geoCode = error && typeof error === "object" && "code" in error ? Number((error as { code?: number }).code) : 0;
      const message = geoCode === 1 ? "Debes permitir el acceso al GPS para conectarte."
        : geoCode === 2 || geoCode === 3 ? "No se pudo obtener tu ubicación. Inténtalo de nuevo."
        : error instanceof Error ? error.message : "No se pudo cambiar tu disponibilidad.";
      setNotice(message);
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
        setAuthOpen(false);
        setAuthPassword("");
      } else {
        const result = await signUpWithPassword(authEmail, authPassword, { country_code: countryCode, preferred_currency_code: currencyCode, locale });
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
        } else {
          setAuthMessage("Tu cuenta fue registrada, pero no se pudo iniciar sesión. Inténtalo nuevamente o contacta al soporte.");
        }
      }
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "No se pudo completar el acceso.");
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
      setNotice("No se pudo cerrar la sesión en el servidor. Vuelve a intentarlo.");
    }
  }

  const selected = serviceItems.find((item) => item.id === service)!;
  const selectedCurrency = marketCatalog.currencies.find((currency) => currency.code === currencyCode);
  const serviceCode: OberServiceCode = service === "moto" ? "moto_taxi" : service === "parcel" ? "package" : service;

  return (
    <main className={activeView === "admin" ? "ober-app ober-app-admin" : "ober-app"}>
      <header className="site-header">
        <a className="wordmark" href="/" aria-label="OBER home"><span className="wordmark-symbol">O</span><span>OBER<span className="wordmark-dot">.</span></span></a>
        <nav className="desktop-nav"><a href="#services">Services</a><a href="#promise">Why OBER</a><a href="#partner" onClick={() => setView("driver")}>Become a partner</a></nav>
        <div className="header-actions"><LanguageSelector value={locale} onChange={(nextLocale) => void changeLocale(nextLocale)}></LanguageSelector><span className="market-button"><Icon name="globe" size={16}></Icon> {marketContext?.country?.name || marketContext?.country_code || "Detecting…"}</span>{session && adminStatus === "admin" && <button className="sign-in" onClick={() => { setView("admin"); setAdminPreview(false); setNotice(""); }}><Icon name="shield" size={16}></Icon> Panel admin</button>}{session ? <button className="sign-in" onClick={handleSignOut}><Icon name="user" size={16}></Icon> {session.user.email?.split("@")[0] ?? "Account"} · Sign out</button> : <button className="sign-in" onClick={() => { setAuthMode("signin"); setAuthMessage(""); setAuthOpen(true); }}><Icon name="user" size={16}></Icon> Sign in</button>}</div>
      </header>

      {authOpen && <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(5,12,20,.72)", display: "grid", placeItems: "center", padding: 20 }}>
        <section role="dialog" aria-modal="true" aria-labelledby="ober-auth-title" style={{ width: "min(100%, 430px)", background: "#101b27", color: "#f5f7fa", border: "1px solid rgba(255,255,255,.14)", borderRadius: 20, padding: 26, boxShadow: "0 24px 80px rgba(0,0,0,.4)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
            <div><span className="panel-eyebrow">OBER ACCOUNT</span><h2 id="ober-auth-title" style={{ margin: "8px 0 4px" }}>{authMode === "signin" ? "Welcome back" : "Create your account"}</h2></div>
            <button type="button" aria-label="Close" onClick={() => setAuthOpen(false)} style={{ background: "transparent", color: "inherit", border: 0, fontSize: 25, cursor: "pointer" }}>×</button>
          </div>
          <form onSubmit={submitAuth} style={{ display: "grid", gap: 12, marginTop: 18 }}>
            <label style={{ display: "grid", gap: 6, fontSize: 13 }}>Email<input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} style={{ padding: 13, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white" }}></input></label>
            <label style={{ display: "grid", gap: 6, fontSize: 13 }}>Password<input type="password" autoComplete={authMode === "signin" ? "current-password" : "new-password"} minLength={6} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} style={{ padding: 13, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white" }}></input></label>
            <button className="main-cta" type="submit" disabled={authBusy}>{authBusy ? "Please wait…" : authMode === "signin" ? "Sign in" : "Create account"}<Icon name="arrow" size={18}></Icon></button>
          </form>
          {authMessage && <p role="status" style={{ color: "#f5c66b", fontSize: 13, lineHeight: 1.5 }}>{authMessage}</p>}
          <p style={{ fontSize: 13, color: "#b9c4d0", marginTop: 18 }}>{authMode === "signin" ? "New to OBER?" : "Already have an account?"} <button type="button" onClick={() => { setAuthMode(authMode === "signin" ? "signup" : "signin"); setAuthMessage(""); }} style={{ color: "#8bd3ff", background: "none", border: 0, padding: 0, cursor: "pointer" }}>{authMode === "signin" ? "Create account" : "Sign in"}</button></p>
        </section>
      </div>}
      <section className={activeView === "admin" ? "hero-section admin-mode" : "hero-section"}>
        <div className="hero-content">
          <div className="overline"><span className="overline-line"></span> MOBILITY, WITHOUT LIMITS</div>
          <h1>Your world.<br></br><em>In motion.</em></h1>
          <p className="hero-lede">Get there, send it, or bring it closer. One thoughtful experience for every journey and every delivery.</p>
          <div className="view-tabs" role="tablist" aria-label="OBER experiences">
            <button className={activeView === "rider" ? "view-tab active" : "view-tab"} onClick={() => { setView("rider"); setNotice(""); }}><Icon name="user" size={16}></Icon> Ride & send</button>
            <a className="view-tab" href="/chofer" style={{ textDecoration: "none" }}><Icon name="bike" size={16}></Icon> App de choferes</a>
            {adminStatus === "admin" && <button className={activeView === "admin" ? "view-tab active" : "view-tab"} onClick={() => { setView("admin"); setAdminPreview(false); setNotice(""); }}><Icon name="shield" size={16}></Icon> Admin</button>}
          </div>
          {adminStatus === "admin" && adminPreview && activeView !== "admin" && <div role="status" aria-label="Modo de prueba de administrador" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "0 0 14px", padding: "10px 14px", borderRadius: 12, background: "rgba(139,211,255,.12)", border: "1px solid rgba(139,211,255,.45)", color: "#dff3ff", fontSize: 13 }}>
            <span><strong>Modo prueba (Admin):</strong> {activeView === "driver" ? "App de chofer" : `App de pasajero · ${serviceItems.find((item) => item.id === service)?.name ?? ""}`} — datos y reglas reales</span>
            <button type="button" className="sign-in" onClick={() => { setView("admin"); setAdminPreview(false); setNotice(""); }}><Icon name="shield" size={15}></Icon> Volver a Admin</button>
          </div>}

          {activeView === "rider" && <div className="action-panel" id="services">
            <div className="panel-top"><div><span className="panel-eyebrow">START WITH OBER</span><h2>Where to today?</h2></div><span className="availability"><i></i> Ready for your city</span></div>
            <div className="service-options">
              {serviceItems.map((item) => <button key={item.id} onClick={() => { setService(item.id); setFareQuote(null); }} className={service === item.id ? "service-card chosen" : "service-card"}>
                <span className="service-symbol"><Icon name={item.icon} size={21}></Icon></span><span className="service-copy"><strong>{item.name}</strong><small>{item.subtitle}</small></span>{service === item.id && <span className="selected-check"><Icon name="check" size={13}></Icon></span>}
              </button>)}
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
                  setFareQuote(null);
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
                  setFareQuote(null);
                }}
                locationBias={destinationSearchBias || (pickupCoordinates ? { latitude: pickupCoordinates.latitude, longitude: pickupCoordinates.longitude } : null)}
                countryName={marketCatalog.countries.find((country) => country.code === countryCode)?.name || "Nicaragua"}
                countryCode={countryCode || "NI"}
                municipalityOptions={marketCatalog.cities.filter((city) => city.country_code === (countryCode || "NI")).map((city) => city.name)}></AddressSearch>
            </div>
            {(quoteLoading || fareQuote) && <article style={{ margin: "14px 0", padding: 18, borderRadius: 14, background: "rgba(139,211,255,.08)", border: "1px solid rgba(139,211,255,.35)" }}>
              <span className="panel-eyebrow">{quoteLoading ? "CALCULANDO TU VIAJE" : "PRECIO ESTIMADO DEL VIAJE"}</span>
              {quoteLoading ? <p style={{ margin: "8px 0 0", color: "#b9c4d0", fontSize: 13 }}>Calculando distancia, duración y tarifa de tu ruta…</p> : fareQuote && <>
                <div style={{ fontSize: 30, fontWeight: 750, letterSpacing: "-.04em", margin: "6px 0" }}>{new Intl.NumberFormat(locale, { style: "currency", currency: fareQuote.currency_code, maximumFractionDigits: fareQuote.currency_exponent }).format(fareQuote.amount_minor / (10 ** fareQuote.currency_exponent))}</div>
                <p style={{ margin: 0, color: "#b9c4d0", fontSize: 12 }}>{(fareQuote.distance_meters / 1000).toFixed(1)} km · {Math.max(1, Math.round(fareQuote.duration_seconds / 60))} min estimados</p>
                <small style={{ display: "block", marginTop: 8, color: "#b9c4d0" }}>Precio calculado para {selected.name}. Se actualizará si cambias la recogida, el destino o la categoría.</small>
              </>}
            </article>}
            {!session && pickupCoordinates && destinationCoordinates && <p role="status" style={{ margin: "12px 0", color: "#b9c4d0", fontSize: 13 }}>Inicia sesión para calcular y confirmar el precio de tu recorrido.</p>}
            <button className="main-cta" disabled={bookingBusy || quoteLoading || !fareQuote || !countryCode || !currencyCode || !pickupCoordinates || !destinationCoordinates || marketCatalog.countries.length === 0} onClick={async () => {
              if (!session) { setAuthMode("signin"); setAuthOpen(true); setNotice("Inicia sesión para solicitar este viaje."); return; }
              if (!fareQuote || new Date(fareQuote.expires_at).getTime() <= Date.now()) {
                setFareQuote(null);
                setNotice("La cotización venció. Espera a que OBER calcule el precio actualizado.");
                return;
              }
              setBookingBusy(true); setNotice("");
              try {
                const result = await createRideFromQuote({ session, quoteId: fareQuote.id, pickup: pickupCoordinates!, destination: destinationCoordinates! });
                setNotice("Estamos buscando al conductor disponible más cercano. Te avisaremos cuando acepte.");
                setCustomerRide(await loadCustomerActiveRide(session));
                setFareQuote(null);
              } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo solicitar este viaje."); }
              finally { setBookingBusy(false); }
            }}>{bookingBusy ? "Buscando chofer…" : quoteLoading ? "Calculando precio…" : "Aceptar precio y solicitar chofer"}<Icon name="arrow" size={18}></Icon></button>
            {session && customerRide && <article style={{ marginTop: 16, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(139,211,255,.25)" }}>
              <span className="panel-eyebrow">YOUR CURRENT RIDE</span>
              <h3 style={{ margin: "6px 0 10px" }}>{customerRide.status.replace("_", " ")}</h3>
              <p style={{ fontSize: 13, margin: "4px 0" }}>Pickup: {customerRide.pickup_label}</p>
              <p style={{ fontSize: 13, margin: "4px 0 8px" }}>Destination: {customerRide.destination_label}</p>
              {customerRide.estimated_fare_minor != null && <p style={{ fontSize: 14, fontWeight: 750, margin: "4px 0 12px" }}>Precio aceptado: {new Intl.NumberFormat(locale, { style: "currency", currency: customerRide.currency_code || currencyCode, maximumFractionDigits: customerRide.currency_exponent ?? 2 }).format(customerRide.estimated_fare_minor / (10 ** (customerRide.currency_exponent ?? 2)))}</p>}
              {["requested", "searching"].includes(customerRide.status) && <p role="status" style={{ margin: "10px 0", color: "#b9c4d0", fontSize: 13 }}>Buscando al conductor disponible más cercano. La solicitud se ofrece a un conductor a la vez; si no responde, OBER pasa al siguiente.</p>}
              {customerRide.status === "no_driver" && <p role="alert" style={{ margin: "10px 0", color: "#f5c66b", fontSize: 13 }}>No encontramos un conductor disponible en este momento. Puedes cancelar esta solicitud e intentarlo nuevamente más tarde.</p>}
              {customerRide.driver_details && <div style={{ margin: "14px 0", padding: 14, borderRadius: 12, background: "#101b27", border: "1px solid rgba(139,211,255,.25)" }}>
                {customerRide.driver_details.cover_photo_url && <img src={customerRide.driver_details.cover_photo_url} alt="Portada del chofer" style={{ width: "100%", height: 110, objectFit: "cover", borderRadius: 9, marginBottom: 10 }}></img>}
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  {customerRide.driver_details.profile_photo_url && <img src={customerRide.driver_details.profile_photo_url} alt="Foto del chofer" style={{ width: 58, height: 58, borderRadius: "50%", objectFit: "cover" }}></img>}
                  <div><strong>{customerRide.driver_details.display_name}</strong><small style={{ display: "block", color: "#b9c4d0" }}>Chofer OBER · ★ {customerRide.driver_details.rating ?? "Nuevo"} · {customerRide.driver_details.completed_trips} viajes</small></div>
                </div>
                {customerRide.driver_details.vehicle && <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center" }}>
                  {customerRide.driver_details.vehicle_photo_url && <img src={customerRide.driver_details.vehicle_photo_url} alt="Vehículo asignado" style={{ width: 84, height: 62, borderRadius: 8, objectFit: "cover" }}></img>}
                  <div><b>{[customerRide.driver_details.vehicle.make, customerRide.driver_details.vehicle.model, customerRide.driver_details.vehicle.model_year].filter(Boolean).join(" ")}</b><small style={{ display: "block", color: "#b9c4d0" }}>{customerRide.driver_details.vehicle.color} · {customerRide.driver_details.vehicle.registration_number}</small></div>
                </div>}
                {customerRide.eta_minutes != null && <p style={{ margin: "12px 0 4px", fontWeight: 700 }}>Llegada estimada al punto de recogida: {customerRide.eta_minutes} min</p>}
                {(customerRide.driver_details.payment_methods ?? []).length > 0 && <div style={{ marginTop: 10 }}><b>Métodos de pago del chofer</b>{customerRide.driver_details.payment_methods!.map(method=><small key={method.id} style={{ display: "block", color: "#cbd5e1", marginTop: 4 }}>{method.name}{method.account_number ? ` · ${method.account_number}` : ""}</small>)}</div>}
              </div>}
              <small style={{ color: "#b9c4d0" }}>El estado y la ubicación del conductor se sincronizan en vivo. Si la conexión se interrumpe, OBER vuelve a consultar automáticamente.</small>
              {["requested", "searching", "no_driver"].includes(customerRide.status) && <div style={{ marginTop: 12 }}><button className="sign-in" disabled={driverActionBusy} onClick={async () => {
                if (!session) return;
                setDriverActionBusy(true);
                try {
                  await transitionRide({ session, rideId: customerRide.id, action: "cancel" });
                  setCustomerRide(null);
                  setNotice("Your ride request was cancelled.");
                } catch (error) { setNotice(error instanceof Error ? error.message : "Could not cancel the ride."); }
                finally { setDriverActionBusy(false); }
              }}>Cancel ride request</button></div>}
            </article>}
            {!session && <p className="inline-notice">Sign in is required to request a quote and book.</p>}
            {marketCatalog.countries.length === 0 && !marketLoading && <p className="inline-notice">No operating markets are configured yet. OBER will not estimate or charge a fare until an approved country, city and price list are configured.</p>}
            <div className="panel-foot"><Icon name="shield" size={14}></Icon> Upfront clarity. Verified partners. Support that stays with you.</div>
            {(pickupCoordinates || destinationCoordinates) && <p className="inline-notice">{pickupCoordinates ? "Pickup selected" : "Choose pickup"} · {destinationCoordinates ? "Destination selected" : "Choose destination"}</p> }
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}

          {activeView === "driver" && <div className="action-panel partner-panel" id="partner">
            <DriverOperations mode="driver" session={session}></DriverOperations>
            <span className="panel-eyebrow">YOUR ROAD. YOUR RULES.</span><h2>Make every mile count.</h2>
            <p>Join a platform built to help independent drivers work flexibly, see their earnings clearly and grow across more than one service.</p>
            <div className="benefit-rows"><span><Icon name="check" size={16}></Icon> Choose the services you offer</span><span><Icon name="check" size={16}></Icon> Track trips and earnings transparently</span><span><Icon name="check" size={16}></Icon> One profile, multiple vehicle types</span></div>
            <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
              <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Legal name
                <input value={driverLegalName} onChange={(event) => setDriverLegalName(event.target.value)} maxLength={120} placeholder="Your full legal name" style={{ padding: 12, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}></input>
              </label>
              <div className="market-detected" role="status"><Icon name="globe" size={14}></Icon> Mercado detectado: {marketCatalog.cities.find((city) => city.id === cityId)?.name ? `${marketCatalog.cities.find((city) => city.id === cityId)?.name}, ` : ""}{marketContext?.country?.name || countryCode} · {currencyCode}</div>
              <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Service
                <select value={driverService} onChange={(event) => setDriverService(event.target.value as OberServiceCode)} style={{ padding: 12, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                  <option value="taxi">OBER Taxi</option><option value="moto_taxi">OBER Moto</option><option value="delivery">OBER Delivery</option><option value="package">OBER Envíos</option>
                </select>
              </label>
            </div>
            <button className="main-cta" disabled={driverApplicationBusy || !countryCode || !driverLegalName.trim()} onClick={async () => {
              if (!session) { setAuthMode("signin"); setAuthOpen(true); setNotice("Sign in to submit a driver application."); return; }
              setDriverApplicationBusy(true); setNotice("");
              try {
                const { url: baseUrl, key: publicKey } = supabaseConfig();
                const response = await fetch(baseUrl + "/functions/v1/submit-driver-application", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", apikey: publicKey, Authorization: "Bearer " + session.access_token },
                  body: JSON.stringify({ legal_name: driverLegalName, country_code: countryCode, city_id: cityId || null, service_code: driverService }),
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || "Could not submit driver application.");
                setNotice("Application submitted. Your profile remains inactive until OBER reviews and approves it.");
              } catch (error) { setNotice(error instanceof Error ? error.message : "Could not submit driver application."); }
              finally { setDriverApplicationBusy(false); }
            }}>{driverApplicationBusy ? "Submitting…" : "Apply to drive"}<Icon name="arrow" size={18}></Icon></button>
            {!session && <p className="inline-notice">Sign in is required to apply.</p>}
            {!session && <p className="inline-notice">Sign in to access your driver workspace.</p>}
            {session && <section style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid rgba(255,255,255,.12)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <div><span className="panel-eyebrow">DRIVER WORKSPACE</span><h3 style={{ margin: "6px 0 12px" }}>Your trips</h3></div>
                <span className="inline-notice">{driverDashboardBusy ? "Loading…" : "Auto refresh · 10 sec"}</span>
              </div>
              {!driverDashboard?.approved && <p className="inline-notice">Your driver profile is not approved yet. OBER must review your application and verify your vehicle before you can receive trips.</p>}
              {driverDashboard?.approved && <>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "10px 0" }}>
                  <p className="inline-notice" style={{ margin: 0 }}>Estado: {driverDashboard.profile?.availability_status} · Viajes completados: {driverDashboard.profile?.completed_trips ?? 0}</p>
                  {!driverDashboard.active_ride && <button className="main-cta" type="button" disabled={driverAvailabilityBusy} onClick={() => void toggleDriverAvailability()}>
                    {driverAvailabilityBusy ? "Actualizando…" : driverDashboard.profile?.availability_status === "available" ? "Desconectarse" : "Conectarse y recibir viajes"}
                  </button>}
                </div>
                <p className="inline-notice">Radio de asignación cercano: {driverDashboard.driver_dispatch_radius_km ?? 25} km · GPS en tiempo real</p>
                {!driverDashboard.can_receive_rides && <p className="inline-notice" role="alert">{driverDashboard.wallet_message || "Tu saldo OBER está agotado. Recarga para volver a recibir viajes."}</p>}
                {marketContext?.accepted_driver_currency_codes && marketContext.accepted_driver_currency_codes.length > 0 && <label style={{ display: "grid", gap: 6, color: "#b9c4d0", fontSize: 12, margin: "12px 0" }}>Moneda en la que puedes cobrar
                  <select value={driverDashboard.profile?.payout_currency_code || marketContext.accepted_driver_currency_codes[0]} onChange={async (event) => {
                    try {
                      await setDriverCurrency(session!, event.target.value);
                      setDriverDashboard((current) => current?.profile ? { ...current, profile: { ...current.profile, payout_currency_code: event.target.value, accepted_currency_codes: [event.target.value] } } : current);
                      setNotice("Moneda de cobro actualizada.");
                    } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo guardar la moneda."); }
                  }} style={{ padding: 11, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                    {marketContext.accepted_driver_currency_codes.map((code) => <option key={code} value={code}>{code}</option>)}
                  </select>
                </label>}
                {driverDashboard.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved").length > 0 && <label style={{ display: "grid", gap: 6, color: "#b9c4d0", fontSize: 12, margin: "12px 0" }}>Vehicle for accepting trips
                  <select value={selectedVehicleId} onChange={(event) => setSelectedVehicleId(event.target.value)} style={{ padding: 11, borderRadius: 9, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
                    {driverDashboard.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved").map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{[vehicle.make, vehicle.model, vehicle.vehicle_type].filter(Boolean).join(" · ")}</option>)}
                  </select>
                </label>}
                {driverDashboard.active_ride ? <article style={{ padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(139,211,255,.25)", margin: "12px 0" }}>
                  <strong>Viaje activo · {driverDashboard.active_ride.status.replaceAll("_", " ")}</strong>
                  <p style={{ margin: "10px 0 4px", fontSize: 13 }}>Recogida: {driverDashboard.active_ride.pickup_label}</p>
                  <p style={{ margin: "4px 0 12px", fontSize: 13 }}>Destino: {driverDashboard.active_ride.destination_label}</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {["accepted", "driver_arriving", "in_progress"].includes(driverDashboard.active_ride.status) && <button className="main-cta" onClick={() => {
                      try {
                        window.open(getGoogleMapsNavigationUrl(driverDashboard.active_ride!), "_blank", "noopener,noreferrer");
                      } catch (error) {
                        setNotice(error instanceof Error ? error.message : "No se pudo abrir Google Maps.");
                      }
                    }}>↗ {driverDashboard.active_ride.status === "in_progress" ? "Navegar al destino" : "Navegar al punto de recogida"}</button>}
                    {driverDashboard.active_ride.status === "accepted" && <button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "arrive")}>Llegué al punto</button>}
                    {driverDashboard.active_ride.status === "driver_arriving" && <button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "start")}>Iniciar viaje</button>}
                    {driverDashboard.active_ride.status === "in_progress" && <button className="main-cta" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "complete")}>Completar viaje</button>}
                    {["accepted", "driver_arriving"].includes(driverDashboard.active_ride.status) && <button className="sign-in" disabled={driverActionBusy} onClick={() => runDriverAction(driverDashboard.active_ride!.id, "cancel")}>Cancelar</button>}
                  </div>
                </article> : <div>
                  <strong>Available trips ({driverDashboard.available_rides.length})</strong>
                  {driverDashboard.available_rides.length === 0 && <p className="inline-notice">No trips available in your approved market and services right now.</p>}
                  {driverDashboard.available_rides.map((ride) => <article key={ride.id} style={{ padding: 14, borderRadius: 12, background: "#0b1420", border: "1px solid rgba(139,211,255,.28)", marginTop: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><strong>{ride.service_code}</strong><small>{new Date(ride.requested_at).toLocaleTimeString()}</small></div>
                    <p style={{ fontSize: 13, margin: "8px 0 4px" }}>Pickup: {ride.pickup_label}</p>
                    <p style={{ fontSize: 13, margin: "4px 0 8px" }}>Destination: {ride.destination_label}</p>
                    <p className="inline-notice" style={{ margin: "4px 0 12px" }}>Solicitud prioritaria · {Number(ride.offer_distance_km ?? 0).toFixed(1)} km de distancia · Responde antes de {ride.offer_expires_at ? new Date(ride.offer_expires_at).toLocaleTimeString() : "que venza la oferta"}</p>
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
            <nav aria-label="Probar aplicaciones / Vistas" style={{ marginBottom: 16, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(139,211,255,.35)" }}>
              <h3 style={{ margin: "0 0 4px" }}>Probar aplicaciones / Vistas</h3>
              <p style={{ margin: "0 0 12px", color: "#b9c4d0", fontSize: 12 }}>Abre las apps reales con tu cuenta y el backend en vivo. Siempre podrás volver a Admin con un clic.</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                {serviceItems.map((item) => <button key={item.id} type="button" className="view-tab" onClick={() => { setService(item.id); setFareQuote(null); setView("rider"); setAdminPreview(true); setNotice(""); }}><Icon name={item.icon} size={15}></Icon> Pasajero · {item.name}</button>)}
                <button type="button" className="view-tab" onClick={() => { setView("driver"); setAdminPreview(true); setNotice(""); }}><Icon name="bike" size={15}></Icon> App de chofer</button>
              </div>
            </nav>
            <span className="panel-eyebrow">OBER CONTROL CENTER</span>
            <h2>Tarifas y precios</h2>
            <p>Administra los precios recomendados que ven los pasajeros. Los cambios se aplican desde el servidor sin actualizar la aplicación.</p>
            {adminMarketSettings && <article style={{ marginTop: 16, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(255,255,255,.12)" }}>
              <strong>Moneda oficial y mercados</strong>
              <p style={{ color: "#b9c4d0", fontSize: 12 }}>Define la moneda en la que OBER consolida sus cobros y qué monedas pueden aceptar los conductores en cada país.</p>
              <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Moneda de liquidación de OBER
                <select value={adminPlatformCurrency} onChange={(event) => setAdminPlatformCurrency(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>)}</select>
              </label>
              <button className="main-cta" style={{ marginTop: 10 }} disabled={adminSettingsBusy} onClick={async () => {
                if (!session) return;
                setAdminSettingsBusy(true);
                try { await saveAdminMarketSettings(session, { action: "platform", settlement_currency_code: adminPlatformCurrency, default_locale: locale }); setNotice("Moneda oficial de OBER actualizada."); }
                catch (error) { setAdminRatesError(error instanceof Error ? error.message : "No se pudo guardar la moneda oficial."); }
                finally { setAdminSettingsBusy(false); }
              }}>{adminSettingsBusy ? "Guardando…" : "Guardar moneda oficial"}</button>
              <div style={{ height: 1, background: "rgba(255,255,255,.12)", margin: "18px 0" }}></div>
              <strong>Configuración por país</strong>
              <label style={{ display: "grid", gap: 5, marginTop: 10, color: "#b9c4d0", fontSize: 12 }}>País
                <select value={adminMarketCountry} onChange={(event) => {
                  const code = event.target.value; setAdminMarketCountry(code);
                  const market = adminMarketSettings.markets.find((item) => item.country_code === code);
                  const country = adminMarketSettings.countries.find((item) => item.code === code);
                  setAdminMarketCurrency(market?.default_currency_code || country?.default_currency_code || adminPlatformCurrency);
                  setAdminMarketSettlement(market?.settlement_currency_code || adminPlatformCurrency);
                  setAdminDriverCurrencies(market?.accepted_driver_currency_codes || [market?.default_currency_code || country?.default_currency_code || "NIO"]);
                  setAdminMarketEnabled(Boolean(market?.is_enabled));
                  setAdminDriverDispatchRadius(String(market?.driver_dispatch_radius_km ?? 25));
                }} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.countries.map((country) => <option key={country.code} value={country.code}>{country.name} ({country.code})</option>)}</select>
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginTop: 10 }}>
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Moneda nacional
                  <select value={adminMarketCurrency} onChange={(event) => setAdminMarketCurrency(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>)}</select>
                </label>
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Moneda de liquidación
                  <select value={adminMarketSettlement} onChange={(event) => setAdminMarketSettlement(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>)}</select>
                </label>
              </div>
              <label style={{ display: "grid", gap: 5, marginTop: 12, color: "#b9c4d0", fontSize: 12 }}>Radio máximo para asignar solicitudes (km)
                <input type="number" min="1" max="100" step="1" value={adminDriverDispatchRadius} onChange={(event) => setAdminDriverDispatchRadius(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white", width: "100%" }}></input>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, color: "#b9c4d0", fontSize: 13 }}><input type="checkbox" checked={adminMarketEnabled} onChange={(event) => setAdminMarketEnabled(event.target.checked)}></input> Mercado operativo</label>
              <div style={{ marginTop: 12, color: "#b9c4d0", fontSize: 12 }}>Monedas que los conductores pueden aceptar:</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 8 }}>{adminMarketSettings.currencies.map((currency) => <label key={currency.code} style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 12, color: "#dce5ee" }}><input type="checkbox" checked={adminDriverCurrencies.includes(currency.code)} onChange={(event) => setAdminDriverCurrencies((current) => event.target.checked ? [...current, currency.code] : current.filter((code) => code !== currency.code))}></input>{currency.code}</label>)}</div>
              <button className="main-cta" style={{ marginTop: 14 }} disabled={adminSettingsBusy} onClick={async () => {
                if (!session) return;
                setAdminSettingsBusy(true);
                try {
                  await saveAdminMarketSettings(session, { action: "market", country_code: adminMarketCountry, is_enabled: adminMarketEnabled, default_currency_code: adminMarketCurrency, settlement_currency_code: adminMarketSettlement, accepted_driver_currency_codes: adminDriverCurrencies, driver_dispatch_radius_km: Number(adminDriverDispatchRadius), default_locale: locale });
                  const refreshed = await loadAdminMarketSettings(session); setAdminMarketSettings(refreshed);
                  const savedMarket = refreshed.markets.find((item) => item.country_code === adminMarketCountry);
                  setAdminDriverDispatchRadius(String(savedMarket?.driver_dispatch_radius_km ?? 25));
                  setNotice("Configuración del mercado, radio de asignación y monedas de conductores guardada.");
                } catch (error) { setAdminRatesError(error instanceof Error ? error.message : "No se pudo guardar el mercado."); }
                finally { setAdminSettingsBusy(false); }
              }}>{adminSettingsBusy ? "Guardando…" : "Guardar configuración del país"}</button>
            </article>}
            {adminMarketSettings && <article style={{ marginTop: 16, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(255,255,255,.12)" }}>
              <strong>Crear tarifa para un mercado</strong>
              <p style={{ color: "#b9c4d0", fontSize: 12 }}>OBER ya carga tarifas iniciales de referencia por país y modalidad, en moneda local. Son estimaciones comparativas, no precios oficiales de Uber; el administrador debe validarlas y puede modificarlas antes de activar cada mercado.</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 10, marginTop: 10 }}>
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>País
                  <select value={newRateCountry} onChange={(event) => { setNewRateCountry(event.target.value); const country = adminMarketSettings.countries.find((item) => item.code === event.target.value); if (country?.default_currency_code) setNewRateCurrency(country.default_currency_code); }} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select>
                </label>
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Servicio
                  <select value={newRateService} onChange={(event) => setNewRateService(event.target.value as OberServiceCode)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}><option value="taxi">Taxi</option><option value="moto_taxi">Moto</option><option value="delivery">Delivery</option><option value="package">Envíos</option></select>
                </label>
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Moneda
                  <select value={newRateCurrency} onChange={(event) => setNewRateCurrency(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}>{adminMarketSettings.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code}</option>)}</select>
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))", gap: 10, marginTop: 10 }}>
                {([{label:"Base",value:newRateBase,set:setNewRateBase},{label:"Por km",value:newRatePerKm,set:setNewRatePerKm},{label:"Por minuto",value:newRatePerMinute,set:setNewRatePerMinute},{label:"Mínimo",value:newRateMinimum,set:setNewRateMinimum}] as const).map((field) => <label key={field.label} style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>{field.label}<input type="number" min="0" step="1" value={field.value} onChange={(event) => field.set(event.target.value)} style={{ padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}></input></label>)}
              </div>
              <button className="main-cta" style={{ marginTop: 12 }} disabled={adminSettingsBusy || !newRateCountry || !newRateCurrency} onClick={async () => {
                if (!session) return;
                setAdminSettingsBusy(true);
                try {
                  const currency = adminMarketSettings.currencies.find((item) => item.code === newRateCurrency);
                  if (!currency) throw new Error("La moneda seleccionada no está habilitada.");
                  const created = await createAdminFareRate(session, { country_code: newRateCountry, city_id: null, service_code: newRateService, currency_code: newRateCurrency, currency_exponent: currency.minor_unit, base_fare_minor: Number(newRateBase), booking_fee_minor: 0, per_kilometer_minor: Number(newRatePerKm), per_minute_minor: Number(newRatePerMinute), minimum_fare_minor: Number(newRateMinimum), rounding_increment_minor: 1, surge_multiplier: 1, is_active: true });
                  setAdminRates((current) => [...current.filter((item) => !(item.country_code === created.country_code && item.service_code === created.service_code && item.currency_code === created.currency_code && item.city_id === null)), created]);
                  setNotice("Nueva tarifa creada y activada para ese mercado.");
                } catch (error) { setAdminRatesError(error instanceof Error ? error.message : "No se pudo crear la tarifa."); }
                finally { setAdminSettingsBusy(false); }
              }}>{adminSettingsBusy ? "Guardando…" : "Crear y activar tarifa"}<Icon name="check" size={16}></Icon></button>
            </article>}
            <div className="admin-pills"><span><Icon name="globe" size={15}></Icon> Mercados</span><span><Icon name="pin" size={15}></Icon> Ciudades</span><span>↗ Tarifas</span><span><Icon name="shield" size={15}></Icon> Acceso protegido</span></div>
            {!session && <p className="inline-notice">Inicia sesión con una cuenta administradora para gestionar las tarifas.</p>}
            {adminRatesLoading && <p className="inline-notice">Cargando tarifas configuradas…</p>}
            {adminRatesError && <p className="inline-notice" role="alert">{adminRatesError}</p>}
            {!adminRatesLoading && !adminRatesError && session && adminRates.length === 0 && <p className="inline-notice">No hay tarifas disponibles dentro de los permisos de esta cuenta.</p>}
            {adminRates.map((rate) => <article key={rate.id} style={{ marginTop: 14, padding: 16, borderRadius: 14, background: "#0b1420", border: "1px solid rgba(255,255,255,.12)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <div><strong>{rate.service_code === "moto_taxi" ? "OBER Moto" : rate.service_code === "taxi" ? "OBER Taxi" : rate.service_code === "delivery" ? "OBER Delivery" : "OBER Envíos"}</strong><p style={{ margin: "4px 0 0", color: "#b9c4d0", fontSize: 12 }}>{adminMarketSettings?.countries.find((country) => country.code === rate.country_code)?.name || rate.country_code} ({rate.country_code}) · {rate.city_id ? "Tarifa por ciudad" : "Tarifa nacional"} · {rate.currency_code}</p></div>
                <span className="availability"><i></i> {rate.is_active ? "Activa" : "Inactiva"}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10, marginTop: 14 }}>
                {fareFieldLabels.map((field) => <label key={field.key} style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>{field.label}
                  <input type="number" min={field.key === "rounding_increment_minor" ? 1 : 0} step="1" value={rate[field.key]} onChange={(event) => {
                    const value = Number(event.target.value);
                    setAdminRates((current) => current.map((item) => item.id === rate.id ? { ...item, [field.key]: value } : item));
                  }} style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}></input>
                </label>)}
                <label style={{ display: "grid", gap: 5, color: "#b9c4d0", fontSize: 12 }}>Multiplicador (1–10)
                  <input type="number" min="1" max="10" step="0.1" value={rate.surge_multiplier} onChange={(event) => {
                    const value = Number(event.target.value);
                    setAdminRates((current) => current.map((item) => item.id === rate.id ? { ...item, surge_multiplier: value } : item));
                  }} style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 9, border: "1px solid #425264", background: "#101b27", color: "white" }}></input>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, color: "#b9c4d0", fontSize: 12 }}>
                  <input type="checkbox" checked={rate.is_active} onChange={(event) => {
                    const value = event.target.checked;
                    setAdminRates((current) => current.map((item) => item.id === rate.id ? { ...item, is_active: value } : item));
                  }}></input>
                  Tarifa activa
                </label>
              </div>
              <button className="main-cta" style={{ marginTop: 14 }} disabled={adminSavingId === rate.id} onClick={() => saveFareChanges(rate)}>{adminSavingId === rate.id ? "Guardando…" : "Guardar cambios"}<Icon name="check" size={16}></Icon></button>
            </article>)}
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}
        </div>

        {activeView === "rider" && customerRide?.driver_user_id && <LiveMap
          origin={{ label: customerRide.pickup_label, latitude: Number(customerRide.pickup_latitude), longitude: Number(customerRide.pickup_longitude) }}
          destination={{ label: customerRide.destination_label, latitude: Number(customerRide.destination_latitude), longitude: Number(customerRide.destination_longitude) }}
          driver={customerDriverLocation ? { label: "Conductor OBER", latitude: customerDriverLocation.latitude, longitude: customerDriverLocation.longitude } : null}
        ></LiveMap>}
      </section>

      <section className="promise-strip" id="promise">
        <div><Icon name="shield" size={21}></Icon><span><b>Safety comes first</b><small>Trust built into every step</small></span></div>
        <div><Icon name="globe" size={21}></Icon><span><b>Designed for the world</b><small>Local currency, language and time</small></span></div>
        <div><Icon name="clock" size={21}></Icon><span><b>Your time matters</b><small>Clear journeys, fewer barriers</small></span></div>
      </section>
      <footer className="site-footer"><span>© {new Date().getFullYear()} OBER Mobility</span><span>Move beyond mobility.</span><span className="preview-label"><i></i> Product preview</span></footer>
    </main>
  );
}
